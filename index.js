/**
 * Host half of DSH-Quickly-clear.
 *
 * DSH 0.4 owns deleting a Session and every descendant through
 * workspaceRegistry.deleteSession(). This plugin builds on that operation:
 *
 *   - it lists archived conversations with content metadata;
 *   - before deleting, it scans every remaining conversation for shared
 *     attachments, shared file artifacts and parent/child lineage;
 *   - after deletion it removes the projection cache rows and attachment
 *     blobs that no remaining conversation references.
 *
 * The workspace files, cwd contents and shared attachments are never removed.
 */

import { appendFile, readFile, readdir, rm, rmdir, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'

const API_PREFIX = '/DSH-Quickly-clear/api'
const MAX_BODY_BYTES = 64 * 1024
const MAX_IDS = 500
const SHA_RE = /sha256:([a-f0-9]{64})/g
const ABS_PATH_RE = /(?:[A-Za-z]:[\\/]|\\\\|\/)[^\s"'<>|?*\r\n]+/g
const PATCH_RE = /^\*\*\*\s+(Add|Update|Delete|Move)\s+File:\s+(.+?)\s*$/gm
const PATCH_MOVE_RE = /^\*\*\*\s+Move to:\s+(.+?)\s*$/gm

function dshHome() {
  const configured = process.env.DSH_HOME
  return typeof configured === 'string' && configured !== '' ? configured : join(homedir(), '.dsh')
}

async function appendTrace(line) {
  try {
    await appendFile(join(dshHome(), 'DSH-Quickly-clear.log'), `${new Date().toISOString()} ${line}\n`)
  } catch {
    /* tracing is best effort */
  }
}

export const inject = ['webServer', 'workspaceRegistry', 'sessionPersistence', 'sessions']

export function apply(ctx) {
  const state = {
    ctx,
    scans: new Map(),
    titles: new Map(),
  }
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: API_PREFIX,
        handler: (req, res) => handle(state, req, res),
      }),
    'DSH-Quickly-clear: inspect and delete archived conversations with related-file checks',
  )
}

async function handle(state, req, res) {
  let method = null
  try {
    // DSH's webServer enforces its default "required" authentication policy
    // before invoking this handler and passes the admitted peer to it.
    const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
    method = pathname.slice(API_PREFIX.length).replace(/^\/+/, '')
    if (method !== 'list' && method !== 'delete' && method !== 'inspect') {
      sendJson(res, 404, {
        ok: false,
        error: { code: 'unknown-method', message: method === '' ? 'name a method' : `unknown method '${method}'` },
      })
      return
    }
    if (method === 'list' ? req.method !== 'GET' && req.method !== 'POST' : req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: method === 'list' ? 'GET or POST only' : 'POST only' } })
      return
    }
    const payload = method === 'list' && req.method === 'GET' ? {} : await readJsonBody(req)
    const result = method === 'delete'
      ? await deleteArchivedSessions(state, payload)
      : method === 'inspect'
        ? await inspectArchivedSessions(state, payload)
        : await listArchivedSessions(state)
    await appendTrace(`${method} ${JSON.stringify({ in: summarizeInput(payload), out: summarizeResult(result) })}`)
    sendJson(res, 200, result)
  } catch (error) {
    const info = toErrorInfo(error)
    await appendTrace(`${method ?? 'request'} failed ${JSON.stringify(info)}`)
    sendJson(res, 200, { ok: false, error: info })
  }
}

function summarizeInput(input) {
  if (Array.isArray(input?.sessionIds)) return { sessionIds: input.sessionIds.slice(0, 50), acknowledgeRelations: input.acknowledgeRelations === true }
  return input
}

function summarizeResult(result) {
  if (result === null || typeof result !== 'object') return result
  return {
    ok: result.ok,
    count: Array.isArray(result.sessions) ? result.sessions.length : undefined,
    deleted: Array.isArray(result.deleted) ? result.deleted.length : undefined,
    error: result.error,
  }
}

/* --------------------------------------------------------------- read side -- */

function archivedIdsOf(ctx) {
  try {
    const ids = ctx.workspaceRegistry.archivedSessionIds
    return Array.isArray(ids) ? [...new Set(ids.filter((id) => typeof id === 'string' && id !== ''))] : []
  } catch {
    return []
  }
}

function parseIds(input) {
  const raw = Array.isArray(input?.sessionIds) ? input.sessionIds : typeof input?.sessionId === 'string' ? [input.sessionId] : []
  const ids = [...new Set(raw.filter((id) => typeof id === 'string' && id.trim() !== '' && id.length <= 512))]
  if (ids.length === 0) throw codedError('bad-request', 'sessionIds is required')
  if (ids.length > MAX_IDS) throw codedError('bad-request', `at most ${MAX_IDS} conversations per request`)
  return ids
}

async function listArchivedSessions(state) {
  const { ctx } = state
  const archived = archivedIdsOf(ctx)
  const snapshots = await safeListSnapshots(ctx)
  const byId = new Map(snapshots.map((snapshot) => [snapshot.header.id, snapshot]))
  const workspaces = listWorkspaces(ctx.workspaceRegistry)
  const sessions = await Promise.all(archived.map(async (id) => {
    const snapshot = byId.get(id)
    return {
      id,
      title: await titleFor(state, id),
      createdAt: snapshot?.header.createdAt ?? null,
      cwd: snapshot?.header.cwd ?? null,
      parentSession: snapshot?.header.parentSession ?? null,
      workspace: workspaces.find((workspace) => Array.isArray(workspace?.sessionIds) && workspace.sessionIds.includes(id))?.id ?? null,
      stored: snapshot !== undefined,
    }
  }))
  return { ok: true, sessions }
}

async function inspectArchivedSessions(state, input) {
  const { ctx } = state
  const requested = parseIds(input)
  const analysis = await analyzeSelection(state, requested)
  if (analysis.error !== undefined) return { ok: false, error: analysis.error }
  await hydrateTitles(state, analysis)
  return {
    ok: true,
    sessions: analysis.sessions,
    relations: analysis.relations,
    scanErrors: analysis.scanErrors,
    cascade: analysis.cascade,
  }
}

/* -------------------------------------------------------------- write side -- */

async function deleteArchivedSessions(state, input) {
  const { ctx } = state
  const requested = parseIds(input)
  const analysis = await analyzeSelection(state, requested)
  if (analysis.error !== undefined) return { ok: false, error: analysis.error }

  const hasRelations = analysis.sessions.some((item) => (analysis.relations[item.id]?.length ?? 0) > 0)
  if (hasRelations && input?.acknowledgeRelations !== true) {
    await hydrateTitles(state, analysis)
    return {
      ok: false,
      error: {
        code: 'relations-detected',
        message: 'related remaining conversations were found; confirm the warning before deleting',
      },
      relations: analysis.relations,
      sessions: analysis.sessions,
      cascade: analysis.cascade,
    }
  }

  // Recompute after any await-heavy checks: the host may have changed while
  // the user was looking at the confirmation.
  const currentArchived = archivedIdsOf(ctx)
  const stale = requested.filter((id) => !currentArchived.includes(id))
  if (stale.length > 0) {
    return { ok: false, error: { code: 'not-archived', message: 'one or more conversations are no longer archived', sessionIds: stale } }
  }

  const deletedRoots = []
  const deletedIds = []
  const failures = []
  const cascade = new Set(Object.values(analysis.cascade).flat())
  const ordered = orderRoots(requested, analysis.snapshots)

  for (const id of ordered) {
    if (deletedIds.includes(id)) continue
    try {
      const deleted = await ctx.workspaceRegistry.deleteSession(id)
      deletedRoots.push(id)
      for (const deletedId of Array.isArray(deleted) ? deleted : [id]) {
        if (!deletedIds.includes(deletedId)) deletedIds.push(deletedId)
      }
    } catch (error) {
      failures.push({ sessionId: id, error: toErrorInfo(error) })
    }
  }

  const removed = []
  const cleanupFailures = []
  const warnings = []
  for (const id of deletedIds) {
    await removeProjectionCache(ctx, id, removed, cleanupFailures)
    for (const folder of await findSessionFolders(sessionsRoot(ctx), id)) {
      try {
        await rm(folder, { recursive: true, force: true })
        removed.push(folder)
        await pruneEmptyProject(sessionsRoot(ctx), folder)
      } catch (error) {
        cleanupFailures.push({ path: folder, error: toErrorInfo(error) })
      }
    }
  }

  if (deletedIds.length > 0) {
    const remaining = analysis.snapshots.filter((snapshot) => !deletedIds.includes(snapshot.header.id))
    const remainingScanErrors = remaining
      .map((snapshot) => analysis.scans.get(snapshot.header.id))
      .filter((scan) => scan?.error !== undefined)
    if (remainingScanErrors.length > 0) {
      warnings.push({ code: 'attachment-scan-incomplete', message: 'some remaining conversations could not be read; shared attachment files were kept' })
    } else {
      const remainingRefs = new Set()
      for (const snapshot of remaining) {
        const scan = analysis.scans.get(snapshot.header.id)
        for (const ref of scan?.attachments ?? []) remainingRefs.add(ref)
      }
      const exclusive = new Set()
      for (const id of deletedIds) {
        for (const ref of analysis.scans.get(id)?.attachments ?? []) {
          if (!remainingRefs.has(ref)) exclusive.add(ref)
        }
      }
      const attachmentResult = await removeExclusiveAttachments(exclusive, remainingRefs.size)
      removed.push(...attachmentResult.removed)
      cleanupFailures.push(...attachmentResult.failures)
      warnings.push(...attachmentResult.warnings)
    }
  }

  await hydrateTitles(state, analysis)
  const body = {
    ok: true,
    deleted: deletedIds,
    deletedRoots,
    removed,
    failures,
    cleanupFailures,
    warnings,
    relations: analysis.relations,
    sessions: analysis.sessions,
    cascade: analysis.cascade,
  }
  if (deletedIds.length === 0) {
    return { ...body, ok: false, error: failures[0]?.error ?? { code: 'delete-failed', message: 'nothing was deleted' } }
  }
  return body
}

/* ------------------------------------------------------------- analysis -- */

async function analyzeSelection(state, requested) {
  const { ctx } = state
  const currentArchived = archivedIdsOf(ctx)
  const notArchived = requested.filter((id) => !currentArchived.includes(id))
  if (notArchived.length > 0) {
    return { error: { code: 'not-archived', message: 'only archived conversations can be deleted', sessionIds: notArchived } }
  }
  const snapshots = await safeListSnapshots(ctx)
  const byId = new Map(snapshots.map((snapshot) => [snapshot.header.id, snapshot]))
  const missing = requested.filter((id) => !byId.has(id))
  if (missing.length > 0) {
    return { error: { code: 'unknown-session', message: 'conversation data could not be found', sessionIds: missing } }
  }
  const scans = new Map()
  for (const snapshot of snapshots) {
    scans.set(snapshot.header.id, await scanSession(state, snapshot))
  }
  const childrenByParent = new Map()
  for (const snapshot of snapshots) {
    const parent = snapshot.header.parentSession
    if (typeof parent !== 'string' || parent === '') continue
    if (!childrenByParent.has(parent)) childrenByParent.set(parent, [])
    childrenByParent.get(parent).push(snapshot.header.id)
  }
  const cascade = {}
  const operationSet = new Set()
  for (const id of requested) {
    const descendants = []
    const stack = [...(childrenByParent.get(id) ?? [])]
    while (stack.length > 0) {
      const next = stack.pop()
      if (operationSet.has(next) || descendants.includes(next)) continue
      descendants.push(next)
      stack.push(...(childrenByParent.get(next) ?? []))
    }
    cascade[id] = descendants
    operationSet.add(id)
    for (const descendant of descendants) operationSet.add(descendant)
  }

  const sessions = []
  const relations = {}
  for (const id of requested) {
    const snapshot = byId.get(id)
    const scan = scans.get(id)
    sessions.push({
      id,
      title: await titleFor(state, id),
      createdAt: snapshot?.header.createdAt ?? null,
      cwd: snapshot?.header.cwd ?? null,
      parentSession: snapshot?.header.parentSession ?? null,
      messageCount: scan?.messageCount ?? 0,
      attachmentCount: scan?.attachments.size ?? 0,
      artifactCount: scan?.produced.size ?? 0,
      scanError: scan?.error ?? null,
    })
    const found = []
    const pushRelation = (relation) => {
      if (found.length >= 40) return
      if (found.some((item) => relationKey(item) === relationKey(relation))) return
      found.push(relation)
    }
    if (scan?.error !== undefined) {
      pushRelation({ kind: 'scan-error', otherSessionId: id, otherTitle: '', detail: scan.error })
    }
    // Non-selected descendants that will be removed together with the root.
    for (const descendant of cascade[id] ?? []) {
      if (requested.includes(descendant)) continue
      const childScan = scans.get(descendant)
      pushRelation({
        kind: 'cascade',
        otherSessionId: descendant,
        otherTitle: await titleFor(state, descendant),
        archived: currentArchived.includes(descendant),
        detail: `${childScan?.messageCount ?? 0} messages`,
      })
    }
    for (const other of snapshots) {
      const otherId = other.header.id
      if (operationSet.has(otherId)) continue
      const otherScan = scans.get(otherId)
      if (otherScan === undefined) continue
      // Lineage: either direction ties the two conversations together.
      const related = lineageRelation(other.header, snapshot.header, scans, byId)
      if (related !== undefined) {
        pushRelation({
          kind: 'lineage',
          otherSessionId: otherId,
          otherTitle: await titleFor(state, otherId),
          archived: currentArchived.includes(otherId),
          detail: related,
        })
      }
      if (scan === undefined || otherScan === undefined) continue
      for (const sha of scan.attachments) {
        if (!otherScan.attachments.has(sha)) continue
        pushRelation({
          kind: 'attachment',
          otherSessionId: otherId,
          otherTitle: await titleFor(state, otherId),
          archived: currentArchived.includes(otherId),
          attachment: sha,
        })
      }
      for (const path of scan.produced) {
        if (!otherScan.accessed.has(path) && !otherScan.produced.has(path)) continue
        pushRelation({
          kind: 'artifact',
          otherSessionId: otherId,
          otherTitle: await titleFor(state, otherId),
          archived: currentArchived.includes(otherId),
          path: displayPath(path),
        })
      }
    }
    relations[id] = found
  }
  const scanErrors = {}
  for (const [id, scan] of scans) if (scan.error !== undefined) scanErrors[id] = scan.error
  return { snapshots, scans, sessions, relations, cascade, scanErrors }
}

function lineageRelation(aHeader, bHeader, scans, byId) {
  const a = aHeader.id
  const b = bHeader.id
  const isAncestor = (ancestor, descendant) => {
    const seen = new Set()
    let current = byId.get(descendant)?.header.parentSession
    while (typeof current === 'string' && current !== '' && !seen.has(current)) {
      if (current === ancestor) return true
      seen.add(current)
      current = byId.get(current)?.header.parentSession
    }
    return false
  }
  if (isAncestor(a, b)) return 'fork of this conversation'
  if (isAncestor(b, a)) return 'parent of this conversation'
  return undefined
}

function relationKey(relation) {
  return [relation.kind, relation.otherSessionId, relation.attachment ?? '', relation.path ?? ''].join('|')
}

async function hydrateTitles(state, analysis) {
  for (const item of analysis.sessions) item.title = await titleFor(state, item.id)
  for (const relations of Object.values(analysis.relations)) {
    for (const relation of relations) {
      if (relation.otherSessionId !== undefined && relation.kind !== 'scan-error') {
        relation.otherTitle = await titleFor(state, relation.otherSessionId)
      }
    }
  }
}

/* --------------------------------------------------------------- scanning -- */

function emptyScan() {
  return {
    attachments: new Set(),
    produced: new Set(),
    accessed: new Set(),
    messageCount: 0,
    error: undefined,
  }
}

async function scanSession(state, snapshot) {
  const id = snapshot.header.id
  const cached = state.scans.get(id)
  if (cached !== undefined && cached.revision === snapshot.revision) return cached.scan
  const scan = emptyScan()
  try {
    const handle = await state.ctx.sessionPersistence.open(id, 'read')
    try {
      const result = await handle.read()
      const events = Array.isArray(result?.events) ? result.events : []
      const cwd = snapshot.header.cwd
      for (const event of events) {
        if (event?.type === 'user/message' || event?.type === 'assistant/message') scan.messageCount += 1
        let serialized = ''
        try {
          serialized = JSON.stringify(event)
        } catch {
          serialized = ''
        }
        for (const match of serialized.matchAll(SHA_RE)) scan.attachments.add(match[1])
        if (event?.type === 'tool/call') {
          collectToolCall(event.data, cwd, scan)
        }
        for (const match of serialized.matchAll(ABS_PATH_RE)) {
          const candidate = cleanPathToken(match[0])
          if (isUsefulPath(candidate)) scan.accessed.add(normalizePath(candidate, cwd))
        }
      }
    } finally {
      try {
        await handle.close?.()
      } catch {
        /* the handle is already unusable */
      }
    }
  } catch (error) {
    scan.error = toErrorInfo(error).message
  }
  state.scans.set(id, { revision: snapshot.revision, scan })
  return scan
}

function collectToolCall(data, cwd, scan) {
  if (data === null || typeof data !== 'object') return
  const name = typeof data.name === 'string' ? data.name.toLowerCase() : ''
  let args = data.arguments
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args)
    } catch {
      args = undefined
    }
  }
  const addPath = (raw, produced) => {
    if (typeof raw !== 'string') return
    const token = raw.trim()
    if (token === '' || token.length > 2048 || token.includes('\0')) return
    const normalized = normalizePath(token, cwd)
    if (produced) scan.produced.add(normalized)
    scan.accessed.add(normalized)
  }
  if (args !== null && typeof args === 'object') {
    const filePath = args.file_path ?? args.filePath ?? args.path
    if (typeof filePath === 'string' && (name === 'write' || name === 'edit' || name === 'read' || name === 'read_image' || name === 'write_file' || name === 'edit_file')) {
      addPath(filePath, name === 'write' || name === 'edit' || name === 'write_file' || name === 'edit_file')
    }
    if (name === 'apply_patch' && typeof args.input === 'string') {
      for (const match of args.input.matchAll(PATCH_RE)) {
        addPath(match[2], match[1] !== 'Delete')
      }
      for (const match of args.input.matchAll(PATCH_MOVE_RE)) addPath(match[1], true)
    }
    // Some tools pass paths in nested arrays; capture explicit path-shaped keys.
    visitPaths(args, addPath)
  }
  if (typeof data.arguments === 'string' && name === 'apply_patch') {
    for (const match of data.arguments.matchAll(PATCH_RE)) addPath(match[2], match[1] !== 'Delete')
    for (const match of data.arguments.matchAll(PATCH_MOVE_RE)) addPath(match[1], true)
  }
}

function visitPaths(value, addPath, depth = 0) {
  if (depth > 4 || value === null || typeof value !== 'object') return
  for (const [key, entry] of Object.entries(value)) {
    if (['file_path', 'filePath', 'path', 'file', 'target'].includes(key) && typeof entry === 'string' && entry.length < 2048) {
      addPath(entry, false)
    } else if (entry !== null && typeof entry === 'object') {
      visitPaths(entry, addPath, depth + 1)
    }
  }
}

function cleanPathToken(token) {
  let value = token.trim()
  while (value.length > 1 && /[),.;:\]]$/.test(value)) value = value.slice(0, -1)
  return value
}

function isUsefulPath(token) {
  return typeof token === 'string' && token.length > 2 && token.length < 2048 && !token.startsWith('http')
}

function normalizePath(raw, cwd) {
  let value = raw.replace(/\\/g, '/')
  if (value.startsWith('./')) value = value.slice(2)
  let absolute
  if (/^[A-Za-z]:\//.test(value) || value.startsWith('/') || value.startsWith('//')) absolute = value
  else if (typeof cwd === 'string' && cwd !== '') absolute = resolve(cwd, raw).replace(/\\/g, '/')
  else absolute = value
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

function displayPath(path) {
  return path.replace(/\//g, '\\')
}

/* ------------------------------------------------------------- titles/cache -- */

async function titleFor(state, sessionId) {
  if (state.titles.has(sessionId)) return state.titles.get(sessionId)
  let title = ''
  for (const file of await projectionCacheFiles(sessionId)) {
    try {
      const record = JSON.parse(await readFile(file, 'utf8'))
      const value = record?.record?.rows?.title?.val
      if (typeof value === 'string' && value.trim() !== '') {
        title = value.trim()
        break
      }
    } catch {
      /* fall through to other cache names */
    }
  }
  state.titles.set(sessionId, title)
  return title
}

async function removeProjectionCache(ctx, sessionId, removed, failures) {
  try {
    const facility = typeof ctx.get === 'function' ? ctx.get('storageDomain') : ctx.storageDomain
    const domain = facility?.get?.('session_projcache')
    const table = domain?.table?.('sessions')
    if (table !== undefined && typeof table.delete === 'function') await table.delete(sessionId)
  } catch {
    /* fall back to removing the durable file below */
  }
  for (const path of await projectionCacheFiles(sessionId)) {
    try {
      if (await exists(path)) {
        await rm(path, { force: true })
        removed.push(path)
      }
    } catch (error) {
      failures.push({ path, error: toErrorInfo(error) })
    }
  }
}

/* --------------------------------------------------------- attachment GC -- */

function attachmentsRoot() {
  return join(dshHome(), 'attachments', 'v1')
}

function requestImagesRoot() {
  const configured = process.env.DSH_CACHE_HOME
  const cacheRoot = typeof configured === 'string' && configured !== ''
    ? configured
    : join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'DSH', 'Cache')
  // dshCachePath uses the DSH cache home on every platform; check the two
  // conventional roots and take the one that exists.
  const candidates = process.env.DSH_CACHE_HOME
    ? [join(configured, 'attachments', 'request-images')]
    : [
        join(dshHome(), 'cache', 'attachments', 'request-images'),
        join(homedir(), '.dsh', 'cache', 'attachments', 'request-images'),
        join(cacheRoot, 'attachments', 'request-images'),
      ]
  return candidates
}

async function removeExclusiveAttachments(exclusive, remainingRefsCount) {
  const root = attachmentsRoot()
  const removed = []
  const failures = []
  const warnings = []
  const kinds = ['objects', 'file-objects', 'files']
  for (const sha of exclusive) {
    const prefix = sha.slice(0, 2)
    for (const kind of kinds) {
      const dir = join(root, kind, prefix)
      const target = join(dir, sha)
      try {
        if (await exists(target)) {
          await rm(target, { recursive: true, force: true })
          removed.push(target)
        }
        const rest = await readdir(dir).catch(() => null)
        if (rest !== null && rest.length === 0) await rmdir(dir).catch(() => {})
      } catch (error) {
        failures.push({ path: target, error: toErrorInfo(error) })
      }
    }
  }
  if (remainingRefsCount === 0) {
    for (const candidate of await requestImagesRoot()) {
      try {
        if (await exists(candidate)) {
          await rm(candidate, { recursive: true, force: true })
          removed.push(candidate)
        }
      } catch (error) {
        failures.push({ path: candidate, error: toErrorInfo(error) })
      }
    }
  } else {
    warnings.push({ code: 'attachment-variants-kept', message: 'regenerable image-request cache entries are kept while other conversations still use attachments' })
  }
  return { removed, failures, warnings }
}

/* ---------------------------------------------------------------- storage -- */

function sessionsRoot(ctx) {
  const configured = ctx?.sessionPersistence?.root
  if (typeof configured === 'string' && configured !== '') return configured
  return join(dshHome(), 'sessions')
}

async function findSessionFolders(root, sessionId) {
  const segment = encodeSegment(sessionId)
  const projects = await readdir(root, { withFileTypes: true }).catch(() => [])
  const hits = []
  for (const entry of projects) {
    if (entry.isDirectory() !== true) continue
    const candidate = join(root, entry.name, segment)
    if ((await isDirectory(candidate)) === true) hits.push(candidate)
  }
  return hits
}

async function pruneEmptyProject(root, folder) {
  const parent = dirname(folder)
  if (dirname(parent) !== root) return
  const rest = await readdir(parent).catch(() => null)
  if (rest === null || rest.length > 0) return
  await rmdir(parent).catch(() => {})
}

async function projectionCacheFiles(sessionId) {
  const dir = join(dshHome(), 'storages', 'session_projcache', 'sessions')
  const entries = await readdir(dir).catch(() => [])
  const wanted = new Set([`${sessionId}.json`, `${encodeSegment(sessionId)}.json`])
  return entries.filter((name) => wanted.has(name)).map((name) => join(dir, name))
}

function encodeSegment(raw) {
  if (raw === '') throw codedError('bad-request', 'an empty name cannot name a session folder')
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (const character of raw) {
    const safe = character !== '~' && /^[A-Za-z0-9._-]$/.test(character)
    out += safe ? character : `~${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`
  }
  return out
}

/* --------------------------------------------------------------- registry -- */

function listWorkspaces(registry) {
  try {
    return registry.list()
  } catch {
    return []
  }
}

async function safeListSnapshots(ctx) {
  try {
    const list = await ctx.sessionPersistence.list()
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function orderRoots(rootIds, snapshots) {
  const byId = new Map(snapshots.map((snapshot) => [snapshot.header.id, snapshot]))
  const depth = (id) => {
    let n = 0
    let current = byId.get(id)?.header.parentSession
    const seen = new Set()
    while (typeof current === 'string' && current !== '' && !seen.has(current)) {
      seen.add(current)
      n += 1
      current = byId.get(current)?.header.parentSession
    }
    return n
  }
  return [...rootIds].sort((a, b) => depth(a) - depth(b))
}

/* --------------------------------------------------------------- helpers -- */

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) throw codedError('bad-request', 'the request body is too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw codedError('bad-request', 'the request body is not JSON')
  }
}

function sendJson(res, status, value) {
  if (res.headersSent === true || res.writableEnded === true) return
  let body
  try {
    body = JSON.stringify(value)
  } catch (error) {
    status = 200
    body = JSON.stringify({ ok: false, error: { code: 'serialization-error', message: toErrorInfo(error).message } })
  }
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function fail(code, message) {
  return { ok: false, error: { code, message } }
}

function toErrorInfo(error) {
  if (error !== null && typeof error === 'object') {
    return {
      code: typeof error.code === 'string' ? error.code : 'internal',
      message: typeof error.message === 'string' ? error.message : String(error),
    }
  }
  return { code: 'internal', message: String(error) }
}

/** Pure helpers, exported so tests can exercise the logic without a live host. */
export const internals = {
  handle,
  encodeSegment,
  findSessionFolders,
  projectionCacheFiles,
  deleteArchivedSessions,
  inspectArchivedSessions,
  listArchivedSessions,
  scanSession,
  analyzeSelection,
  normalizePath,
  removeExclusiveAttachments,
}
