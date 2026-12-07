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

test('2단계 자동 짝짓기: 모든 제목에 붙은 앱 이름은 빼고, 화면 하나는 한 프레임에만', () => {
  const { pair } = require('../ui/start')
  const screens = [{ id: 's/start', title: '산책 기록 시작', path: '/' }, { id: 's/login', title: '산책 기록 기존 계정 로그인', path: '/login' }, { id: 's/signup', title: '산책 기록 이메일 가입', path: '/signup' }, { id: 's/home', title: '산책 기록 홈', path: '/home' }]
  const designs = [{ name: 'd1', frame: '01.1 기존 계정 로그인' }, { name: 'd2', frame: '01.3 이메일 가입' }, { name: 'd3', frame: '02 홈 · 기록 없음' }, { name: 'd4', frame: '03 설정' }]
  const out = pair(designs, screens, [])
  assert.deepEqual(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.screen])), { d1: 's/login', d2: 's/signup', d3: 's/home', d4: '' })
  assert.equal(out.d4.how, 'none', '맞는 화면이 없으면 비워 둔다')
  // 저장된 연결이 먼저고, 그 화면은 다른 프레임에 다시 쓰지 않는다
  const kept = pair(designs, screens, [{ id: 's/home', design: 'd2', path: '/home' }])
  assert.equal(kept.d2.screen, 's/home'); assert.equal(kept.d2.how, 'saved')
  assert.notEqual(kept.d3.screen, 's/home')
})

test('2단계 자동 짝짓기: 아티팩트 시안은 만든 파일과 같은 이름의 화면에 먼저 붙는다', () => {
  const { pair } = require('../ui/start')
  const screens = [{ id: 'a', title: '01 로그인', path: '/OrigLogin.dc.html' }, { id: 'b', title: '01 로그인', path: '/OrigMain.dc.html' }]
  const out = pair([{ name: 'x', frame: '01 로그인', file: 'OrigMain.dc.html' }], screens, [])
  assert.deepEqual(out.x, { screen: 'b', how: 'file' })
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

test('렌더 전 템플릿 자리({{...}})가 든 글자는 시안 글자로 넣지 않고, 상자 이름에서도 지운다', () => {
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
  const dom = {
    boxes: [{ i: 1, box: box(20, 700, 350, 52), raw: { hex: '#EEEEEE', a: 1 }, button: true, buttonText: '{{count}}장 올리기', radius: 26, anc: [] }],
    texts: [
      { i: 2, line: box(24, 80, 200, 20), full: '{{cur.kind}} · {{pos}} / {{total}}', style: {}, anc: [] },
      { i: 3, line: box(24, 120, 200, 20), full: '지수 응답 · {{cur.friend}}', style: {}, anc: [] },
      { i: 4, line: box(24, 160, 200, 30), full: '같은 순간이 맞나요?', style: {}, anc: [] },
      { i: 5, line: box(150, 714, 90, 24), full: '{{count}}장 올리기', style: {}, anc: [1] }
    ]
  }
  const spec = toSpec(dom, { title: '후보 확인', w: 390, h: 844 })
  const texts = []
  const walk = (ns) => ns.forEach(n => { if (n.type === 'TEXT') texts.push(n.text.content); if (n.children) walk(n.children) })
  walk(spec.nodes)
  assert.deepEqual(texts, ['같은 순간이 맞나요?'])
  assert.equal(spec.nodes.find(n => n.type === 'FRAME').name, 'Button 장 올리기')
  assert.equal(spec.skipped_template_texts.length, 3)
  assert.equal(toSpec({ texts: [dom.texts[2]] }, { title: 'x', w: 390, h: 844 }).skipped_template_texts, undefined, '템플릿이 없으면 필드도 없다')
})


test('아티팩트 캡처 전에 기본값, 조건 분기와 반복 목록을 렌더링한다', async () => {
  const { launch } = require('../measure/browser')
  const { renderArtifactTemplate } = require('../design/artifact-template')
  const browser = await launch()
  try {
    const page = await browser.newPage()
    await page.setContent(`
      <x-dc>
        <h1>{{title}}</h1>
        <sc-if value="{{ready}}"><button>준비 완료</button></sc-if>
        <sc-for list="{{items}}" as="item"><p aria-label="{{item.name}}">{{item.name}}</p></sc-for>
      </x-dc>
      <script type="text/x-dc" data-dc-script data-props='{"phase":{"default":"분석 중"}}'>
        class Component extends DCLogic {
          renderVals () {
            return { title: this.props.phase, ready: false, items: [{ name: '하루' }, { name: '지수' }] }
          }
        }
      </script>
    `)
    await page.evaluate(renderArtifactTemplate)
    assert.equal(await page.locator('h1').textContent(), '분석 중')
    assert.equal(await page.locator('button').count(), 0)
    assert.deepEqual(await page.locator('p').allTextContents(), ['하루', '지수'])
    assert.equal(await page.getByLabel('지수').count(), 1)
  } finally { await browser.close() }
})

test('검사 준비 단계: 화면 이름으로 시작 주소, 단계, 저장소 값을 레시피에 넣고 없는 화면은 그대로 둔다', () => {
  const { prepared } = require('../server/local-selection')
  const prep = { screens: { Room: { set_storage: { s: 1 }, start: { path: '/' }, steps: [{ click: { text: '새 방' } }], ready: { text: '초대 코드' } } } }
  assert.deepEqual(prepared(prep, { screen_name: 'Room', path: '/dqa-screen/Room' }), { set_storage: { s: 1 }, start: { path: '/' }, steps: [{ click: { text: '새 방' } }], ready: { stable_ms: 400, text: '초대 코드' } })
  assert.deepEqual(prepared(prep, { screen_name: 'Login', path: '/dqa-screen/Login' }), {})
  assert.deepEqual(prepared(null, { screen_name: 'Room' }), {})
  assert.equal(prepared({ screens: { Room: { start: { path: 'https://evil' } } } }, { screen_name: 'Room' }).start, undefined, '외부 주소는 시작 주소로 쓰지 않는다')
})
