const { test } = require('node:test')
const assert = require('node:assert/strict')
const { statusOf, bundleOf, annotate } = require('../core/defect-status')

const d = (id, screen = 's1', sizes = ['390x844']) => ({ id, screen, rule: 'D2', fps: [id], widths: sizes.map(s => { const [w, h] = s.split('x').map(Number); return { w, h } }) })
const good = { ok: true, build_ok: true, coverage_errors: [], failed_sizes: 0, regress: [], edits: [{ file: 'a.css' }], fixed_count: 2 }
const edit = [{ edits: [{ file: 'a.css' }] }]

test('결함 상태: 엔진 기록에서만 정하고 개별 검증과 묶음 검증을 섞지 않는다', () => {
  const fix = { combined: good, items: [
    { defect_id: 'a', verified: 0, attempts: edit },
    { defect_id: 'b', verified: null, resolved_by_combined: true, attempts: edit },
    { defect_id: 'c', verified: null, attempts: edit, trail: [{ result: '결함 남음' }] },
    { defect_id: 'd', verified: null, attempts: [], skipped: '공통 컴포넌트라 건너뜀' }
  ] }
  assert.equal(statusOf(d('a'), { fix }).status, 'verified')
  assert.equal(statusOf(d('b'), { fix }).status, 'combined')
  assert.deepEqual(statusOf(d('c'), { fix }), { status: 'failed', reason: '결함 남음', accepted: false })
  assert.deepEqual(statusOf(d('d'), { fix }), { status: 'not_fixed', reason: '공통 컴포넌트라 건너뜀', accepted: false })
  assert.equal(statusOf(d('e'), { fix }).status, 'open')
  const more = { items: [
    { defect_id: 'r', verified: null, attempts: [], trail: [{ action: 'read', result: 'a.tsx' }, { action: 'search', result: '1줄' }] },
    { defect_id: 'x', verified: null, attempts: [], trail: [{ action: 'read', result: 'a.tsx' }, { action: '오류', result: 'This operation was aborted' }] },
    { defect_id: 'l', verified: null, attempts: [], trail: [{ action: 'edit_lines', result: '수정 실패: Missing semicolon' }] }
  ] }
  assert.equal(statusOf(d('r'), { fix: more }).status, 'not_fixed')
  assert.deepEqual(statusOf(d('x'), { fix: more }), { status: 'failed', reason: 'This operation was aborted', accepted: false })
  assert.equal(statusOf(d('l'), { fix: more }).status, 'failed')
  assert.equal(statusOf(d('e'), {}).status, 'open')
})

test('묶음 검증 실패: 함께 적용으로 사라진 결함도 해결로 표시하지 않는다', () => {
  const fix = { combined: { ...good, regress: [{ rule: 'R1' }] }, items: [{ defect_id: 'b', verified: null, resolved_by_combined: true, attempts: edit }] }
  assert.equal(bundleOf(fix).verified, false)
  assert.match(bundleOf(fix).reason, /다른 결함 1건/)
  assert.equal(statusOf(d('b'), { fix }).status, 'failed')
  assert.equal(bundleOf(null).verified, false)
})

test('측정 실패와 재검증 범위 누락은 측정 안 됨이고, 의도 표시는 상태를 바꾸지 않는다', () => {
  const failures = [{ side: 'head', screen: 's1', size: '390x844', error: 'timeout' }, { side: 'base', screen: 's2', size: '390x844', error: 'x' }]
  assert.deepEqual(statusOf(d('a'), { failures }), { status: 'unmeasured', reason: 'timeout', accepted: false })
  assert.equal(statusOf(d('a', 's2'), { failures }).status, 'open')
  const fix = { combined: good, items: [{ defect_id: 'c', verified: null, resolved_by_combined: true, attempts: edit }] }
  assert.equal(statusOf(d('c', 's3'), { fix, comparison: { coverage_errors: ['s3 390x844 재측정 없음'] } }).status, 'unmeasured')
  const view = annotate([d('a')], { fix: { combined: good, items: [{ defect_id: 'a', verified: 1, attempts: edit }] }, isAccepted: () => true })
  assert.equal(view.defects[0].status, 'verified'); assert.equal(view.defects[0].accepted, true); assert.equal(view.bundle.verified, true)
})
