// 결함마다 보여 줄 상태를 엔진 기록만으로 정한다. 화면은 이 값을 그대로 쓰고 따로 판정하지 않는다.
// 근거: fix/fixes.json(개별 수정 검증), fixes.json의 combined(묶음 회귀검증), fix/comparison.json의 coverage_errors,
// manifest.failures(측정 실패), 허용 목록(의도한 차이 표시).
// status 값: open(수정 시도 전), verified(개별 수정 검증됨), combined(묶음 적용에서만 사라짐, 묶음 검증 통과 때만),
//            failed(고쳐 봤지만 검증 실패), not_fixed(고치지 않음), unmeasured(측정 안 됨)
// accepted는 상태 위에 덧붙는 표시이고 status를 바꾸지 않는다.
const { assertVerifiedCombined } = require('../fix/validation')

const sizesOf = d => (d.widths || []).map(w => `${w.w}x${w.h}`)
// 묶음 회귀검증에서 사용자 흐름을 얼마나 확인했는지. 검사 환경 탓으로 수정 전부터 같은 단계에서 실패한 흐름(environment_journeys)은
// 회귀 실패로 세지 않지만 검증한 것도 아니므로 따로 돌려준다. 키 모양은 recipes/journeys.js의 '화면|흐름|크기'
const callPath = u => String(u).replace(/^[a-z]+:\/\/[^/]+/, '')
function journeyCoverage (c) {
  const rows = (c && c.journeys) || []
  const env = (c && c.environment_journeys) || []
  if (!rows.length && !env.length) return null
  const key = j => `${j.screen}|${j.id}|${j.size}`
  const environment = env.map(k => {
    const r = rows.find(j => key(j) === k) || {}
    const [screen, id, size] = String(k).split('|')
    return { key: k, screen, id, size, step: r.failed_step ?? null, calls: [...(r.blocked || []), ...(r.unserved || [])].map(callPath).slice(0, 3) }
  })
  return { total: rows.length, passed: rows.filter(j => j.ok).length, environment }
}
function bundleOf (fix) {
  if (!fix || !fix.combined) return { verified: false, reason: fix ? '묶음 회귀검증 기록이 없습니다' : null }
  const journeys = journeyCoverage(fix.combined)
  try { assertVerifiedCombined(fix.combined); return { verified: true, reason: null, journeys } } catch (e) {
    const c = fix.combined
    const reason = (c.coverage_errors || [])[0] || (c.build_ok === false ? '수정본 빌드 실패' : (c.regress || []).length ? `다른 결함 ${c.regress.length}건이 새로 생김` : c.failed_sizes ? `측정 실패 ${c.failed_sizes}개 크기` : '묶음 검증을 통과하지 못함')
    return { verified: false, reason, journeys }
  }
}
// 수정 기록 찾기: 그 결함의 작업(defect_id, target_ids), 없으면 다른 작업의 검증된 수정이 등록 화면 전체를 다시 재어 함께 없앤 결함(attempts[verified].fixed).
// 공통 코드를 고친 수정은 다른 화면의 결함 작업을 '함께 해결'로 건너뛰므로(fix.js covered) 그 결함에는 따로 기록이 없다
const verifiedFixed = (x, id) => x.verified !== null && x.verified !== undefined && ((x.attempts || [])[x.verified]?.fixed || []).includes(id)
function itemOf (fix, d) {
  const items = (fix && fix.items) || []
  return items.find(x => x.defect_id === d.id || (x.target_ids || []).includes(d.id)) || items.find(x => verifiedFixed(x, d.id)) || null
}
function statusOf (d, { fix, comparison, failures, accepted, bundle } = {}) {
  const b = bundle || bundleOf(fix)
  const sizes = sizesOf(d)
  const failed = (failures || []).filter(f => (f.side || 'head') === 'head' && f.screen === d.screen && (!f.size || sizes.includes(String(f.size))))
  const item = itemOf(fix, d)
  const out = (status, reason) => ({ status, reason: reason || null, accepted: !!accepted })
  if (failed.length) return out('unmeasured', failed[0].error || '측정 실패')
  if (!item) return out('open')
  if (item.verified !== null && item.verified !== undefined) return out('verified', item.defect_id !== d.id && !(item.target_ids || []).includes(d.id) ? `다른 결함(${item.defect_id})의 수정으로 함께 해결` : null)
  const coverage = ((comparison && comparison.coverage_errors) || []).find(e => String(e).includes(d.screen))
  if (coverage) return out('unmeasured', String(coverage))
  if (item.resolved_by_combined && b.verified) return out('combined')
  // 수정 시도: 채택 후보에 편집이 있거나, 행동 기록에 편집(edit_*, rn_*)이나 오류가 있다. 찾기와 읽기만 있으면 고치지 않은 것
  const trail = item.trail || []
  const error = trail.find(t => t.action === '오류')
  const tried = (item.attempts || []).some(a => (a.edits || []).length) || trail.some(t => /^(edit|rn_)/.test(t.action || ''))
  if (error && !item.skipped) return out('failed', error.result || null)
  if (item.skipped || !tried) return out('not_fixed', item.skipped || (trail.at(-1) || {}).result || null)
  return out('failed', (trail.at(-1) || {}).result || null)
}
function annotate (defects, ctx) {
  const bundle = bundleOf(ctx.fix)
  return { defects: (defects || []).map(d => ({ ...d, ...(() => { const s = statusOf(d, { ...ctx, bundle, accepted: ctx.isAccepted ? ctx.isAccepted(d) : false }); return { status: s.status, status_reason: s.reason, accepted: s.accepted } })() })), bundle }
}
module.exports = { statusOf, bundleOf, annotate, journeyCoverage, itemOf }
