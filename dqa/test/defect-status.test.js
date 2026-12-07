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

test('묶음 회귀검증에서 검사 환경 탓으로 뺀 사용자 흐름을 따로 돌려준다', () => {
  const { bundleOf, journeyCoverage } = require('../core/defect-status')
  const combined = {
    journeys: [
      { screen: 'shop/cart', id: 'checkout', size: '390x844', ok: true },
      { screen: 'shop/search', id: 'search-address', size: '390x844', ok: false, failed_step: 4, unserved: ['http://127.0.0.1:5173/api/geo?q=1'] }
    ],
    environment_journeys: ['shop/search|search-address|390x844']
  }
  const j = journeyCoverage(combined)
  assert.equal(j.total, 2)
  assert.equal(j.passed, 1)
  assert.deepEqual(j.environment, [{ key: 'shop/search|search-address|390x844', screen: 'shop/search', id: 'search-address', size: '390x844', step: 4, calls: ['/api/geo?q=1'] }])
  assert.equal(journeyCoverage({}), null)
  // 검증 통과 여부와 관계없이 흐름 범위를 함께 준다
  assert.ok(bundleOf({ combined: { ...combined, ok: false } }).journeys.environment.length === 1)
})

test('다른 결함의 검증된 수정이 함께 없앤 결함은 수정 검증됨이고 이유를 남긴다', () => {
  const fix = { items: [{ defect_id: 'home-A2', target_ids: ['home-A2'], verified: 0, attempts: [{ edits: [{ file: 'shared.css' }], fixed: ['home-A2', 'cart-A2'] }], trail: [] }] }
  const s = statusOf(d('cart-A2', 'cart'), { fix })
  assert.equal(s.status, 'verified')
  assert.match(s.reason, /home-A2/)
  assert.equal(statusOf(d('search-A2', 'search'), { fix }).status, 'open')
})
