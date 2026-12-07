const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { judgeState, facts, schemaFor } = require('../judge/state-judge')

const cfg = { ollama: { model: 'stub' } }
const d = {
  rule: 'S1', screen: 'invite', screen_title: '초대 받은 친구',
  state: { impl_texts: ['이 코드로 된 방이 없어요', '코드 다시 입력'], missing_texts: ['하루님이 초대했어요', '참여하기'], api: [{ method: 'GET', path: '/rooms/K7Q2MX9P', status: 404, body: '{"error":"invite_not_found"}' }], source: 'src/InviteScreen.jsx' }
}
const srcDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-sj-'))
  fs.mkdirSync(path.join(dir, 'src'))
  fs.writeFileSync(path.join(dir, 'src/InviteScreen.jsx'), "const a = 1\npreviewInvite(code)\n  .catch((error) => setLoadError(joinError(error)))\n")
  return dir
}

test('S1 판단: 사실마다 번호를 붙이고 근거는 그 번호로만 고르게 한다', () => {
  const f = facts(d, srcDir())
  const ids = f.lines.map(l => l.id)
  assert.deepEqual(ids, ['F1', 'F2', 'M1', 'M2', 'A1', 'S2', 'S3'])
  assert.match(f.text, /A1 화면이 받은 API 응답: GET \/rooms\/K7Q2MX9P → 404/)
  assert.match(f.text, /S3 소스 src\/InviteScreen\.jsx:3 \.catch/)
  assert.deepEqual(schemaFor(ids).properties.evidence.items.enum, ids)
})

test('S1 판단: 실제 사실 번호를 든 판단은 받아들이고, 없는 번호는 버린다', async () => {
  const ask = async () => ({ ans: { verdict: 'data_state', evidence: ['A1', 'S3', 'X9'], reason: '서버가 방을 찾지 못해 오류 분기가 열렸다' } })
  const r = await judgeState(d, { cfg, srcRoot: srcDir(), ask })
  assert.equal(r.status, 'ok'); assert.equal(r.verdict, 'data_state'); assert.equal(r.label, '데이터·API 상태 차이')
  assert.deepEqual(r.evidence_ids, ['A1', 'S3'])
  assert.match(r.quotes[0], /404/)
})

test('S1 판단: 근거 번호 없이 내린 판단은 보류한다', async () => {
  const r = await judgeState(d, { cfg, srcRoot: null, ask: async () => ({ ans: { verdict: 'code_defect', evidence: ['Z1'], reason: '지어낸 근거' } }) })
  assert.equal(r.verdict, 'unclear'); assert.equal(r.status, 'ungrounded'); assert.equal(r.model_verdict, 'code_defect')
})

test('S1 판단: 형식에 맞지 않는 답은 판단 보류', async () => {
  const r = await judgeState(d, { cfg, srcRoot: null, ask: async () => ({ ans: null }) })
  assert.equal(r.verdict, 'unclear'); assert.equal(r.status, 'fallback')
})
