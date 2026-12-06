// 결함마다 보여 줄 상태를 엔진 기록만으로 정한다. 화면은 이 값을 그대로 쓰고 따로 판정하지 않는다.
// 근거: fix/fixes.json(개별 수정 검증), fixes.json의 combined(묶음 회귀검증), fix/comparison.json의 coverage_errors,
// manifest.failures(측정 실패), 허용 목록(의도한 차이 표시).
// status 값: open(수정 시도 전), verified(개별 수정 검증됨), combined(묶음 적용에서만 사라짐, 묶음 검증 통과 때만),
//            failed(고쳐 봤지만 검증 실패), not_fixed(고치지 않음), unmeasured(측정 안 됨)
// accepted는 상태 위에 덧붙는 표시이고 status를 바꾸지 않는다.
const { assertVerifiedCombined } = require('../fix/validation')

const sizesOf = d => (d.widths || []).map(w => `${w.w}x${w.h}`)
function bundleOf (fix) {
  if (!fix || !fix.combined) return { verified: false, reason: fix ? '묶음 회귀검증 기록이 없습니다' : null }
  try { assertVerifiedCombined(fix.combined); return { verified: true, reason: null } } catch (e) {
    const c = fix.combined
    const reason = (c.coverage_errors || [])[0] || (c.build_ok === false ? '수정본 빌드 실패' : (c.regress || []).length ? `다른 결함 ${c.regress.length}건이 새로 생김` : c.failed_sizes ? `측정 실패 ${c.failed_sizes}개 크기` : '묶음 검증을 통과하지 못함')
    return { verified: false, reason }
  }
}
function itemOf (fix, d) { return ((fix && fix.items) || []).find(x => x.defect_id === d.id || (x.target_ids || []).includes(d.id)) || null }
function statusOf (d, { fix, comparison, failures, accepted, bundle } = {}) {
  const b = bundle || bundleOf(fix)
  const sizes = sizesOf(d)
  const failed = (failures || []).filter(f => (f.side || 'head') === 'head' && f.screen === d.screen && (!f.size || sizes.includes(String(f.size))))
  const item = itemOf(fix, d)
  const out = (status, reason) => ({ status, reason: reason || null, accepted: !!accepted })
  if (failed.length) return out('unmeasured', failed[0].error || '측정 실패')
  if (!item) return out('open')
  if (item.verified !== null && item.verified !== undefined) return out('verified')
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
module.exports = { statusOf, bundleOf, annotate }
