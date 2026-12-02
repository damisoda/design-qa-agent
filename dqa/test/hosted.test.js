const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const hosted = require('../server/hosted')
const { checkTree, prepareMetadata } = require('../targets/isolated-build')

test('hosted web routes require team credentials and limit the GitHub repository', (t) => {
  const variables = { DQA_HOSTED_REPOS: 'example/frontend', DQA_HOSTED_USER: 'tester', DQA_HOSTED_PASSWORD: 'fixture-password' }
  const original = Object.fromEntries(Object.keys(variables).map(key => [key, process.env[key]]))
  Object.assign(process.env, variables)
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  hosted.validate()
  assert.equal(hosted.authorized({ headers: {} }), false)
  assert.equal(hosted.authorized({ headers: { authorization: 'Basic ' + Buffer.from('tester:wrong').toString('base64') } }), false)
  assert.equal(hosted.authorized({ headers: { authorization: 'Basic ' + Buffer.from('tester:fixture-password').toString('base64') } }), true)
  assert.doesNotThrow(() => hosted.assertRepository('Example/Frontend'))
  assert.throws(() => hosted.assertRepository('other/frontend'), /등록/)
  const allow = (verb, route) => hosted.allowed(verb, new URL(route, 'http://localhost'))
  assert.equal(allow('POST', '/api/linked-review/start'), true)
  assert.equal(allow('POST', '/api/apply'), false)
  assert.equal(allow('POST', '/api/local/inspect'), false)
  assert.equal(allow('GET', '/api/runs/repair-1/file/anything'), false)
  assert.equal(allow('GET', '/api/linked-review/status?run=..'), false)
})

test('hosted build inputs reject links and registry overrides', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-hosted-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = path.join(root, 'source')
  const metadata = path.join(root, 'metadata')
  fs.mkdirSync(source)
  fs.mkdirSync(metadata)
  fs.writeFileSync(path.join(source, 'package.json'), '{"name":"project"}')
  const lock = resolved => fs.writeFileSync(path.join(source, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3,
    packages: { '': {}, 'node_modules/dep': { resolved, integrity: 'sha512-fixture' } }
  }))
  lock('https://registry.npmjs.org/dep/-/dep-1.0.0.tgz')
  prepareMetadata(source, metadata)
  assert.deepEqual(fs.readdirSync(metadata).sort(), ['package-lock.json', 'package.json'])
  lock('https://example.test/dep.tgz')
  assert.throws(() => prepareMetadata(source, metadata), /공개 npm/)
  fs.symlinkSync('/etc/passwd', path.join(source, 'external'))
  assert.throws(() => checkTree(source), /연결 파일/)
})
