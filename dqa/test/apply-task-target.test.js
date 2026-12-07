// 여러 화면을 묶은 작업의 수정은 대표 결함에만 기록된다. 묶인 화면의 결함으로 "하나만 적용"을 골라도 그 수정을 찾는다
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { pick } = require('../fix/apply')

const attempt = { ok: true, build_ok: true, failed_sizes: 0, regress: [], edits: [{ file: 'src/components/Bar.tsx', range: { start: 1, end: 2 }, replace: 'x' }] }
const fx = { items: [
  { defect_id: 'cbh-report-A2-2b508b', target_ids: ['cbh-report-A2-2b508b', 'cbh-report_address-A2-2b508b', 'cbh-report_family-A2-2b508b'], verified: 0, attempts: [attempt] },
  { defect_id: 'cbh-auth-A2-aaa', target_ids: ['cbh-auth-A2-aaa'], verified: null, attempts: [] }
] }

test('대표 결함과 묶인 화면의 결함 모두 같은 검증된 수정을 고른다', () => {
  assert.equal(pick(fx, 'cbh-report-A2-2b508b').label, '결함 cbh-report-A2-2b508b의 수정')
  const sel = pick(fx, 'cbh-report_address-A2-2b508b')
  assert.deepEqual(sel.edits, attempt.edits)
  assert.match(sel.label, /화면 3곳을 함께 고친 cbh-report-A2-2b508b의 수정/)
})

test('검증된 수정이 없거나 어느 작업에도 없는 결함은 예전처럼 거절한다', () => {
  assert.throws(() => pick(fx, 'cbh-auth-A2-aaa'), /검증된 수정이 없다/)
  assert.throws(() => pick(fx, 'cbh-none-A2-zzz'), /검증된 수정이 없다/)
})

// 공통 코드 수정이 다른 화면의 결함 작업을 '함께 해결'로 건너뛰면 그 결함에는 기록이 없다. 수정 기록의 fixed(다시 잰 결과)로 찾는다
test('검증된 수정이 다시 재어 함께 없앤 다른 화면의 결함도 그 수정을 고른다', () => {
  const shared = { ...attempt, fixed: ['shop-home-A2-1', 'shop-cart-A2-2'] }
  const fx2 = { items: [{ defect_id: 'shop-home-A2-1', target_ids: ['shop-home-A2-1'], verified: 0, attempts: [shared] }] }
  const sel = pick(fx2, 'shop-cart-A2-2')
  assert.deepEqual(sel.edits, attempt.edits)
  assert.match(sel.label, /shop-home-A2-1의 수정을 다시 재어 함께 사라짐/)
  assert.throws(() => pick(fx2, 'shop-search-A2-3'), /검증된 수정이 없다/)
})
