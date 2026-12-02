const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { test } = require('node:test')
const { RUNS, writeJSON } = require('../core/util')
const { designLink, frameInventory, inventory, snapshotFrames } = require('../design/figma_rest')
const { githubLink, matchScreens, checkoutPath, publishDraft, run } = require('../workflow/linked-review')

const home = { key: 'Design', id: '1:2', name: 'Home', page: 'Pages', width: 375 }
const about = { key: 'Design', id: '1:3', name: 'About', page: 'Pages', width: 1024 }
const unknown = { key: 'Design', id: '1:4', name: 'Second idea', page: 'Pages', width: 375 }
const html = (title) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
const fixture = { repo: 'example/review', url: 'https://github.com/example/review', branch: 'main', can_publish: true }
const execGit = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function createJob (t, options = {}) {
  const id = 'repair-' + randomUUID()
  const dir = path.join(RUNS, id)
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(checkoutPath(id), { recursive: true, force: true })
  })
  writeJSON(path.join(dir, 'linked-review.json'), { run_id: id, state: 'queued', mode: 'inspect',
    github_url: fixture.url, figma_url: 'https://www.figma.com/design/Design', app_dir: '', mappings: {}, publish: false, ...options })
  return { id, dir }
}

const source = (frame) => ({
  frame: { id: frame.id, name: frame.name, w: frame.width, h: 812 },
  tokens: {}, nodes: [], figma: { file_key: frame.key }
})

function mockProviders (frames) {
  return {
    githubStatus: async () => fixture,
    inventory: async () => ({ files: [{ key: 'Design', name: 'Pages' }], frames }),
    clone: async (_, dest) => {
      fs.mkdirSync(dest)
      fs.writeFileSync(path.join(dest, 'index.html'), html('Home'))
      fs.writeFileSync(path.join(dest, 'about.html'), html('About'))
      return 'a'.repeat(40)
    },
    snapshotFrames: async (selected, folder) => {
      const images = new Map()
      for (const frame of selected) {
        const files = path.join(folder, frame.id.replace(':', '-'))
        const design = path.join(files, 'design.json')
        writeJSON(design, source(frame))
        fs.writeFileSync(path.join(files, 'design.png'), png)
        images.set(frame.key + ':' + frame.id, design)
      }
      return images
    }
  }
}

test('links accept only the specified providers and screen matches surface ambiguity', () => {
  assert.deepEqual(githubLink('https://github.com/example/review.git'), { repo: fixture.repo, url: fixture.url })
  assert.throws(() => githubLink('https://github.com.evil.example/example/review'))
  assert.throws(() => githubLink('https://github.com/example/review/issues/1'))
  assert.throws(() => designLink('https://figma.com@localhost/design/Design'))
  assert.equal(designLink('https://www.figma.com/files/team/42/project/123').folder, '123')
  const a = { id: '1:2', name: 'Home', type: 'FRAME', absoluteBoundingBox: { width: 375, height: 800 }, children: [{ type: 'FRAME' }] }
  const b = { ...a, id: '1:3', visible: false }
  const tree = { type: 'DOCUMENT', children: [{ name: 'Page', type: 'CANVAS', children: [{ type: 'SECTION', children: [a, b] }] }] }
  assert.deepEqual(frameInventory(tree), [{ id: '1:2', name: 'Home', page: 'Page', width: 375 }])

  const screens = [
    { id: 'home', path: '/', title: 'Home' },
    { id: 'about', path: '/about', title: 'About' },
    { id: 'about-2', path: '/store/about', title: 'About' }
  ]
  const result = matchScreens([home, about, unknown], screens, { 'Design:1:4': '/products/123' })
  assert.deepEqual(result.pairs.map(row => row.screen.path), ['/', '/products/123'])
  assert.equal(result.missing[0].reason, 'ambiguous')
  assert.deepEqual(result.missing[0].choices, ['/about', '/store/about'])
  assert.throws(() => matchScreens([home], screens, {'Design:1:2':'//example.com'}))
})

test('Figma project inventory snapshots the matching version without forwarding the token to images', async t => {
  const { dir } = createJob(t)
  const node = { type: 'FRAME', id: '1:2', name: 'Home', absoluteBoundingBox: { x: 0, y: 0, width: 375, height: 812 }, children: [] }
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input)
    if (url.hostname === 'cdn.figma.com') {
      assert.equal(options.headers, undefined)
      return new Response(png)
    }
    assert.equal(url.hostname, 'api.figma.com')
    assert.equal(options.headers['X-Figma-Token'], 'fixture')
    if (url.pathname === '/v2/folders/123/files') return Response.json({ files: [{ key: 'Design' }] })
    if (url.pathname === '/v2/folders/123/folders') return Response.json({ folders: [] })
    if (url.pathname === '/v1/files/Design') return Response.json({
      name: 'Demo', version: 'v2', document: { type: 'DOCUMENT', children: [{ type: 'CANVAS', name: 'Pages', children: [node] }] }
    })
    assert.equal(url.searchParams.get('version'), 'v2')
    assert.equal(url.searchParams.get('ids'), '1:2')
    if (url.pathname.endsWith('/nodes')) return Response.json({ nodes: { '1:2': { document: node } } })
    assert.equal(url.pathname, '/v1/images/Design')
    return Response.json({ images: { '1:2': 'https://cdn.figma.com/frame.png' } })
  })
  const result = await inventory('https://www.figma.com/project/123', 'fixture')
  assert.equal(result.frames.length, 1)
  const paths = await snapshotFrames(result.frames, path.join(dir, 'designs'), 'fixture')
  assert.equal(JSON.parse(fs.readFileSync(paths.get('Design:1:2'))).frame.id, '1:2')
})

test('Figma MCP import works without a REST token and preserves the selected revision', async t => {
  const { importSnapshot, inventory: mcpInventory, snapshotFrames: mcpSnapshots } = require('../design/figma-mcp')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-figma-mcp-'))
  const previousDir = process.env.DQA_FIGMA_MCP_DIR
  const previousToken = process.env.FIGMA_TOKEN
  process.env.DQA_FIGMA_MCP_DIR = dir
  delete process.env.FIGMA_TOKEN
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    if (previousDir === undefined) delete process.env.DQA_FIGMA_MCP_DIR
    else process.env.DQA_FIGMA_MCP_DIR = previousDir
    if (previousToken !== undefined) process.env.FIGMA_TOKEN = previousToken
  })
  const file = 'https://www.figma.com/design/Design'
  const read = (frame) => ({ spec: { ...source(frame), frame: { id: frame.id, name: frame.name, width: frame.width, height: 812 } }, png: png.toString('base64') })
  await assert.rejects(mcpInventory(file), /MCP/)
  assert.throws(() => importSnapshot({ key: 'Other', frames: [read(home)] }), /일치/)
  const initial = importSnapshot({ key: 'Design', frames: [read(home)] })
  await assert.rejects(mcpInventory(file), /일부 프레임/)
  await assert.rejects(mcpInventory(file + '?node-id=1-3'), /먼저 가져와/)
  const selected = await mcpInventory(file + '?node-id=1-2')
  assert.equal(selected.url, file + '?node-id=1-2')
  assert.equal(selected.source, 'figma-mcp')
  assert.equal(selected.frames[0].version, initial.version)

  importSnapshot({ key: 'Design', scope: 'file', frames: [read({ ...home, name: 'New' }), read(about)] })
  assert.equal((await mcpInventory(file)).frames.length, 2)
  const paths = await mcpSnapshots(selected.frames, path.join(dir, 'run'))
  const spec = paths.get('Design:1:2')
  assert.equal(JSON.parse(fs.readFileSync(spec)).frame.name, 'Home')
  assert.deepEqual(fs.readFileSync(path.join(path.dirname(spec), 'design.png')), png)
})

test('link review compares the two automatically mapped screens in Chromium', async t => {
  const { id, dir } = createJob(t)
  const result = await run(id, mockProviders([home, about]))
  assert.equal(result.state, 'inspected', result.error)
  assert.deepEqual(result.linked.map(row => row.path), ['/', '/about.html'])
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')))
  assert.equal(manifest.status, 'done')
  assert.deepEqual(Object.values(manifest.design).map(spec => spec.frame_id).sort(), ['1:2', '1:3'])
  assert.equal(manifest.failures.length, 0)
})

test('unmapped frames and rejected repair runs never publish a draft', async t => {
  const cases = [[home, unknown], [home]]
  for (const frames of cases) {
    const { id } = createJob(t, { mode: 'model', publish: true })
    const incomplete = frames.length > 1
    const result = await run(id, {
      ...mockProviders(frames),
      repair: async () => ({ state: incomplete ? 'verified' : 'unresolved' }),
      publish: async () => assert.fail('A partially mapped or unresolved run reached PR publishing')
    })
    assert.equal(result.state, incomplete ? 'needs_mapping' : 'unresolved', result.error)
  }
})

test('verified publish uses the pinned Git commit, stages the patch and creates a draft', async t => {
  const { id, dir } = createJob(t, { mode: 'model', publish: true })
  const checkout = checkoutPath(id)
  fs.mkdirSync(checkout, { recursive: true })
  execGit(['init', '-b', 'main'], checkout)
  fs.mkdirSync(path.join(checkout, 'web'))
  const sourceFile = path.join(checkout, 'web', 'index.html')
  fs.writeFileSync(sourceFile, 'before\n')
  execGit(['add', 'web/index.html'], checkout)
  execGit(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'base'], checkout)
  const sha = execGit(['rev-parse', 'HEAD'], checkout)
  const remote = path.join(dir, 'remote.git')
  execGit(['init', '--bare', '-b', 'main', remote], dir)
  execGit(['push', remote, 'main'], checkout)
  writeJSON(path.join(dir, 'local-repair.json'), { state: 'verified', journeys: { total: 2, after: 2 } })
  writeJSON(path.join(dir, 'fix', 'fixes.json'), { combined: {
    ok: true, build_ok: true, fixed_count: 1, fixed: ['issue'], regress: [], edits: [{ file: 'index.html' }]
  } })
  fs.writeFileSync(path.join(dir, 'fix', 'fix_all.patch'), 'diff --git a/index.html b/index.html\n--- a/index.html\n+++ b/index.html\n@@ -1 +1 @@\n-before\n+after\n')
  const calls = []
  const provider = async (program, args, options) => {
    if (program !== 'git' || args.includes('push')) calls.push([program, args])
    if (program === 'git') return execGit(args.map(arg => arg === fixture.url + '.git' ? remote : arg), options.cwd)
    if (program === 'gh') return fixture.url + '/pull/42'
    return ''
  }
  const job = { run_id: id, repository: fixture, missing: [], linked: [{ frame: home, path: '/' }], sha }
  const pr = await publishDraft(job, dir, path.join(checkout, 'web'), provider)
  assert.equal(pr.url, fixture.url + '/pull/42')
  assert.equal(execGit(['show', 'HEAD:web/index.html'], checkout), 'after')
  assert.deepEqual(execGit(['diff', '--name-only', sha], checkout).split('\n'), ['web/index.html'])
  assert.equal(execGit(['rev-parse', 'refs/heads/' + pr.branch], remote), pr.commit)
  assert.equal(execGit(['rev-parse', 'refs/heads/main'], remote), sha)
  assert.equal(calls[0][0], 'git')
  assert.ok(calls[0][1].includes('push'))
  assert.deepEqual(calls[1][1].slice(0, 3), ['pr', 'create', '--draft'])
  assert.ok(calls[1][1].includes('main'))
})
