// K2 키보드 가림(흉내): React Native·Expo 앱을 웹으로 그린 화면에서 입력칸마다 "누르면 화면 아래에 키보드가 올라온다"고 보고
// 그 입력칸과 같은 묶음의 실행 버튼(저장·완료·보내기 등)을 키보드 위로 올려 쓸 수 있는지 잰다.
// 크롬에는 화면 키보드가 없어서 키보드 높이는 기기 크기별 표로 정한다. 네이티브 앱은 키보드가 떠도 화면이 저절로 줄거나
// 밀려 올라가지 않으므로(KeyboardAvoidingView 같은 처리가 있어야 한다) 지금 배치 그대로 스크롤 여유만으로 올릴 수 있는지 본다.
// 처리 코드가 있는 화면은 화면 높이를 키보드만큼 줄여(처리를 흉내) 한 번 더 재고, 그래도 가리면 결함으로 남긴다(run.js).
// 일반 웹 페이지는 브라우저가 입력칸을 끌어올리므로 이 검사를 하지 않는다. 웹 페이지는 아이폰 사파리 검사(K1)를 쓴다.
const fs = require('node:fs')
const path = require('node:path')
const { settle } = require('../measure/browser')
const { dqaOutline } = require('../measure/inpage')

// 아이폰 세로 화면의 키보드 높이(pt, 한국어·영어 자판 + 추천 단어 막대 + 홈 막대 자리).
// 440x956은 iOS 26.5 시뮬레이터(iPhone 17 Pro Max)에서 잰 값(344.7)이고, 나머지는 같은 화면 비율 계열의 근사값이다.
const KEYBOARD_HEIGHTS = {
  '320x568': 253,
  '375x667': 260,
  '414x736': 271,
  '375x812': 336,
  '390x844': 336,
  '393x852': 336,
  '402x874': 336,
  '414x896': 346,
  '428x926': 346,
  '430x932': 346,
  '440x956': 345
}

function keyboardHeight (width, height, table = {}) {
  const key = `${width}x${height}`
  const t = { ...KEYBOARD_HEIGHTS, ...table }
  if (t[key]) return t[key]
  // 표에 없는 크기: 홈 막대가 있는 긴 화면(세로/가로 2 이상)과 홈 버튼 화면을 나눠 가장 가까운 폭의 값을 쓴다
  const tall = height / width >= 2
  const rows = Object.entries(t).map(([k, v]) => { const [w, h] = k.split('x').map(Number); return { w, h, v } })
    .filter((r) => (r.h / r.w >= 2) === tall)
  if (!rows.length) return Math.round(height * 0.38)
  rows.sort((a, b) => Math.abs(a.w - width) - Math.abs(b.w - width))
  return rows[0].v
}

// 네이티브 앱인지: 소스 폴더(또는 위 두 단계)의 package.json에 react-native나 expo가 있으면 네이티브 앱으로 본다
function detectNativeApp (srcRoot) {
  if (!srcRoot) return false
  let dir = path.resolve(srcRoot)
  for (let i = 0; i < 3; i++) {
    const file = path.join(dir, 'package.json')
    if (fs.existsSync(file)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
        const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies }
        if (deps['react-native'] || deps.expo) return true
      } catch (e) {}
    }
    const up = path.dirname(dir); if (up === dir) break; dir = up
  }
  return false
}

// 앱 종류를 볼 폴더: 소스 폴더, 그리고 저장소 설정의 앱 폴더(app_dir)와 소스 폴더(src_dir).
// 아래 폴더를 모두 뒤지지 않는 것은 웹 앞단과 모바일 앱이 함께 있는 저장소에서 웹 화면에 K2를 켜지 않기 위해서다
function nativeAppSources (src, repoCfg) {
  if (!src) return []
  const dirs = repoCfg ? [repoCfg.app_dir, repoCfg.src_dir].filter((d) => typeof d === 'string' && d && d !== '.') : []
  return [src, ...dirs.map((d) => path.join(src, d))]
}

// 키보드 처리 코드: 화면을 줄이거나 밀어 올리거나, 키보드를 따라 올라가는 처리.
// 이름만 있는 것(주석, 문자열, import만)은 처리로 보지 않는다. JSX로 쓰였거나 속성으로 켰거나 훅·이벤트를 부른 것만 센다.
// KeyboardAvoidingView는 behavior가 없으면 iOS에서 아무 일도 하지 않으므로 behavior가 있을 때만 센다
const KEYBOARD_HANDLING = /\b(KeyboardAvoidingView|KeyboardAwareScrollView|KeyboardAwareFlatList|KeyboardAwareSectionList|KeyboardStickyView|KeyboardToolbar|automaticallyAdjustKeyboardInsets|useAnimatedKeyboard|useKeyboardHandler|useReanimatedKeyboardAnimation|useKeyboardAnimation|keyboardWillShow|keyboardDidShow)\b/
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
function handlingIn (text) {
  const t = stripComments(text)
  const kav = t.match(/<KeyboardAvoidingView\b([^>]*)>/)
  if (kav && /\bbehavior\s*=/.test(kav[1])) return 'KeyboardAvoidingView'
  const tag = t.match(/<(KeyboardAwareScrollView|KeyboardAwareFlatList|KeyboardAwareSectionList|KeyboardStickyView|KeyboardToolbar)\b/)
  if (tag) return tag[1]
  if (/\bautomaticallyAdjustKeyboardInsets(?:\s*=\s*\{\s*true\s*\}|(?=[\s/>]))/.test(t)) return 'automaticallyAdjustKeyboardInsets'
  const hook = t.match(/\b(useAnimatedKeyboard|useKeyboardHandler|useReanimatedKeyboardAnimation|useKeyboardAnimation)\s*\(/)
  if (hook) return hook[1]
  const ev = t.match(/addListener\(\s*['"](keyboardWillShow|keyboardDidShow)['"]/)
  if (ev) return ev[1]
  return null
}

// 원인 파일과 그 파일이 불러오는 프로젝트 안 파일(한 단계)에 키보드 처리가 있는지. 있으면 찾은 파일과 이름을 돌려준다
function keyboardHandling (files, srcRoot) {
  const seen = new Set()
  const exts = ['', '.js', '.jsx', '.ts', '.tsx', '/index.js', '/index.jsx', '/index.ts', '/index.tsx']
  const read = (f) => { try { return fs.readFileSync(f, 'utf8') } catch (e) { return null } }
  const queue = []
  for (const f of files) { const abs = path.isAbsolute(f) ? f : path.join(srcRoot || '', f); queue.push({ file: abs, depth: 0 }) }
  while (queue.length) {
    const { file, depth } = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    const text = read(file); if (text === null) continue
    const name = handlingIn(text)
    if (name) return { file: srcRoot ? path.relative(srcRoot, file) : file, name }
    if (depth >= 1) continue
    for (const im of text.matchAll(/(?:from\s+|require\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      for (const e of exts) { const cand = path.resolve(path.dirname(file), im[1] + e); if (fs.existsSync(cand) && fs.statSync(cand).isFile()) { queue.push({ file: cand, depth: depth + 1 }); break } }
    }
  }
  return null
}

// 페이지 안: 키보드 검사 대상 입력칸과, 입력칸마다 같은 묶음의 실행 버튼
function keyboardTargets () {
  const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ')
  const visible = (el) => {
    if (el.closest('[aria-hidden="true"],[inert]')) return false
    const r = el.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return false
    return el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true
  }
  // 입력칸 이름: aria-label·label·안내 글자, 없으면 바로 앞에 붙은 짧은 글자(React Native는 이름표를 따로 그린다)
  const nearLabel = (el) => {
    for (let n = el, d = 0; n && d < 3; n = n.parentElement, d++) {
      for (let p = n.previousElementSibling, k = 0; p && k < 2; p = p.previousElementSibling, k++) {
        const s = norm(p.innerText || p.textContent)
        if (s && s.length <= 24 && !p.querySelector('input,textarea')) return s
      }
    }
    return ''
  }
  const fieldLabel = (el) => norm(el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.getAttribute('placeholder') || nearLabel(el) || el.name).slice(0, 60)
  const buttonLabel = (el) => norm(el.getAttribute('aria-label') || el.innerText || el.textContent || el.value).slice(0, 60)
  const pathOf = (el) => {
    const parts = []
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (!node.parentElement) break
      parts.unshift(node.tagName.toLowerCase() + ':nth-child(' + ([...node.parentElement.children].indexOf(node) + 1) + ')')
    }
    return ['body', ...parts].join(' > ')
  }
  const describe = (el, label, role) => {
    const r = el.getBoundingClientRect(); const p = pathOf(el)
    return { path: p, fp: `${role}|${el.tagName.toLowerCase()}|${label || p}`, label, role, tag: el.tagName.toLowerCase(), cls: [...el.classList], pcls: [...(el.parentElement?.classList || [])],
      box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
  }
  const ACTION = /(저장|완료|확인|보내기|전송|등록|제출|다음|가입|로그인|시작|추가|만들기|변경|수정|검색|적용|참여|입장|save|done|submit|send|next|continue|confirm|sign ?(in|up)|log ?in|create|add|update|search|apply|join)/i
  const NOT = /(취소|닫기|뒤로|이전|건너뛰기|나중에|cancel|close|back|skip|later)/i
  const fields = [...document.querySelectorAll('input,textarea,[contenteditable="true"]')].filter((el) => visible(el) && !el.disabled && !el.readOnly &&
    (!el.matches('input') || /^(text|search|email|number|password|tel|url)$/.test(el.type || 'text'))).slice(0, 8)
  const buttons = [...document.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]')]
    .filter((b) => visible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true')
  return fields.map((f) => {
    let action = null
    for (let scope = f.parentElement, d = 0; scope && scope !== document.body && d < 8 && !action; scope = scope.parentElement, d++) {
      const hit = buttons.find((b) => scope.contains(b) && !b.contains(f) && (f.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        ACTION.test(buttonLabel(b)) && !NOT.test(buttonLabel(b)))
      if (hit) action = describe(hit, buttonLabel(hit), 'action')
    }
    return { field: describe(f, fieldLabel(f), 'field'), action }
  })
}

// 페이지 안: 요소를 스크롤로 움직여 [보이는 위쪽, 키보드 윗선] 안에 need 높이만큼 넣을 수 있는지.
// 고정(fixed·sticky) 조상을 만나면 그 바깥 스크롤은 요소를 움직이지 못한다. 안쪽 스크롤 상자는 자기 상자 밖을 잘라 낸다.
function keyboardReach ({ targets, kbTop, safeTop }) {
  const scrollable = (n) => { const cs = getComputedStyle(n); return /(auto|scroll|overlay)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1 }
  return targets.map((t) => {
    const el = t && document.querySelector(t.path)
    if (!el) return null
    const r = el.getBoundingClientRect()
    let up = 0; let down = 0; let clipTop = 0; let clipBottom = innerHeight; let pinned = false
    for (let n = el; n && n !== document.documentElement && n !== document.body; n = n.parentElement) {
      const pos = getComputedStyle(n).position
      if (pos === 'fixed' || pos === 'sticky') { pinned = true; break }
      if (n !== el && scrollable(n)) {
        up += n.scrollTop; down += n.scrollHeight - n.clientHeight - n.scrollTop
        const b = n.getBoundingClientRect(); clipTop = Math.max(clipTop, b.top); clipBottom = Math.min(clipBottom, b.bottom)
      }
    }
    const se = document.scrollingElement
    const docLocked = [document.documentElement, document.body].some((n) => n && /^(hidden|clip)$/.test(getComputedStyle(n).overflowY))
    if (!pinned && se && !docLocked) { up += se.scrollTop; down += Math.max(0, se.scrollHeight - se.clientHeight - se.scrollTop) }
    const vt = Math.max(safeTop || 0, clipTop); const vb = Math.min(kbTop, clipBottom)
    const need = Math.min(r.height, t.need)
    let hidden; let shift = 0
    if (vb - vt < need) hidden = need - Math.max(0, vb - vt)
    else {
      shift = Math.min(Math.max(r.top + need - vb, -up), down, r.top - vt)
      hidden = Math.max(0, r.top + need - shift - vb)
    }
    return { hidden_px: Math.round(hidden), need_px: Math.round(need), room: { up: Math.round(up), down: Math.round(down) }, shift_px: Math.round(shift), pinned,
      visible: { top: Math.round(vt), bottom: Math.round(vb) }, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }
  })
}

// 페이지 안: 요소의 스크롤 조상을 끝까지 내려 가장 유리한 위치로 둔다(증거 캡처용)
function keyboardScrollBest (p) {
  const el = document.querySelector(p); if (!el) return null
  for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
    const cs = getComputedStyle(n)
    if (cs.position === 'fixed' || cs.position === 'sticky') break
    if (/(auto|scroll|overlay)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) n.scrollTop = n.scrollHeight
  }
  if (document.scrollingElement) document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight
  const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
}

// 페이지 안: 키보드 자리 표시(증거 캡처용). 회색 상자와 높이 글자를 화면 아래에 그린다
function keyboardOverlay (o) {
  let d = document.getElementById('__dqa_keyboard')
  if (!o) { if (d) d.remove(); return true }
  if (!d) { d = document.createElement('div'); d.id = '__dqa_keyboard'; document.documentElement.appendChild(d) }
  d.style.cssText = `position:fixed;left:0;right:0;top:${o.top}px;height:${o.height}px;background:rgba(60,60,67,.82);z-index:2147483646;pointer-events:none;display:flex;align-items:center;justify-content:center;color:#fff;font:600 14px -apple-system,system-ui,sans-serif`
  d.textContent = o.text
  return true
}

async function probeKeyboard (page, { width, height, safe, cfg, run, tag, shots }) {
  const kc = cfg.keyboard || {}
  const kb = keyboardHeight(width, height, kc.heights)
  const kbTop = height - kb
  const safeTop = safe ? safe[0] : 0
  const result = { keyboard_px: kb, kb_top: kbTop, fields: [] }
  const items = await page.evaluate(keyboardTargets)
  if (!items.length) return { result, issues: [] }
  const targetsOf = (it) => [{ path: it.field.path, need: 48 }, it.action ? { path: it.action.path, need: 24 } : null]
  // 1. 처리 없음(네이티브 기본): 지금 배치 그대로 키보드만 올라온다
  for (const it of items) {
    await page.evaluate((p) => { const el = document.querySelector(p); if (el) el.focus({ preventScroll: true }) }, it.field.path).catch(() => {})
    await settle(page, { stableMs: 150, timeoutMs: 1200 })
    const [f, a] = await page.evaluate(keyboardReach, { targets: targetsOf(it), kbTop, safeTop })
    result.fields.push({ field: it.field.label, action: it.action && it.action.label, plain: { field: f, action: a } })
  }
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur()).catch(() => {})
  // 2. 처리 흉내: 화면 높이를 키보드만큼 줄여 다시 배치한다(KeyboardAvoidingView·키보드 여백과 같은 효과)
  if (result.fields.some((x) => (x.plain.field && x.plain.field.hidden_px > 4) || (x.plain.action && x.plain.action.hidden_px > 4))) {
    await page.setViewportSize({ width, height: kbTop })
    await settle(page, { stableMs: 200, timeoutMs: 1500 })
    for (let i = 0; i < items.length; i++) {
      const [f, a] = await page.evaluate(keyboardReach, { targets: targetsOf(items[i]), kbTop, safeTop })
      result.fields[i].avoid = { field: f, action: a }
    }
    await page.setViewportSize({ width, height })
    await settle(page, { stableMs: 200, timeoutMs: 1500 })
  }
  // 3. 결함: 입력칸이나 실행 버튼이 키보드에 가리고 스크롤로도 올라오지 않는다
  const issues = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i]; const row = result.fields[i]
    const fh = row.plain.field ? row.plain.field.hidden_px : 0
    const ah = row.plain.action ? row.plain.action.hidden_px : 0
    if (fh <= 4 && ah <= 4) continue
    const avoidF = row.avoid && row.avoid.field ? row.avoid.field.hidden_px : null
    const avoidA = row.avoid && row.avoid.action ? row.avoid.action.hidden_px : null
    const avoidHidden = Math.max(avoidF || 0, avoidA || 0)
    // 화면을 줄인 뒤 다시 그리면서 요소를 못 찾았으면 피할 수 있는지 모른다: 처리 코드가 있어도 빼지 않는다
    const avoidUnknown = (fh > 4 && avoidF === null) || (ah > 4 && avoidA === null)
    const main = fh > 4 ? it.field : it.action
    // 입력칸은 보이고 같은 버튼만 가리는 경우는 버튼 하나로 센다
    if (main === it.action && issues.some((x) => x.el.fp === main.fp)) continue
    const room = (fh > 4 ? row.plain.field : row.plain.action).room
    const parts = []
    if (fh > 4) parts.push(`입력칸 "${it.field.label || '이름 없음'}"이 ${fh}px`)
    if (ah > 4) parts.push(`"${it.action.label}" 버튼이 ${ah}px`)
    const text = `입력칸 "${it.field.label || '이름 없음'}"을 누르면 화면 아래 키보드(약 ${kb}px)에 ${parts.join(', ')} 가려지고, 스크롤해도 키보드 위로 올라오지 않는다`
    let shot = null
    if (shots) {
      const box = await page.evaluate(keyboardScrollBest, main.path).catch(() => null)
      const other = it.action && main !== it.action ? await page.evaluate((p) => { const e = document.querySelector(p); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, dashed: true } }, it.action.path).catch(() => null) : null
      await page.evaluate(keyboardOverlay, { top: kbTop, height: kb, text: `키보드 자리(흉내) ${kb}px` })
      await page.evaluate(dqaOutline, [box, other].filter(Boolean))
      shot = path.join('shots', `${tag}_keyboard_${i}.png`)
      fs.mkdirSync(path.dirname(run.file(shot)), { recursive: true })
      shot = await page.screenshot({ path: run.file(shot) }).then(() => shot, () => null)
      await page.evaluate(dqaOutline, [])
      await page.evaluate(keyboardOverlay, null)
      if (box) main.box = box
    }
    issues.push({
      rule: 'K2', metric: 'keyboard_hidden_px', value: Math.max(fh, ah), threshold: 4, text,
      diag: avoidUnknown
        ? { code: 'keyboard_avoid_unknown', text: `화면을 키보드만큼 줄인 뒤 다시 그려진 화면에서 이 요소를 찾지 못해 키보드 피하기 처리로 해결되는지 확인하지 못했다. 처리 코드가 있어도 결함으로 남긴다. 키보드 윗선 ${kbTop}px.` }
        : avoidHidden > 4
        ? { code: 'keyboard_avoid_fails', text: `화면을 키보드만큼 줄여도(키보드 피하기 처리를 흉내) ${avoidHidden}px 가려진다. 처리 코드를 넣어도 이 배치로는 키보드 위로 올라오지 않는다. 아래로 스크롤 여유 ${room.down}px, 키보드 윗선 ${kbTop}px.` }
        : { code: 'keyboard_no_avoid', text: `키보드가 떠도 배치가 그대로면 아래로 스크롤 여유가 ${room.down}px뿐이라 올릴 수 없다(키보드 윗선 ${kbTop}px). 화면을 키보드만큼 줄이면 가려지지 않으므로 키보드 피하기 처리로 해결된다.` },
      el: { ...main, keyboard: { keyboard_px: kb, kb_top: kbTop, field: it.field.label, action: it.action && it.action.label, field_hidden_px: fh, action_hidden_px: ah, avoid_hidden_px: avoidHidden } },
      // 같은 실행 버튼을 쓰는 입력칸들은 한 결함으로 묶이도록 버튼을 상대 요소로 둔다(묶기는 상대 요소 위치가 같으면 합친다)
      other: it.action ? { kind: 'keyboard_action', label: it.action.label, box: it.action.box } : null,
      shot, clean: shot, crop: null
    })
  }
  return { result, issues }
}

// K2 결함 중 원인 파일(과 그 파일이 불러오는 파일)에 키보드 처리 코드가 있고 화면을 키보드만큼 줄인 흉내에서 가리지 않는 것은
// 실제 기기에서 처리 코드가 피하게 해 준다고 보고 뺀다. 줄여도 가리면(keyboard_avoid_fails) 처리가 있어도 남긴다
function filterKeyboardHandled (defects, srcRoot) {
  const handled = []
  const kept = defects.filter((d) => {
    if (d.rule !== 'K2') return true
    const files = [...new Set(((d.causes && d.causes.candidates) || []).slice(0, 2).map((c) => c.file))]
    const h = files.length && srcRoot ? keyboardHandling(files, srcRoot) : null
    if (h) d.keyboard_handling = h
    if (h && !(d.diag || []).some((g) => g.code === 'keyboard_avoid_fails' || g.code === 'keyboard_avoid_unknown')) { handled.push({ id: d.id, screen: d.screen, labels: d.labels, handling: h }); return false }
    if (!h) d.diag = [...(d.diag || []), { code: 'keyboard_no_handling_code', text: files.length ? `원인 후보 ${files.join(', ')}와 그 파일이 불러오는 파일에 키보드 처리 코드(KeyboardAvoidingView, automaticallyAdjustKeyboardInsets 등)가 없다.` : '원인 파일을 찾지 못해 키보드 처리 코드가 있는지 확인하지 못했다.' }]
    return true
  })
  return { kept, handled }
}

// K2 원인 후보 순서: 입력칸(TextInput)을 그리는 화면 파일을 앞에 두고, 입력칸이 없는 테마·토큰·탭바 파일은 뒤로 보낸다.
// 라벨 글자 검색만으로는 탭바 설정처럼 같은 글자를 가진 파일이 2위에 올라 수정 모델을 헷갈리게 한다
function rankKeyboardCauses (defects, srcRoot) {
  if (!srcRoot) return defects
  const read = (f) => { try { return fs.readFileSync(path.join(srcRoot, f), 'utf8') } catch (e) { return '' } }
  for (const d of defects) {
    if (d.rule !== 'K2' || !d.causes || !Array.isArray(d.causes.candidates) || d.causes.candidates.length < 2) continue
    const score = (c) => { const t = read(c.file); return (/<TextInput\b|<input\b|<textarea\b/.test(t) ? 2 : 0) + (/(^|\/)(theme|tokens?|styles?|constants?)(\/|\.)/i.test(c.file) ? -1 : 0) }
    const ranked = d.causes.candidates.map((c, i) => ({ c, i, s: score(c) })).sort((a, b) => b.s - a.s || a.i - b.i)
    d.causes.candidates = ranked.filter((x) => x.s >= 0 || ranked.every((y) => y.s < 0)).map((x, i) => ({ ...x.c, rank: i + 1 }))
  }
  return defects
}

// 수정 검증에서 다시 잰 결함에도 검사 때와 같은 판정을 적용한다: 고친 사본의 원인 파일에 키보드 처리 코드가 생겼고
// 줄인 화면에서 가리지 않으면 해결로 본다. 처리 코드만 넣고 배치는 그대로라 줄여도 가리면 남는다
function keyboardRecheck (rows, recheck) {
  if (!recheck || !recheck.root || !recheck.causes) return rows
  const withCauses = rows.map((r) => r.rule === 'K2' && recheck.causes[r.id] ? { ...r, causes: { candidates: recheck.causes[r.id].map((file) => ({ file })) } } : r)
  const { kept } = filterKeyboardHandled(withCauses, recheck.root)
  const keep = new Set(kept.map((r) => r.id + '|' + r.rule))
  const out = rows.filter((r) => r.rule !== 'K2' || keep.has(r.id + '|' + r.rule))
  for (const k of Object.keys(rows)) if (!/^\d+$/.test(k)) out[k] = rows[k] // failed, measurements 같은 부가 정보 유지
  return out
}

// 수정 검증(fix)은 설정을 새로 읽으므로 검사 기록(manifest)의 K2 켜짐을 다시 넣는다
function keyboardCfg (cfg, manifest) {
  const k = manifest && manifest.keyboard
  if (!k || !k.active) return cfg
  return { ...cfg, keyboard: { ...(cfg.keyboard || {}), mode: k.mode, active: true } }
}

module.exports = { keyboardCfg, nativeAppSources, rankKeyboardCauses, keyboardRecheck, handlingIn, filterKeyboardHandled, probeKeyboard, keyboardHeight, detectNativeApp, keyboardHandling, keyboardTargets, keyboardReach, KEYBOARD_HEIGHTS, KEYBOARD_HANDLING }
