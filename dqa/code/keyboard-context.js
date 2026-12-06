// K2 키보드 가림의 규칙 수정안. 측정한 입력칸의 JSX를 찾아 화면이 키보드를 피하게 하는 가장 작은 구조 수정을 만든다.
//   1. 입력칸이 이미 스크롤 상자(ScrollView, FlatList, SectionList) 안에 있으면 automaticallyAdjustKeyboardInsets를 켠다.
//   2. 스크롤 상자가 없고 화면을 줄이면 피할 수 있는 배치(keyboard_no_avoid)면, flex: 1인 가장 바깥 틀을
//      KeyboardAvoidingView(behavior는 iOS만 padding)로 감싼다.
//   3. 화면을 줄여도 가리는 배치(keyboard_avoid_fails, 절대 위치로 고정한 화면)면, 입력칸을 품은 flex: 1 틀을
//      ScrollView로 감싸 내용 높이(절대 위치 요소의 맨 아래)를 최소 높이로 주고 automaticallyAdjustKeyboardInsets를 켠다.
// 어느 경우든 react-native import에 필요한 이름을 더한다. 확신할 수 없는 구조(입력칸을 못 찾음, 틀의 스타일을 못 읽음)는 만들지 않는다.
const fs = require('node:fs')
const path = require('node:path')
const { ast, visit, rangeEdit } = require('../fix/source-edit')
const { safe } = require('./source-context')

const SCROLLERS = new Set(['ScrollView', 'FlatList', 'SectionList', 'KeyboardAwareScrollView'])
const nameOf = (el) => el?.openingElement?.name?.type === 'JSXIdentifier' ? el.openingElement.name.name : null
const attr = (el, name) => el.openingElement.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === name)
const strAttr = (el, name) => { const a = attr(el, name); return a?.value?.type === 'StringLiteral' ? a.value.value : null }

function styleObject (value) {
  while (['TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion'].includes(value?.type)) value = value.expression
  return value?.type === 'ObjectExpression' ? value : null
}

// style 속성을 정적으로 읽는다: styles.이름, 인라인 객체, 그 둘의 배열. 읽을 수 없는 식이 섞이면 null
function readStyle (el, definitions, lenient = false) {
  const a = attr(el, 'style')
  if (!a) return {}
  const expr = a.value?.type === 'JSXExpressionContainer' ? a.value.expression : null
  const parts = expr?.type === 'ArrayExpression' ? expr.elements : [expr]
  const out = {}
  for (const p of parts) {
    if (!p) { if (lenient) continue; return null }
    const obj = p.type === 'MemberExpression' && !p.computed && p.object.name === 'styles' ? definitions.get(p.property.name) : styleObject(p)
    if (!obj) { if (lenient) continue; return null }
    for (const prop of obj.properties) {
      if (prop.type !== 'ObjectProperty' || prop.computed) { if (lenient) continue; return null }
      const key = prop.key.name || prop.key.value
      const v = prop.value
      out[key] = v.type === 'NumericLiteral' ? v.value : v.type === 'StringLiteral' ? v.value : v.type === 'UnaryExpression' && v.operator === '-' && v.argument.type === 'NumericLiteral' ? -v.argument.value : undefined
    }
  }
  return out
}

const EXTS = ['', '.js', '.jsx', '.ts', '.tsx', '/index.js', '/index.jsx', '/index.ts', '/index.tsx']
function parseFile (srcRoot, file) {
  try {
    const abs = path.join(srcRoot, file)
    if (fs.statSync(abs).size > 350000) return null
    const text = fs.readFileSync(abs, 'utf8')
    return { text, tree: ast(text) }
  } catch { return null }
}

// 이 파일이 상대 경로로 불러오는 컴포넌트: 지역 이름 → 프로젝트 안 파일(srcRoot 기준 상대 경로)
function localImports (tree, file, srcRoot) {
  const out = new Map()
  visit(tree, (node) => {
    if (node.type !== 'ImportDeclaration' || !/^\.{1,2}\//.test(node.source.value)) return
    let target = null
    for (const e of EXTS) {
      const cand = path.resolve(srcRoot, path.dirname(file), node.source.value + e)
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) { target = path.relative(srcRoot, cand); break }
    }
    if (!target || !/\.[jt]sx?$/.test(target)) return
    for (const sp of node.specifiers) out.set(sp.local.name, target)
  })
  return out
}

// 컴포넌트 파일이 TextInput을 그리는지, children을 감싸는 스크롤 상자가 있는지
function componentInfo (srcRoot, file, cache) {
  if (cache.has(file)) return cache.get(file)
  const parsed = parseFile(srcRoot, file)
  let info = { input: false, scroller: null }
  if (parsed) {
    visit(parsed.tree, (node) => {
      if (node.type !== 'JSXElement') return
      if (nameOf(node) === 'TextInput') info.input = true
      if (!info.scroller && SCROLLERS.has(nameOf(node))) {
        let wraps = false
        visit(node, (n) => { if (n.type === 'JSXExpressionContainer' && n.expression?.type === 'Identifier' && n.expression.name === 'children') wraps = true })
        if (wraps) info.scroller = { file, text: parsed.text, el: node }
      }
    })
  }
  cache.set(file, info)
  return info
}

function keyboardSource (defect, { srcRoot, srcDir }, only = null) {
  const files = only ? [only] : (defect.causes?.candidates || []).slice(0, 2).map((c) => c.file)
  const cache = new Map()
  for (const file of files) {
    if (!/\.[jt]sx$/.test(file) || !safe(srcRoot, srcDir, file)) continue
    const parsed = parseFile(srcRoot, file)
    if (!parsed) continue
    const { text, tree } = parsed
    const imports = localImports(tree, file, srcRoot)
    const inputs = []
    const definitions = new Map()
    let rnImport = null
    visit(tree, (node, parents) => {
      // 입력칸: TextInput, 또는 TextInput을 그리는 프로젝트 컴포넌트(Field 같은 감싼 입력칸)
      if (node.type === 'JSXElement') {
        const name = nameOf(node)
        if (name === 'TextInput' || (name && imports.has(name) && componentInfo(srcRoot, imports.get(name), cache).input)) {
          inputs.push({ el: node, chain: parents.filter((p) => p.type === 'JSXElement') })
        }
      }
      if (node.type === 'ImportDeclaration' && node.source.value === 'react-native' && node.importKind !== 'type') rnImport = node
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.name === 'StyleSheet' &&
          node.callee.property.name === 'create' && node.arguments[0]?.type === 'ObjectExpression') {
        for (const prop of node.arguments[0].properties.filter((p) => p.type === 'ObjectProperty' && !p.computed)) {
          const key = prop.key.name || prop.key.value
          definitions.set(key, definitions.has(key) ? null : styleObject(prop.value))
        }
      }
    })
    const labelled = inputs.filter((i) => ['accessibilityLabel', 'aria-label', 'placeholder', 'label'].some((n) => defect.labels.includes(strAttr(i.el, n))))
    const chosen = labelled.length ? labelled : inputs
    if (!chosen.length || !rnImport) continue
    // 입력칸을 모두 품는 가장 가까운 JSX 조상부터 바깥으로
    const first = chosen[0]
    const common = first.chain.filter((anc) => chosen.every((i) => i.el.start >= anc.start && i.el.end <= anc.end))
    if (!common.length) continue
    // 화면 틀 컴포넌트(Screen 같은)가 children을 ScrollView로 감싸면 그 스크롤 상자도 입력칸의 스크롤 상자다
    let wrapperScroller = null
    for (const anc of common) {
      const name = nameOf(anc)
      if (name && imports.has(name)) { const info = componentInfo(srcRoot, imports.get(name), cache); if (info.scroller) { wrapperScroller = info.scroller; break } }
    }
    return { file, text, inputs: chosen, ancestors: common, definitions, rnImport, wrapperScroller }
  }
  return null
}

// 절대 위치 자손의 맨 아래(top + height, 높이가 없으면 한 줄 글자 높이 24로 본다). 조건부 스타일은 읽을 수 있는 부분만 본다
function absoluteBottom (el, definitions) {
  let max = 0
  visit(el, (node) => {
    if (node.type !== 'JSXElement') return
    const s = readStyle(node, definitions, true)
    if (s && s.position === 'absolute' && typeof s.top === 'number') max = Math.max(max, s.top + (typeof s.height === 'number' ? s.height : 24))
  })
  return max
}

function importEdits (file, text, rnImport, names) {
  const have = new Set(rnImport.specifiers.filter((s) => s.type === 'ImportSpecifier').map((s) => s.local.name))
  const missing = names.filter((n) => !have.has(n))
  if (!missing.length) return []
  const specs = rnImport.specifiers.filter((s) => s.type === 'ImportSpecifier')
  if (!specs.length) return null
  const last = specs[specs.length - 1]
  return [rangeEdit(file, text, last.end, last.end, missing.map((n) => ', ' + n).join(''), 'react-native에서 키보드 처리에 쓰는 이름을 불러온다')]
}

const MODES = ['scroll_insets', 'avoiding_view', 'scroll_wrap']

// 모드별 구조 수정. mode를 주지 않으면 측정 진단으로 고른다(규칙 수정안), 주면 그 방법으로 만든다(모델의 rn_keyboard 행동).
// 만들 수 없으면 이유를 돌려준다(모델에게 다음 판단 근거로 준다)
function keyboardEdit (defect, ctx, { mode = null, file = null } = {}) {
  if (defect.rule !== 'K2') return { reason: 'K2 결함이 아니다' }
  if (mode && !MODES.includes(mode)) return { reason: `value는 ${MODES.join(', ')} 중 하나다` }
  const source = keyboardSource(defect, ctx, file)
  if (!source) return { reason: file ? `${file}에서 측정한 입력칸(TextInput)과 react-native import를 찾지 못했다` : '원인 파일에서 측정한 입력칸(TextInput)을 찾지 못했다' }
  const { text, ancestors, definitions, rnImport } = source
  const f = source.file
  const avoidFails = (defect.diag || []).some((g) => g.code === 'keyboard_avoid_fails')
  const local = ancestors.find((a) => SCROLLERS.has(nameOf(a)))
  const wrap = source.wrapperScroller
  const scroller = local || (wrap && wrap.el)
  const sFile = local ? f : wrap && wrap.file
  const sText = local ? text : wrap && wrap.text
  const flexOne = ancestors.filter((a) => { const st = readStyle(a, definitions); return st && st.flex >= 1 })
  const pick = mode || (scroller ? 'scroll_insets' : avoidFails ? 'scroll_wrap' : 'avoiding_view')
  let edits; let why
  if (pick === 'scroll_insets') {
    if (!scroller) return { reason: '입력칸을 품은 ScrollView, FlatList, SectionList가 없다. avoiding_view나 scroll_wrap을 쓴다' }
    if (attr(scroller, 'automaticallyAdjustKeyboardInsets')) return { reason: '스크롤 상자에 이미 automaticallyAdjustKeyboardInsets가 있다' }
    const add = ' automaticallyAdjustKeyboardInsets' + (attr(scroller, 'keyboardShouldPersistTaps') ? '' : ' keyboardShouldPersistTaps="handled"')
    edits = [rangeEdit(sFile, sText, scroller.openingElement.name.end, scroller.openingElement.name.end, add, '입력칸을 품은 스크롤 상자가 키보드 높이만큼 아래 여백을 두게 한다')]
    why = local
      ? `입력칸을 품은 ${nameOf(scroller)}에 automaticallyAdjustKeyboardInsets를 켜 키보드가 뜨면 입력칸과 버튼을 스크롤로 올릴 수 있게 합니다.`
      : `화면 틀 ${sFile}가 내용을 ${nameOf(scroller)}로 감쌉니다. 그 스크롤 상자에 automaticallyAdjustKeyboardInsets를 켜 이 틀을 쓰는 화면 모두에서 키보드가 뜨면 입력칸과 버튼을 스크롤로 올릴 수 있게 합니다.`
  } else if (pick === 'scroll_wrap') {
    if (scroller) return { reason: `입력칸이 이미 ${nameOf(scroller)} 안에 있다. scroll_insets를 쓴다` }
    const target = flexOne.find((a) => absoluteBottom(a, definitions) > 0) || flexOne[0]
    if (!target) return { reason: '입력칸을 품은 flex: 1 틀을 찾지 못했다' }
    const bottom = absoluteBottom(target, definitions)
    const imports = importEdits(f, text, rnImport, ['ScrollView'])
    if (!imports) return { reason: 'react-native import에 이름을 더할 수 없다' }
    const content = bottom > 0 ? `{ flexGrow: 1, minHeight: ${Math.ceil(bottom + 24)} }` : '{ flexGrow: 1 }'
    edits = [...imports,
      rangeEdit(f, text, target.start, target.start, `<ScrollView style={{ flex: 1 }} contentContainerStyle={${content}} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">`, '입력칸을 품은 틀을 스크롤 상자로 감싼다'),
      rangeEdit(f, text, target.end, target.end, '</ScrollView>', '스크롤 상자를 닫는다')]
    why = bottom > 0
      ? `절대 위치로 고정한 화면이라 키보드를 피해 줄여도 입력칸이 올라오지 않습니다. 입력칸을 품은 틀을 ScrollView로 감싸 내용 높이 ${Math.ceil(bottom + 24)}을 유지하고, automaticallyAdjustKeyboardInsets로 키보드 높이만큼 스크롤할 수 있게 합니다.`
      : '입력칸을 품은 틀을 ScrollView로 감싸고 automaticallyAdjustKeyboardInsets로 키보드 높이만큼 스크롤할 수 있게 합니다.'
  } else {
    const target = flexOne[flexOne.length - 1]
    if (!target) return { reason: '입력칸을 품은 flex: 1 틀을 찾지 못했다' }
    const imports = importEdits(f, text, rnImport, ['KeyboardAvoidingView', 'Platform'])
    if (!imports) return { reason: 'react-native import에 이름을 더할 수 없다' }
    edits = [...imports,
      rangeEdit(f, text, target.start, target.start, "<KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>", '화면을 키보드 피하기 틀로 감싼다'),
      rangeEdit(f, text, target.end, target.end, '</KeyboardAvoidingView>', '키보드 피하기 틀을 닫는다')]
    why = '키보드가 뜨면 화면을 줄여 입력칸과 버튼이 키보드 위에 오도록 가장 바깥 flex 틀을 KeyboardAvoidingView(iOS는 padding)로 감쌉니다.'
  }
  if (!edits.length) return { reason: '바꿀 것이 없다' }
  const pf = edits[edits.length - 1].file
  return { proposal: { source: 'rule', file: pf, line: edits[edits.length - 1].line, edits, why, mode: pick } }
}

function keyboardStructuralEdits (defect, ctx) {
  if (defect.rule !== 'K2') return []
  const { proposal } = keyboardEdit(defect, ctx)
  return proposal ? [proposal] : []
}

// 모델에게 줄 소스 창: 입력칸을 품은 틀의 여는 줄, 입력칸 줄, react-native import 줄
function keyboardSourceWindows (defect, ctx) {
  if (defect.rule !== 'K2') return []
  const source = keyboardSource(defect, ctx)
  if (!source) return []
  const { file, text, inputs, ancestors, rnImport } = source
  const count = text.split('\n').length
  const lines = [rnImport.loc.start.line, ancestors[ancestors.length - 1].loc.start.line, ...inputs.map((i) => i.el.loc.start.line)]
  const windows = []
  for (const line of [...new Set(lines)].sort((a, b) => a - b)) {
    const start = Math.max(1, line - 3); const end = Math.min(count, line + 7)
    const last = windows.at(-1)
    if (last && start <= last.end && end - last.start < 40) last.end = Math.max(last.end, end)
    else windows.push({ file, start, end })
  }
  return windows
}

module.exports = { keyboardStructuralEdits, keyboardEdit, keyboardSourceWindows, KEYBOARD_MODES: MODES }
