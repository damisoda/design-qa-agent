// 화면 상태 판단(S1): 구현 화면이 시안과 다른 상태로 열렸을 때, 그것이 데이터·API 상태 차이인지 코드 결함인지 로컬 모델이 판단한다.
// 측정은 도구가 했다. 모델은 번호를 붙인 사실(구현 화면 글자, 시안에만 있는 글자, 화면이 받은 API 응답, 화면 소스 줄)만 보고 고른다.
// 근거는 사실 번호로만 고르게 한다(스키마의 enum). 작은 모델이 문장을 바꿔 쓰거나 지어내도 근거는 실제 사실 줄로만 남는다.
const fs = require('fs')
const path = require('path')

const VERDICTS = { data_state: '데이터·API 상태 차이', code_defect: '코드 결함', unclear: '판단 보류' }
const SYSTEM = [
  '너는 디자인 검수 도구의 판정자다. 구현 화면이 시안과 다른 상태로 열렸다(시안 글자 절반 넘게 없음).',
  '번호가 붙은 사실만 보고 원인을 하나 고른다.',
  '- data_state: 서버 응답이나 데이터가 시안과 달라 코드가 다른 분기(오류·빈 상태·권한 요청·로딩)를 보여 준 경우. 예: 구현 화면 글자가 오류·빈 상태 문구이고, 화면 소스에 데이터를 불러오다 실패하면 그 문구를 보여 주는 분기가 있다. API 응답이 404·403·빈 목록이면 더 확실하다.',
  '- code_defect: 데이터는 정상인데 화면 코드가 시안 내용을 그리지 않는 경우. 예: API가 성공(200)했고 오류 문구도 없는데 시안 글자가 화면에 없다.',
  '- unclear: 근거가 모자라 고를 수 없다.',
  'evidence에는 판단 근거가 되는 사실 번호(F·M·A·S로 시작)를 1~3개 고른다. 가장 직접적인 근거(오류 문구, 실패한 API 응답, 오류 분기 소스 줄)를 먼저 고른다.',
  'reason은 사람이 읽을 한두 문장으로 쓴다. 사실 번호(F1, M1 등)는 reason에 쓰지 않는다.'
].join('\n')

function sourceLines (srcRoot, rel) {
  if (!srcRoot || !rel || rel.includes('..')) return []
  try {
    const root = path.resolve(srcRoot); const file = path.resolve(root, rel)
    if (!file.startsWith(root + path.sep)) return []
    // 데이터 불러오기·오류·로딩·분기와 관련된 줄만 번호를 붙여 넘긴다(전체 파일보다 작은 모델이 근거를 고르기 쉽다)
    return fs.readFileSync(file, 'utf8').split('\n').map((t, i) => ({ n: i + 1, t: t.trim() }))
      .filter((x) => x.t && /catch|error|Error|loading|Loading|empty|Empty|notFound|not_found|then\(|await |fetch|status|preview|load|if \(|\? \(/.test(x.t))
      .slice(0, 30).map((x) => ({ id: `S${x.n}`, text: `소스 ${rel}:${x.n} ${x.t.slice(0, 140)}` }))
  } catch { return [] }
}

function facts (d, srcRoot) {
  const st = d.state || {}
  const api = (st.api || []).map((a) => `${a.method} ${a.path} → ${a.status}${a.body ? ` ${a.body}` : ''}`)
  const lines = [
    // 두 글자 이하(×, 닫기 같은 버튼 글자)는 판단 근거가 되지 않아 뺀다
    ...(st.impl_texts || []).filter((t) => String(t).trim().length > 2).map((t, i) => ({ id: `F${i + 1}`, text: `구현 화면 글자: "${t}"` })),
    ...(st.missing_texts || []).map((t, i) => ({ id: `M${i + 1}`, text: `시안에만 있는 글자: "${t}"` })),
    ...api.map((t, i) => ({ id: `A${i + 1}`, text: `화면이 받은 API 응답: ${t}` })),
    ...sourceLines(srcRoot, st.source)
  ]
  const text = [
    `화면: ${d.screen_title || d.screen}`,
    api.length ? '' : '화면이 받은 API 응답: (네트워크 호출 없음. 앱 안의 예시 데이터를 쓰거나 응답을 받기 전일 수 있다)',
    ...lines.map((l) => `${l.id} ${l.text}`)
  ].filter(Boolean).join('\n')
  return { api, lines, text }
}

function schemaFor (ids) {
  return {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: Object.keys(VERDICTS) },
      evidence: { type: 'array', items: ids.length ? { type: 'string', enum: ids } : { type: 'string' }, maxItems: 3 },
      reason: { type: 'string' }
    },
    required: ['verdict', 'evidence', 'reason']
  }
}

async function judgeState (d, { cfg, srcRoot, ask }) {
  const f = facts(d, srcRoot)
  const byId = new Map(f.lines.map((l) => [l.id, l.text]))
  const t0 = Date.now()
  const r = await ask(cfg, schemaFor([...byId.keys()]), [{ role: 'system', content: SYSTEM }, { role: 'user', content: `${f.text}\n\n위 사실로 판단 JSON을 써라.` }])
  const a = r && r.ans
  const base = { model: cfg.ollama && cfg.ollama.model, ms: Date.now() - t0, api: f.api.slice(0, 6) }
  if (!a || !VERDICTS[a.verdict]) return { ...base, status: 'fallback', verdict: 'unclear', label: VERDICTS.unclear, reason: '모델 답이 형식에 맞지 않았다' }
  // 실제 사실 번호만 근거로 남긴다. 판단을 내렸는데 근거 번호가 하나도 없으면 보류한다
  const ids = [...new Set((Array.isArray(a.evidence) ? a.evidence : []).map(String))].filter((id) => byId.has(id)).slice(0, 3)
  if (a.verdict !== 'unclear' && !ids.length) return { ...base, status: 'ungrounded', verdict: 'unclear', label: VERDICTS.unclear, reason: `모델이 근거 사실을 고르지 않아 판단을 보류한다(모델 답: ${VERDICTS[a.verdict]})`, model_verdict: a.verdict }
  const quotes = ids.map((id) => byId.get(id))
  return { ...base, status: 'ok', verdict: a.verdict, label: VERDICTS[a.verdict], evidence_ids: ids, quotes, evidence: quotes.join(' / ').slice(0, 300), reason: String(a.reason || '').slice(0, 300) }
}

module.exports = { judgeState, facts, schemaFor, VERDICTS }
