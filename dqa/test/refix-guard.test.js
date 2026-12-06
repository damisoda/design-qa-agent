const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { serve } = require('../server/http')
const { RUNS, writeJSON, readJSON, loadConfig } = require('../core/util')

test('재수정 제한: 수정 기록이 있는 실행은 다시 고치지 않고, 기존 기록을 그대로 둔다', async () => {
  const id = `test-refix-guard-${process.pid}`, dir = path.join(RUNS, id)
  fs.mkdirSync(path.join(dir, 'fix'), { recursive: true })
  writeJSON(path.join(dir, 'manifest.json'), { status: 'done', failures: [], targets: { head: { kind: 'local', src: dir } }, local: { repoCfg: { name: 'static' } } })
  const fixes = { items: [{ defect_id: 'a', verified: 0 }] }, comparison = { verified: true, fixed_count: 1 }
  writeJSON(path.join(dir, 'fix/fixes.json'), fixes); writeJSON(path.join(dir, 'fix/comparison.json'), comparison)
  const server = await serve({ port: '0' }, loadConfig())
  const origin = `http://127.0.0.1:${server.address().port}`
  try {
    for (const body of [{ run_id: id, defect: 'a' }, { run_id: id }]) {
      const response = await fetch(origin + '/api/fix', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DQA': '1' }, body: JSON.stringify(body) })
      assert.equal(response.status, 409)
      assert.match((await response.json()).error, /덮어쓰/)
    }
    assert.deepEqual(readJSON(path.join(dir, 'fix/fixes.json')), fixes)
    assert.deepEqual(readJSON(path.join(dir, 'fix/comparison.json')), comparison)
    assert.equal((await (await fetch(origin + '/health')).json()).running, null)
  } finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }) }
})

test('사용자용 환경 진단: 개발용 항목 없이 group, optional, blocked_by를 준다', async () => {
  const { userChecks } = require('../ops/doctor')
  const cfg = loadConfig(); cfg.ollama = { ...cfg.ollama, url: 'http://127.0.0.1:9' }
  const rows = await userChecks(cfg)
  assert.ok(rows.length >= 5)
  for (const r of rows) { assert.equal(typeof r.group, 'string'); assert.equal(typeof r.optional, 'boolean'); assert.ok('blocked_by' in r) }
  assert.ok(!rows.some(r => /맥미니|Dify|터널|클론/.test(r.name)))
  const byId = Object.fromEntries(rows.map(r => [r.id, r]))
  assert.equal(byId.ollama.ok, false); assert.equal(byId.model.blocked_by, 'ollama'); assert.equal(byId.remote.blocked_by, 'model')
  assert.equal(byId.browser.optional, false)
})
