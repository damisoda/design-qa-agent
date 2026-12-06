// K2 키보드 가림(흉내): 결함을 심은 React Native 웹 모양 페이지에서 잡히고, 피할 수 있는 배치는 잡지 않는지.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createServer } = require('node:http')
const { launch, newContext } = require('../measure/browser')
const { probeKeyboard, keyboardHeight, detectNativeApp, keyboardHandling, filterKeyboardHandled, keyboardCfg, nativeAppSources } = require('../interact/keyboard')

// React Native 웹이 그리는 모양: 화면 높이를 채우는 세로 상자, 머리, 남은 높이를 채우는 스크롤 상자
const screen = ({ preview = 500, tail = 0, footer = '', fixedRoot = false, buttons = ['수정 저장', '취소'] } = {}) => `<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  html, body { margin: 0; height: 100%; ${fixedRoot ? 'overflow: hidden;' : ''} }
  #root { height: ${fixedRoot ? '956px' : '100%'}; display: flex; flex-direction: column; font: 16px sans-serif }
  .head { height: 60px; flex: none }
  .scroll { flex: 1; overflow-y: auto }
  .card { border: 1px solid #111; margin: 0 16px; padding: 12px }
  input { display: block; width: 100%; height: 40px; box-sizing: border-box }
  .row { display: flex; gap: 8px; margin: 12px 16px }
  .row div { flex: 1; height: 52px }
  .foot { position: fixed; left: 0; right: 0; bottom: 0; height: 56px; background: #111; color: #fff }
</style>
<div id="root"><div class="head">뒤로</div><div class="scroll"><div>
  <div style="height:${preview}px;background:#eee"></div>
  <div class="card"><div>제목</div><input><div>활동</div><input></div>
  <div class="row">${buttons.map((b) => `<div role="button" tabindex="0">${b}</div>`).join('')}</div>
  <div style="height:${tail}px"></div>
</div></div>${footer}</div>`

const pages = {
  '/no-room': screen(), // 내용이 화면보다 짧아 스크롤이 없다: 아래 입력칸과 저장 버튼이 키보드 밑에 남는다
  '/room': screen({ tail: 400 }), // 아래 여백이 있어 스크롤로 올릴 수 있다
  '/footer': screen({ preview: 40, buttons: [], footer: '<div class="foot" role="button" tabindex="0">완료</div>' }), // 입력칸은 위, 완료 버튼은 화면 아래 고정
  '/fixed-root': screen({ fixedRoot: true }), // 화면 높이가 고정이라 화면을 줄여도 그대로다
  '/cancel-only': screen({ preview: 40, buttons: ['취소'] }), // 실행 버튼이 없고 입력칸은 위에 있다
  // 화면 크기가 바뀌면 화면 전체를 다른 구조로 다시 그린다: 줄인 화면에서 같은 요소를 찾을 수 없다
  '/rerender': screen() + '<script>addEventListener("resize", () => { const r = document.getElementById("root"); const w = document.createElement("section"); w.innerHTML = r.outerHTML; r.replaceWith(w) })</script>'
}

let browser; let server; let origin; let tmp
before(async () => {
  browser = await launch()
  server = createServer((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(pages[req.url] || '') })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-keyboard-'))
})
after(async () => { await browser.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }) })

async function probe (url, width = 440, height = 956) {
  const ctx = await newContext(browser, { origin, width, height })
  const page = await ctx.newPage()
  await page.goto(origin + url)
  const run = { file: (p) => path.join(tmp, p) }
  const out = await probeKeyboard(page, { width, height, safe: null, cfg: { keyboard: {} }, run, tag: url.slice(1) + `_${width}x${height}`, shots: true })
  await ctx.close()
  return out
}

test('키보드 높이: 시뮬레이터에서 잰 크기와 표의 크기, 표에 없는 크기는 같은 화면 비율의 가장 가까운 폭', () => {
  assert.equal(keyboardHeight(440, 956), 345)
  assert.equal(keyboardHeight(320, 568), 253)
  assert.equal(keyboardHeight(360, 800), 336)
  assert.equal(keyboardHeight(400, 700), 271)
  assert.equal(keyboardHeight(375, 812, { '375x812': 300 }), 300)
})

test('K2: 스크롤 여유가 없으면 아래 입력칸과 저장 버튼이 가린다고 잡고, 화면을 줄이면 피할 수 있다고 진단한다', async () => {
  const { issues, result } = await probe('/no-room')
  assert.equal(result.keyboard_px, 345)
  assert.ok(issues.length >= 1, JSON.stringify(result.fields))
  const activity = issues.find((i) => i.el.keyboard.field === '활동')
  assert.ok(activity, JSON.stringify(issues.map((i) => i.el.keyboard)))
  assert.equal(activity.rule, 'K2')
  assert.ok(activity.el.keyboard.field_hidden_px > 4)
  assert.ok(activity.el.keyboard.action_hidden_px > 4)
  assert.equal(activity.el.keyboard.action, '수정 저장')
  assert.equal(activity.diag.code, 'keyboard_no_avoid')
  assert.match(activity.text, /수정 저장/)
  assert.ok(fs.existsSync(path.join(tmp, activity.shot)))
})

test('K2: 같은 문제는 작은 화면(320x568)에서도 잡는다', async () => {
  const { issues } = await probe('/no-room', 320, 568)
  assert.ok(issues.some((i) => i.el.keyboard.field === '활동'))
})

test('K2 정상: 아래 여백이 있어 스크롤로 입력칸과 저장 버튼을 키보드 위로 올릴 수 있으면 잡지 않는다', async () => {
  const { issues, result } = await probe('/room')
  assert.deepEqual(issues, [], JSON.stringify(result.fields))
})

test('K2: 화면 아래 고정 버튼은 스크롤로 움직이지 않아 잡고, 입력칸은 위에 있어 버튼만 가린다', async () => {
  const { issues } = await probe('/footer')
  assert.equal(issues.length, 1)
  assert.equal(issues[0].el.role, 'action')
  assert.equal(issues[0].el.keyboard.action, '완료')
  assert.equal(issues[0].el.keyboard.field_hidden_px, 0)
  assert.equal(issues[0].diag.code, 'keyboard_no_avoid')
})

test('K2: 화면 높이가 고정된 배치는 화면을 키보드만큼 줄여도 가린다고 진단한다', async () => {
  const { issues } = await probe('/fixed-root')
  assert.ok(issues.length >= 1)
  assert.ok(issues.every((i) => i.diag.code === 'keyboard_avoid_fails'), JSON.stringify(issues.map((i) => i.diag)))
})

test('K2 정상: 취소 같은 버튼은 실행 버튼으로 보지 않고, 위쪽 입력칸은 잡지 않는다', async () => {
  const { issues, result } = await probe('/cancel-only')
  assert.deepEqual(issues, [])
  assert.ok(result.fields.every((f) => f.action === null))
})

test('K2: 줄인 화면에서 요소를 다시 찾지 못하면 피할 수 있다고 단정하지 않는다', async () => {
  const { issues } = await probe('/rerender')
  assert.ok(issues.length >= 1)
  assert.ok(issues.every((i) => i.diag.code === 'keyboard_avoid_unknown'), JSON.stringify(issues.map((i) => i.diag)))
})

test('수정 검증 설정: 검사 기록에서 K2가 켜졌으면 다시 켜고, 아니면 설정을 그대로 둔다', () => {
  const cfg = { keyboard: { heights: { '375x812': 300 } }, other: 1 }
  assert.deepEqual(keyboardCfg(cfg, { keyboard: { mode: 'auto', active: true } }).keyboard, { heights: { '375x812': 300 }, mode: 'auto', active: true })
  assert.equal(keyboardCfg(cfg, { keyboard: { mode: 'auto', active: false } }), cfg)
  assert.equal(keyboardCfg(cfg, {}), cfg)
})

test('네이티브 앱 판정: package.json의 react-native나 expo로만 켠다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-native-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'app', 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'app', 'package.json'), JSON.stringify({ dependencies: { expo: '~54.0.0' } }))
  assert.equal(detectNativeApp(path.join(dir, 'app')), true)
  assert.equal(detectNativeApp(path.join(dir, 'app', 'src')), true)
  fs.writeFileSync(path.join(dir, 'app', 'package.json'), JSON.stringify({ dependencies: { react: '19.0.0', vite: '7.0.0' } }))
  assert.equal(detectNativeApp(path.join(dir, 'app')), false)
  assert.equal(detectNativeApp(null), false)
})

test('네이티브 앱 판정: 저장소 뿌리를 소스로 주면 저장소 설정의 앱 폴더에서 찾는다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-mono-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'frontend', 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'frontend', 'package.json'), JSON.stringify({ dependencies: { expo: '~57.0.2', 'react-native': '0.86.0' } }))
  assert.equal(detectNativeApp(dir), false)
  assert.equal(nativeAppSources(dir, null).some(detectNativeApp), false)
  assert.equal(nativeAppSources(dir, { app_dir: 'frontend', src_dir: 'frontend/src' }).some(detectNativeApp), true)
  assert.deepEqual(nativeAppSources(null, { app_dir: 'frontend' }), [])
})

test('키보드 처리 코드: 원인 파일과 그 파일이 불러오는 파일에서 찾고, 처리 있음·줄여도 가림에 따라 결함을 빼거나 남긴다', (t) => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-kbsrc-'))
  t.after(() => fs.rmSync(src, { recursive: true, force: true }))
  fs.mkdirSync(path.join(src, 'components'))
  fs.writeFileSync(path.join(src, 'Edit.jsx'), "import Screen from './components/Screen'\nexport default () => <Screen><TextInput /></Screen>\n")
  fs.writeFileSync(path.join(src, 'components', 'Screen.jsx'), "import { ScrollView } from 'react-native'\nexport default ({ children }) => <ScrollView>{children}</ScrollView>\n")
  fs.writeFileSync(path.join(src, 'Join.jsx'), "import { KeyboardAvoidingView } from 'react-native'\nexport default () => <KeyboardAvoidingView behavior=\"padding\"><TextInput /></KeyboardAvoidingView>\n")
  fs.writeFileSync(path.join(src, 'Wrapped.jsx'), "import Shell from './Shell'\nexport default () => <Shell />\n")
  fs.writeFileSync(path.join(src, 'Shell.jsx'), "export default () => <ScrollView automaticallyAdjustKeyboardInsets />\n")
  assert.equal(keyboardHandling(['Edit.jsx'], src), null)
  assert.deepEqual(keyboardHandling(['Join.jsx'], src), { file: 'Join.jsx', name: 'KeyboardAvoidingView' })
  assert.deepEqual(keyboardHandling(['Wrapped.jsx'], src), { file: 'Shell.jsx', name: 'automaticallyAdjustKeyboardInsets' })

  const k2 = (id, file, code) => ({ id, rule: 'K2', screen: 's', labels: [id], causes: { candidates: [{ file, line: 1 }] }, diag: [{ code }] })
  const { kept, handled } = filterKeyboardHandled([
    k2('edit', 'Edit.jsx', 'keyboard_no_avoid'),
    k2('join', 'Join.jsx', 'keyboard_no_avoid'),
    k2('join-fixed', 'Join.jsx', 'keyboard_avoid_fails'),
    k2('join-unknown', 'Join.jsx', 'keyboard_avoid_unknown'),
    { id: 'r1', rule: 'R1', labels: [] }
  ], src)
  assert.deepEqual(kept.map((d) => d.id), ['edit', 'join-fixed', 'join-unknown', 'r1'])
  assert.deepEqual(handled.map((h) => h.id), ['join'])
  assert.ok(kept[0].diag.some((g) => g.code === 'keyboard_no_handling_code'))
  assert.equal(kept[1].keyboard_handling.name, 'KeyboardAvoidingView')
})
