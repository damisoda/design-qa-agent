const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs'); const os = require('os'); const path = require('path')
const { toSpec, boards } = require('../design/artifact')
const ui = require('../ui/target')

test('아티팩트 추출 결과를 시안 명세로: 버튼은 FRAME, 글자는 버튼의 자식 TEXT, 화면 밖 요소는 뺀다', () => {
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
  const dom = {
    boxes: [
      { i: 1, box: box(20, 700, 350, 52), raw: { hex: '#2F7D5B', a: 1 }, button: true, buttonText: '시작하기', radius: 12, anc: [] },
      { i: 2, box: box(0, 900, 100, 40), raw: { hex: '#000000', a: 1 }, anc: [] },
      { i: 3, box: box(0, 0, 390, 200), raw: { hex: '#000000', a: 0 }, anc: [] }
    ],
    imgs: [{ i: 4, box: box(100, 100, 190, 190), label: 'logo', anc: [] }],
    texts: [{ i: 5, line: box(150, 714, 90, 24), full: '시작하기', style: { fontSize: 16, fontWeight: 700, color: '#FFFFFF' }, anc: [1] }]
  }
  const spec = toSpec(dom, { title: '시작', w: 390, h: 844, file: 'Start.dc.html', bg: '#FAFAF7' })
  assert.equal(spec.source, 'claude-artifact')
  assert.equal(spec.base, '390x844')
  assert.deepEqual(spec.frame.fill, { hex: '#FAFAF7', opacity: 1 })
  const button = spec.nodes.find(n => n.type === 'FRAME')
  assert.equal(button.name, 'Button 시작하기')
  assert.equal(button.children[0].type, 'TEXT')
  assert.equal(button.children[0].text.content, '시작하기')
  assert.ok(spec.nodes.some(n => n.type === 'IMAGE'))
  assert.equal(spec.nodes.length, 2, '화면 밖 상자와 투명 상자는 빠진다')
})

test('canvas.json이 있으면 제목, 크기, 순서를 따르고 없는 파일은 뒤에 붙인다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-art-'))
  try {
    for (const f of ['B.dc.html', 'A.dc.html', 'C.html', 'index.html']) fs.writeFileSync(path.join(dir, f), '<div></div>')
    fs.writeFileSync(path.join(dir, 'canvas.json'), JSON.stringify({ order: ['B.dc.html', 'A.dc.html'], boards: { 'A.dc.html': { title: '02 홈', w: 375, h: 812 }, 'B.dc.html': { title: '01 시작' } } }))
    const list = boards(dir)
    assert.deepEqual(list.map(b => b.title), ['01 시작', '02 홈', 'C'])
    assert.deepEqual([list[1].w, list[1].h], [375, 812])
    assert.deepEqual([list[0].w, list[0].h], [390, 844])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('이름으로 시안 자동 연결: 모든 제목에 붙은 앱 이름은 빼고, 시안 하나는 한 화면에만', () => {
  const screens = [{ id: 's/start', title: '산책 기록 시작' }, { id: 's/login', title: '산책 기록 기존 계정 로그인' }, { id: 's/signup', title: '산책 기록 이메일 가입' }, { id: 's/home', title: '산책 기록 홈' }]
  const designs = [{ name: 'd1', frame: '01.1 기존 계정 로그인' }, { name: 'd2', frame: '01.3 이메일 가입' }, { name: 'd3', frame: '02 홈 · 기록 없음' }, { name: 'd4', frame: '03 설정' }]
  const st = { local: '/p', localInfo: { local: '/p', screens }, designs: {}, recipes: new Set() }
  assert.equal(ui.autoPair(st, designs), 3)
  assert.deepEqual(st.designs, { 's/login': 'd1', 's/signup': 'd2', 's/home': 'd3' })
  assert.ok(!st.designs['s/start'], '맞는 시안이 없으면 비워 둔다')
  assert.deepEqual([...st.recipes].sort(), ['s/home', 's/login', 's/signup'])
  // 이미 고른 짝은 바꾸지 않고, 그 시안을 다른 화면에 다시 쓰지 않는다
  const kept = { local: '/p', localInfo: { local: '/p', screens }, designs: { 's/home': 'd2' }, recipes: new Set(['s/home']) }
  ui.autoPair(kept, designs)
  assert.equal(kept.designs['s/home'], 'd2')
  assert.notEqual(kept.designs['s/signup'], 'd2')
})

test('낱말 점수: 시안 제목의 상태 설명은 감점이 작고, 겹치지 않으면 0', () => {
  assert.ok(ui.matchScore('홈', '02 홈 · 기록 없음') > 0.9)
  assert.ok(ui.matchScore('홈', '02 홈') > ui.matchScore('홈', '02 홈 · 기록 없음'))
  assert.ok(ui.matchScore('로그인', '04 사진 고르기') <= 0)
})

test('값이 없는 시안 항목(M1)은 "undefined → undefined" 대신 측정 문장을 보여 준다', () => {
  const t = require('../ui/triage')
  const d = { rule: 'M1', widths: [{ w: 390, h: 844, text: '시안의 글자 "rewind us"가 구현에 없다' }], design: { values: [{ prop: null, at: 'base' }] } }
  assert.equal(t.fact(d), '시안의 글자 "rewind us"가 구현에 없다')
  const x = { rule: 'X1', widths: [{ w: 390, h: 844, text: '' }], design: { values: [{ prop: '요소', design: '없음', impl: '화면 목록', at: 'base' }] } }
  assert.match(t.fact(x), /없음 → 화면 목록/)
})
