// X1 시안에 없는 요소: 구현에만 있는 버튼(개발용 바로가기 등)을 잡고, 시안에 있는 버튼과 아이콘 버튼은 넘긴다
const { test } = require('node:test')
const assert = require('node:assert')
const { compareDesign, designDefects } = require('../design/compare')

const B = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h })
const text = (id, content, y) => ({ id, name: content, type: 'TEXT', x: 24, y, w: 200, h: 20, text: { content, fontSize: 16, fontWeight: 400, color: { hex: '#111111' } } })
const spec = { base: '375x812', frame: { width: 375, height: 812 }, nodes: [text('a', '올해 우리는', 80), text('b', '앨범 만들기', 400), text('c', '초대 코드로 참여', 460)] }
const T = (i, s, y, anc = [0]) => ({ i, tag: 'div', cls: [], pcls: [], label: s, path: `div${i}`, anc, full: s, own: s, mixed: false, box: B(24, y, 200, 20), line: B(24, y, 200, 20), style: { fontSize: 16, fontWeight: 400, lineHeight: 20, letterSpacing: 0, color: '#111111' }, display: 'block' })
const btn = (i, s, y, extra = {}) => ({ i, tag: 'div', cls: [], pcls: [], label: s, path: `div${i}`, anc: [0], button: true, buttonText: s, viewportTop: y, box: B(24, y, 120, 36), fill: null, raw: null, border: null, radius: 0, ...extra })
const dom = (extraTexts = [], extraBoxes = []) => ({ vw: 375, vh: 812,
  texts: [T(1, '올해 우리는', 80), T(3, '앨범 만들기', 400, [2, 0]), T(5, '초대 코드로 참여', 460, [4, 0]), ...extraTexts],
  boxes: [btn(2, '앨범 만들기', 392), btn(4, '초대 코드로 참여', 452), ...extraBoxes] })
const x1 = (d, s = spec) => compareDesign(s, d, null).issues.filter(x => x.rule === 'X1')

test('시안에 없는 버튼(화면 목록)을 X1로 잡는다', () => {
  const found = x1(dom([T(7, '화면 목록', 20, [6, 0])], [btn(6, '화면 목록', 12)]))
  assert.deepStrictEqual(found.map(x => [x.impl_value, x.dom.path]), [['화면 목록', 'div6']])
  const [d] = designDefects(found, { screen: 'oyt/home', side: 'head', ref: 'x', w: 375, h: 812 })
  assert.strictEqual(d.rule_name, '시안에 없는 요소')
  assert.strictEqual(d.design.node, null)
})

test('시안에 있는 버튼, 기호 아이콘 버튼, 시안 밖 버튼, 짝이 적은 시안은 넘긴다', () => {
  assert.deepStrictEqual(x1(dom()), [])
  assert.deepStrictEqual(x1(dom([], [btn(6, '×', 12)])), [])
  assert.deepStrictEqual(x1(dom([], [btn(6, '화면 목록', 900)])), [])
  assert.deepStrictEqual(x1(dom([], [btn(6, '닫기', 0, { box: B(0, 0, 375, 812) })])), [], '화면을 덮는 배경 막(눌러서 닫기)은 새 버튼이 아니다')
  const few = { ...spec, nodes: spec.nodes.slice(0, 2) }
  assert.deepStrictEqual(x1(dom([], [btn(6, '화면 목록', 12)]), few), [])
})

test('겹친 버튼은 바깥 하나만 보고한다', () => {
  const found = x1(dom([], [btn(6, '개발 메뉴 열기', 12), btn(7, '개발 메뉴 열기', 14, { anc: [6, 0] })]))
  assert.deepStrictEqual(found.map(x => x.dom.path), ['div6'])
})
