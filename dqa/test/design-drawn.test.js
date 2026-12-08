const { test } = require('node:test')
const assert = require('node:assert/strict')
const { dqaDesignDom } = require('../design/extract')
const { sameFamily } = require('../design/compare')

test('손그림 SVG로 그린 버튼의 채움과 선을 상자의 배경·테두리로 읽고, 시트에 가린 버튼은 가렸다고 적는다', async () => {
  const browser = await require('../measure/browser').launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.setContent(`<body style="margin:0">
      <div role="button" tabindex="0" style="position:relative;width:300px;height:56px;margin:20px">
        <svg style="position:absolute;left:0;top:0" width="300" height="60"><path d="M2 2 H298 V54 H2 Z" fill="#9C3A32" stroke="#1E1A17" stroke-width="2"/></svg>
        <span style="position:relative;color:#fff">만들기</span>
      </div>
      <button style="position:absolute;left:20px;top:700px;width:100px;height:40px">캡처</button>
      <div style="width:200px;height:40px;border:1.5px solid transparent;background:#eee">투명 테두리</div>
      <div style="position:fixed;left:0;right:0;top:600px;bottom:0;background:#fff">시트</div>
    </body>`)
    const dom = await page.evaluate(dqaDesignDom, {})
    const drawn = dom.boxes.find(b => b.buttonText === '만들기')
    assert.equal(drawn.raw.hex, '#9C3A32')
    assert.deepEqual(drawn.border, { w: 2, color: '#1E1A17' })
    assert.equal(drawn.covered, undefined)
    assert.equal(dom.boxes.find(b => b.buttonText === '캡처').covered, true)
    assert.equal(dom.boxes.find(b => b.label === '투명 테두리').border, null, '투명한 테두리는 테두리가 아니다')
  } finally { await browser.close() }
})

test('SD Gothic Neo 시안과 애플 시스템 글꼴 구현은 같은 글꼴로 본다', () => {
  assert.ok(sameFamily('-apple-system', 'SDNeo'))
  assert.ok(sameFamily('system-ui', 'Apple SD Gothic Neo'))
  assert.ok(!sameFamily('-apple-system', 'Pretendard'))
  assert.ok(!sameFamily('Roboto', 'SDNeo'))
})

test('구현이 누를 수 없는 상태인 버튼의 색 차이는 꺼진 상태 후보 한 건으로 모은다', () => {
  const { compareDesign } = require('../design/compare')
  const spec = { frame: { width: 390, height: 844 }, nodes: [
    { id: 'b', name: 'Button 로그인', type: 'FRAME', x: 20, y: 700, w: 350, h: 52, fill: { hex: '#9C3A32', opacity: 1 }, radius: 0, children: [
      { id: 't', name: '로그인', type: 'TEXT', x: 160, y: 714, w: 60, h: 24, text: { content: '로그인', color: { hex: '#FFFFFF', opacity: 1 }, fontSize: 16, fontWeight: 700 } }] },
    { id: 't2', name: '이메일', type: 'TEXT', x: 20, y: 100, w: 60, h: 20, text: { content: '이메일', fontSize: 14 } },
    { id: 't3', name: '비밀번호', type: 'TEXT', x: 20, y: 200, w: 60, h: 20, text: { content: '비밀번호', fontSize: 14 } }] }
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
  const dom = (off) => ({ boxes: [{ i: 1, box: box(20, 700, 350, 52), fill: '#FFFFFF', raw: { hex: '#FFFFFF', a: 1 }, button: true, buttonText: '로그인', radius: 0, anc: [], ...(off ? { off: true } : {}) }], imgs: [],
    texts: [{ i: 2, box: box(160, 714, 60, 24), line: box(160, 714, 60, 24), full: '로그인', own: '로그인', style: { fontSize: 16, fontWeight: 700, color: '#6B6B6B' }, anc: [1], ...(off ? { off: true } : {}) },
      { i: 3, box: box(20, 100, 60, 20), line: box(20, 100, 60, 20), full: '이메일', own: '이메일', style: { fontSize: 14 }, anc: [] },
      { i: 4, box: box(20, 200, 60, 20), line: box(20, 200, 60, 20), full: '비밀번호', own: '비밀번호', style: { fontSize: 14 }, anc: [] }] })
  const d2 = (r) => (r.issues || r).filter(i => i.rule === 'D2').length
  assert.ok(d2(compareDesign(spec, dom(false))) >= 1, '누를 수 있는 버튼이면 색 차이를 잡는다')
  const off = compareDesign(spec, dom(true)).issues.filter(i => i.rule === 'D2')
  assert.deepEqual(off.map(i => i.metric), ['disabled_state'], '꺼진 버튼은 색 결함 대신 꺼진 상태 후보 한 건')
  assert.equal(off[0].dom.i, 1)
  assert.match(off[0].text, /로그인.*누를 수 없는 상태.*배경 시안 #9C3A32·구현 #FFFFFF.*글자색 시안 #FFFFFF·구현 #6B6B6B/)
  // 꺼진 버튼 배경이 투명이어도 시안 채움과 다르다고 적는다
  const clear = dom(true); clear.boxes[0].fill = null; clear.boxes[0].raw = null
  assert.match(compareDesign(spec, clear).issues.find(i => i.metric === 'disabled_state').text, /배경 시안 #9C3A32·구현 없음/)
})

test('같은 자리 같은 크기의 짧은 값이 다르면 실행 값으로 보고, 시안 글자 절반 넘게 없으면 화면 상태 다름 한 건으로 묶는다', () => {
  const { compareDesign } = require('../design/compare')
  const T = (id, content, x, y, fontSize = 14) => ({ id, name: content, type: 'TEXT', x, y, w: 80, h: 20, text: { content, fontSize } })
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
  const D = (i, full, x, y, fontSize = 14, anc = []) => ({ i, box: box(x, y, 80, 20), line: box(x, y, 80, 20), full, own: full, style: { fontSize }, anc })
  const labels = ['초대 코드', '친구를 기다려요', '방 이름', '사진 고르기', '분석 시작', '나가기']
  const spec = { frame: { width: 390, height: 844 }, nodes: [...labels.map((l, k) => T('l' + k, l, 20, 100 + k * 60)), T('code', 'K7Q2', 200, 100, 20), T('name', '하루', 200, 220)] }
  const full = { boxes: [], imgs: [], texts: [...labels.map((l, k) => D(k + 1, l, 20, 100 + k * 60)), D(20, 'KKHB-S', 200, 100, 20), D(21, '우리반', 200, 220)] }
  const r = compareDesign(spec, full)
  assert.equal(r.issues.filter(i => i.rule === 'M1').length, 0, '예시 코드·이름은 빠진 글자가 아니다')
  assert.deepEqual(r.runtime_values.map(v => v.design).sort(), ['K7Q2', '하루'])
  const loading = { boxes: [], imgs: [], texts: [D(1, '불러오는 중이에요', 100, 400)] }
  const s = compareDesign(spec, loading)
  assert.deepEqual(s.issues.map(i => i.rule), ['S1'])
  const btn = { boxes: [{ i: 30, box: box(190, 210, 100, 40), button: true, buttonText: '취소', anc: [] }], imgs: [], texts: [...labels.map((l, k) => D(k + 1, l, 20, 100 + k * 60)), D(20, 'KKHB-S', 200, 100, 20), D(21, '취소', 200, 220, 14, [30])] }
  assert.ok(compareDesign(spec, btn).issues.some(i => i.rule === 'M1' || i.rule === 'T1'), '버튼 글자는 실행 값으로 넘기지 않는다')
})

test('실행마다 바뀌는 글자(초대 코드)의 결함은 요소 경로가 같으면 같은 결함으로 본다', () => {
  const { compare } = require('../diff/compare')
  const d = (code) => ({ id: 'x-' + code, screen: 's', rule: 'R2', fps: ['text|' + code], max_px: 40, elements: [{ path: 'div>div:nth-of-type(3)' }] })
  assert.equal(compare([d('CEFE-47CW')], [d('KKHB-SX2Q')]).resolved.length, 0)
  const other = { ...d('KKHB-SX2Q'), elements: [{ path: 'div>span' }] }
  assert.equal(compare([d('CEFE-47CW')], [other]).resolved.length, 1)
})

test('실행마다 바뀌는 코드 값은 수정 검증에서 커짐·콘텐츠 누락으로 세지 않는다', () => {
  const { compare } = require('../diff/compare')
  const d = (code, px) => ({ id: 'x-' + code, screen: 's', rule: 'R2', fps: ['text|' + code], max_px: px, elements: [{ path: 'div>div:nth-of-type(3)' }] })
  const head = [d('APMJ-DHHJ', 101)]
  compare([d('UDK7-BYY9', 86)], head)
  assert.equal(head[0].diff.status, 'unchanged')
  const { coverage } = require('../fix/comparison')
  const m = (content) => ({ measurements: [{ screen: 's', w: 390, h: 844, ok: true, content }] })
  assert.deepEqual(coverage(m(['DIV||초대 코드', 'DIV||UDK7-BYY9']), m(['DIV||초대 코드', 'DIV||APMJ-DHHJ'])), [])
  assert.deepEqual(coverage(m(['UDK7-BYY9']), m(['APMJ-DHHJ'])), [])
  assert.equal(coverage(m(['초대 코드', '방에 들어가기']), m(['초대 코드'])).length, 1)
})
