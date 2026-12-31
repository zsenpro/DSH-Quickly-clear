import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { apply, inject, internals } from './index.js'

const results = []
async function test(name, fn) {
  await fn()
  results.push(name)
}
async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}
function header(id, extra = {}) {
  return { id, createdAt: 1700000000000, cwd: 'C:\\work', ...extra }
}
function event(type, data) {
  return { type, seq: 1, time: 1700000000000, data }
}
function snapshot(id, events, extra = {}, revision = 1) {
  return { header: header(id, extra), revision, events }
}

await test('encodeSegment escapes non-safe characters', async () => {
  assert.equal(internals.encodeSegment('a:b'), 'a~003Ab')
  assert.equal(internals.encodeSegment('a-b_c.d'), 'a-b_c.d')
  assert.equal(internals.encodeSegment('.'), '~002E')
  assert.equal(internals.encodeSegment('..'), '~002E~002E')
})

await test('normalizePath resolves relative paths and lowercases on Windows', async () => {
  const value = internals.normalizePath('sub/File.txt', 'D:\\Work')
  if (process.platform === 'win32') assert.equal(value, 'd:/work/sub/file.txt')
  else assert.ok(value.endsWith('sub/File.txt'))
})

await test('scanSession extracts attachments and artifact paths', async () => {
  const sha = 'a'.repeat(64)
  const snap = snapshot('s1', [
    event('user/message', { message: { content: `see sha256:${sha}` } }),
    event('assistant/message', { message: { content: 'ok' } }),
    event('tool/call', {
      turn: 1, step: 1, callId: 'c1', name: 'write',
      arguments: JSON.stringify({ file_path: 'src/out.txt', content: 'hello' }),
    }),
    event('tool/call', {
      turn: 1, step: 2, callId: 'c2', name: 'apply_patch',
      arguments: JSON.stringify({ input: '*** Begin Patch\n*** Add File: docs/a.md\n+x\n*** Move to: docs/b.md\n*** End Patch' }),
    }),
    event('tool/call', {
      turn: 1, step: 3, callId: 'c3', name: 'read',
      arguments: JSON.stringify({ file_path: 'README.md' }),
    }),
  ])
  const state = {
    ctx: {
      sessionPersistence: {
        open: async () => ({ read: async () => ({ events: snap.events }), close: async () => {} }),
      },
    },
    scans: new Map(),
    titles: new Map(),
  }
  const scan = await internals.scanSession(state, snap)
  assert.equal(scan.messageCount, 2)
  assert.ok(scan.attachments.has(sha))
  const out = internals.normalizePath('src/out.txt', 'C:\\work')
  const doc = internals.normalizePath('docs/a.md', 'C:\\work')
  const moved = internals.normalizePath('docs/b.md', 'C:\\work')
  const readme = internals.normalizePath('README.md', 'C:\\work')
  assert.ok(scan.produced.has(out))
  assert.ok(scan.produced.has(doc))
  assert.ok(scan.produced.has(moved))
  assert.ok(scan.accessed.has(readme))
})

await test('listArchivedSessions returns title, metadata and only archived ids', async () => {
  const home = await mkdtemp(join(tmpdir(), 'qc-list-'))
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const cacheDir = join(home, 'storages', 'session_projcache', 'sessions')
    await mkdir(cacheDir, { recursive: true })
    await writeFile(join(cacheDir, 'a1.json'), JSON.stringify({ record: { rows: { title: { val: '标题 A' } } } }))
    const state = {
      ctx: {
        workspaceRegistry: { archivedSessionIds: ['a1'], list: () => [{ id: 'w1', sessionIds: ['a1'] }] },
        sessionPersistence: { list: async () => [snapshot('a1', [])] },
      },
      scans: new Map(),
      titles: new Map(),
    }
    const result = await internals.listArchivedSessions(state)
    assert.equal(result.ok, true)
    assert.equal(result.sessions.length, 1)
    assert.equal(result.sessions[0].title, '标题 A')
    assert.equal(result.sessions[0].workspace, 'w1')
  } finally {
    process.env.DSH_HOME = oldHome ?? ''
    if (oldHome === undefined) delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  }
})

function makeHost({ archived, snapshots, deletedRoots }) {
  const calls = []
  const home = process.env.DSH_HOME
  return {
    calls,
    ctx: {
      workspaceRegistry: {
        get archivedSessionIds() { return archived },
        list: () => [],
        deleteSession: async (id) => {
          calls.push(id)
          const descendants = (deletedRoots[id] ?? [id]).filter((x) => !(x === id))
          const index = archived.indexOf(id)
          if (index >= 0) archived.splice(index, 1)
          for (const d of descendants) {
            const i = archived.indexOf(d)
            if (i >= 0) archived.splice(i, 1)
          }
          return deletedRoots[id] ?? [id]
        },
      },
      sessionPersistence: {
        list: async () => snapshots,
        open: async (id) => {
          const snap = snapshots.find((item) => item.header.id === id)
          return { read: async () => ({ events: snap?.events ?? [] }), close: async () => {} }
        },
      },
    },
  }
}

await test('inspect reports shared artifacts, attachments and child cascade', async () => {
  const sha = 'b'.repeat(64)
  const sharedFile = 'C:\\work\\report.md'
  const snapshots = [
    snapshot('cand', [
      event('user/message', { message: { content: `sha256:${sha}` } }),
      event('tool/call', { turn: 1, step: 1, callId: '1', name: 'write', arguments: JSON.stringify({ file_path: sharedFile, content: 'x' }) }),
    ]),
    snapshot('other', [
      event('user/message', { message: { content: `sha256:${sha}` } }),
      event('tool/call', { turn: 1, step: 1, callId: '2', name: 'read', arguments: JSON.stringify({ file_path: sharedFile }) }),
    ]),
    snapshot('child', [], { parentSession: 'cand' }),
  ]
  const host = makeHost({ archived: ['cand', 'child'], snapshots, deletedRoots: { cand: ['cand', 'child'] } })
  const state = { ctx: host.ctx, scans: new Map(), titles: new Map() }
  const result = await internals.inspectArchivedSessions(state, { sessionIds: ['cand'] })
  assert.equal(result.ok, true)
  const kinds = result.relations.cand.map((item) => item.kind)
  assert.ok(kinds.includes('artifact'))
  assert.ok(kinds.includes('attachment'))
  assert.ok(kinds.includes('cascade'))
  assert.deepEqual(result.cascade.cand, ['child'])
})

await test('delete requires acknowledgement when relations exist', async () => {
  const sha = 'c'.repeat(64)
  const snapshots = [
    snapshot('cand', [event('user/message', { message: { content: `sha256:${sha}` } })]),
    snapshot('other', [event('user/message', { message: { content: `sha256:${sha}` } })]),
  ]
  const host = makeHost({ archived: ['cand'], snapshots, deletedRoots: {} })
  const state = { ctx: host.ctx, scans: new Map(), titles: new Map() }
  const result = await internals.deleteArchivedSessions(state, { sessionIds: ['cand'] })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'relations-detected')
  assert.equal(host.calls.length, 0)
})

await test('delete rejects unarchived conversations', async () => {
  const snapshots = [snapshot('live', [])]
  const host = makeHost({ archived: [], snapshots, deletedRoots: {} })
  const state = { ctx: host.ctx, scans: new Map(), titles: new Map() }
  const result = await internals.deleteArchivedSessions(state, { sessionIds: ['live'] })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'not-archived')
  assert.equal(host.calls.length, 0)
})

await test('delete removes only exclusive attachments, cache and session folder', async () => {
  const home = await mkdtemp(join(tmpdir(), 'qc-delete-'))
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const exclusive = 'd'.repeat(64)
    const shared = 'e'.repeat(64)
    const attachments = join(home, 'attachments', 'v1')
    for (const sha of [exclusive, shared]) {
      const dir = join(attachments, 'objects', sha.slice(0, 2))
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, sha), 'blob')
    }
    const fileObjDir = join(attachments, 'file-objects', exclusive.slice(0, 2))
    await mkdir(fileObjDir, { recursive: true })
    await writeFile(join(fileObjDir, exclusive), 'obj')
    const filesDir = join(attachments, 'files', exclusive.slice(0, 2), exclusive)
    await mkdir(filesDir, { recursive: true })
    await writeFile(join(filesDir, 'x.txt'), 'alias')
    const requestImages = join(home, 'cache', 'attachments', 'request-images', 'aa')
    await mkdir(requestImages, { recursive: true })
    await writeFile(join(requestImages, 'variant'), 'cache')

    const cacheDir = join(home, 'storages', 'session_projcache', 'sessions')
    await mkdir(cacheDir, { recursive: true })
    await writeFile(join(cacheDir, 'cand.json'), '{}')
    const folder = join(home, 'sessions', 'proj', 'cand')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'session.v4.jsonl.zstd'), 'log')

    const snapshots = [
      snapshot('cand', [event('user/message', { message: { content: `sha256:${exclusive} sha256:${shared}` } })]),
      snapshot('keep', [event('user/message', { message: { content: `sha256:${shared}` } })]),
    ]
    const archived = ['cand']
    const host = makeHost({ archived, snapshots, deletedRoots: {} })
    host.ctx.sessionPersistence.root = join(home, 'sessions')
    const state = { ctx: host.ctx, scans: new Map(), titles: new Map() }
    const result = await internals.deleteArchivedSessions(state, { sessionIds: ['cand'], acknowledgeRelations: true })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(result.deleted, ['cand'])
    assert.equal(await exists(join(attachments, 'objects', exclusive.slice(0, 2), exclusive)), false)
    assert.equal(await exists(join(fileObjDir, exclusive)), false)
    assert.equal(await exists(filesDir), false)
    assert.equal(await exists(join(attachments, 'objects', shared.slice(0, 2), shared)), true)
    assert.equal(await exists(requestImages), true, 'request image variants stay while other attachments remain')
    assert.equal(await exists(join(cacheDir, 'cand.json')), false)
    assert.equal(await exists(folder), false)
  } finally {
    process.env.DSH_HOME = oldHome ?? ''
    if (oldHome === undefined) delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  }
})

await test('delete root removes cascaded child cache and project when last session goes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'qc-cascade-'))
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const cacheDir = join(home, 'storages', 'session_projcache', 'sessions')
    await mkdir(cacheDir, { recursive: true })
    await writeFile(join(cacheDir, 'root.json'), '{}')
    await writeFile(join(cacheDir, 'child.json'), '{}')
    const snapshots = [snapshot('root', []), snapshot('child', [], { parentSession: 'root' })]
    const archived = ['root', 'child']
    const host = makeHost({ archived, snapshots, deletedRoots: { root: ['root', 'child'] } })
    host.ctx.sessionPersistence.root = join(home, 'sessions')
    const state = { ctx: host.ctx, scans: new Map(), titles: new Map() }
    const result = await internals.deleteArchivedSessions(state, { sessionIds: ['root'], acknowledgeRelations: true })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(result.deleted, ['root', 'child'])
    assert.equal(await exists(join(cacheDir, 'root.json')), false)
    assert.equal(await exists(join(cacheDir, 'child.json')), false)
  } finally {
    process.env.DSH_HOME = oldHome ?? ''
    if (oldHome === undefined) delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  }
})

await test('delete keeps batch when one root fails and reports the failure', async () => {
  const snapshots = [snapshot('a', []), snapshot('b', [])]
  const archived = ['a', 'b']
  const host = makeHost({ archived, snapshots, deletedRoots: {} })
  const original = host.ctx.workspaceRegistry.deleteSession
  host.ctx.workspaceRegistry.deleteSession = async (id) => {
    if (id === 'b') {
      const error = new Error('still active')
      error.code = 'delete-failed'
      throw error
    }
    return original(id)
  }
  const state = { ctx: host.ctx, scans: new Map(), titles: new Map() }
  const result = await internals.deleteArchivedSessions(state, { sessionIds: ['a', 'b'], acknowledgeRelations: true })
  assert.equal(result.ok, true)
  assert.deepEqual(result.deleted, ['a'])
  assert.equal(result.failures.length, 1)
  assert.equal(result.failures[0].sessionId, 'b')
})

function makeRequest(method, url, body) {
  const chunks = body === undefined ? [] : [Buffer.from(body)]
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

function makeResponse() {
  return {
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk)
      this.writableEnded = true
      this.headersSent = true
    },
  }
}

async function loadClientPlugin() {
  let definition
  const source = await readFile(new URL('./client.js', import.meta.url), 'utf8')
  vm.runInNewContext(source, {
    window: {
      __ModuleLoader__: {
        load(entry) {
          definition = entry
        },
      },
    },
  })
  return definition.factory((name) => {
    if (name === 'react') return { createElement() {} }
    throw new Error(`unexpected client require: ${name}`)
  })
}

await test('host route works without removed connection API and returns JSON errors', async () => {
  assert.equal(inject.includes('connection'), false)
  assert.ok(inject.includes('webServer'))
  const home = await mkdtemp(join(tmpdir(), 'qc-route-'))
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    let route
    apply({
      effect(fn) {
        fn()
      },
      webServer: {
        register(definition) {
          route = definition
          return () => {}
        },
      },
      workspaceRegistry: { archivedSessionIds: [], list: () => [] },
      sessionPersistence: { list: async () => [] },
      sessions: {},
    })
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, '/DSH-Quickly-clear/api')

    const ok = makeResponse()
    await route.handler(makeRequest('GET', '/DSH-Quickly-clear/api/list'), ok)
    assert.equal(ok.statusCode, 200)
    assert.equal(ok.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(ok.headers['cache-control'], 'no-store')
    assert.deepEqual(JSON.parse(ok.body), { ok: true, sessions: [] })

    const missing = makeResponse()
    await route.handler(makeRequest('GET', '/DSH-Quickly-clear/api/nope'), missing)
    assert.equal(missing.statusCode, 404)
    assert.equal(JSON.parse(missing.body).error.code, 'unknown-method')

    const badJson = makeResponse()
    await route.handler(makeRequest('POST', '/DSH-Quickly-clear/api/delete', 'not-json'), badJson)
    assert.equal(badJson.statusCode, 200)
    assert.equal(JSON.parse(badJson.body).error.code, 'bad-request')

    const unexpected = makeResponse()
    await route.handler(makeRequest('GET', 'http://['), unexpected)
    assert.equal(unexpected.statusCode, 200)
    assert.equal(JSON.parse(unexpected.body).ok, false)
    assert.equal(JSON.parse(unexpected.body).error.code, 'ERR_INVALID_URL')
  } finally {
    process.env.DSH_HOME = oldHome ?? ''
    if (oldHome === undefined) delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  }
})

await test('client parses API responses without throwing on empty or non-JSON bodies', async () => {
  const plugin = await loadClientPlugin()
  const readApiPayload = plugin.internals.readApiPayload
  const response = (props) => ({
    status: 200,
    statusText: 'OK',
    ok: true,
    text: async () => '',
    ...props,
  })

  const valid = await readApiPayload(response({ text: async () => '{"ok":true,"sessions":[]}' }))
  assert.equal(valid.ok, true)
  assert.ok(Array.isArray(valid.sessions))
  assert.equal(valid.sessions.length, 0)

  const empty = await readApiPayload(response({ status: 400, statusText: 'Bad Request', ok: false }))
  assert.equal(empty.ok, false)
  assert.equal(empty.error.code, 'empty-response')
  assert.equal(empty.error.message, 'HTTP 400 Bad Request')

  const html = await readApiPayload(response({
    status: 502,
    statusText: 'Bad Gateway',
    ok: false,
    text: async () => '<html><body>bad gateway</body></html>',
  }))
  assert.equal(html.ok, false)
  assert.equal(html.error.code, 'invalid-response')
  assert.match(html.error.message, /HTTP 502 Bad Gateway/)
  assert.match(html.error.message, /<html>/)

  const primitive = await readApiPayload(response({ text: async () => 'null' }))
  assert.equal(primitive.error.code, 'invalid-response')

  const unreadable = await readApiPayload(response({
    text: async () => {
      throw new Error('stream failed')
    },
  }))
  assert.equal(unreadable.error.code, 'unreadable-response')
  assert.equal(unreadable.error.message, 'stream failed')
})

await test('client formats conflict warnings and removes duplicate lines', async () => {
  const plugin = await loadClientPlugin()
  const labels = {
    untitled: 'Untitled',
    relationLineage: (title, detail, archived) => `${title}|lineage|${detail}|${archived}`,
    relationAttachment: (title, sha, archived) => `${title}|attachment|${sha.slice(0, 12)}|${archived}`,
    relationArtifact: (title, path, archived) => `${title}|artifact|${path}|${archived}`,
    relationCascade: (title, archived) => `${title}|cascade|${archived}`,
    relationScanError: (detail) => `scan|${detail}`,
  }
  const rows = plugin.internals.relationRows({
    relations: {
      s1: [
        { kind: 'lineage', otherTitle: '', otherSessionId: 'p', detail: 'child', archived: false },
        { kind: 'attachment', otherTitle: 'Keep', otherSessionId: 'k', attachment: 'a'.repeat(64), archived: true },
        { kind: 'artifact', otherTitle: 'Keep', otherSessionId: 'k', path: 'docs/a.md', archived: false },
        { kind: 'cascade', otherTitle: 'Child', otherSessionId: 'c', archived: true },
        { kind: 'scan-error', detail: 'unreadable log' },
      ],
      s2: [
        { kind: 'artifact', otherTitle: 'Keep', otherSessionId: 'k', path: 'docs/a.md', archived: false },
      ],
    },
  }, labels)
  assert.equal(rows.length, 5)
  assert.equal(rows[0].text, 'Untitled|lineage|child|false')
  assert.equal(rows[1].text, `Keep|attachment|${'a'.repeat(12)}|true`)
  assert.equal(rows[2].text, 'Keep|artifact|docs/a.md|false')
  assert.equal(rows[3].text, 'Child|cascade|true')
  assert.equal(rows[4].text, 'scan|unreadable log')
})

await test('batch delete restores archived filtering only after a complete batch', async () => {
  const plugin = await loadClientPlugin()
  const shouldRestore = plugin.internals.shouldRestoreArchivedFilter
  assert.equal(shouldRestore({ batch: true }, true, []), true)
  assert.equal(shouldRestore({ batch: true }, true, [{ sessionId: 'left' }]), false)
  assert.equal(shouldRestore({ batch: true }, false, []), false)
  assert.equal(shouldRestore({ batch: false }, true, []), false)
  assert.equal(shouldRestore(undefined, true, []), false)
})

await test('package version matches the confirmed UI revision', async () => {
  const manifest = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.version, '1.1.3')
})

console.log(`OK ${results.length} tests`)
for (const name of results) console.log(`  - ${name}`)
