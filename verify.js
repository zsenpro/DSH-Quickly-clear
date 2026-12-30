import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { internals } from './index.js'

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

console.log(`OK ${results.length} tests`)
for (const name of results) console.log(`  - ${name}`)
