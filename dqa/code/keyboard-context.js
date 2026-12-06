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

function keyboardSource (defect, { srcRoot, srcDir }) {
  for (const { file } of (defect.causes?.candidates || []).slice(0, 2)) {
    if (!/\.[jt]sx$/.test(file) || !safe(srcRoot, srcDir, file)) continue
    let text, tree
    try {
      const abs = path.join(srcRoot, file)
      if (fs.statSync(abs).size > 350000) continue
      text = fs.readFileSync(abs, 'utf8')
      tree = ast(text)
    } catch { continue }
    const inputs = []
    const definitions = new Map()
    let rnImport = null
    visit(tree, (node, parents) => {
      if (node.type === 'JSXElement' && nameOf(node) === 'TextInput') inputs.push({ el: node, chain: parents.filter((p) => p.type === 'JSXElement') })
      if (node.type === 'ImportDeclaration' && node.source.value === 'react-native' && node.importKind !== 'type') rnImport = node
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.name === 'StyleSheet' &&
          node.callee.property.name === 'create' && node.arguments[0]?.type === 'ObjectExpression') {
        for (const prop of node.arguments[0].properties.filter((p) => p.type === 'ObjectProperty' && !p.computed)) {
          const key = prop.key.name || prop.key.value
          definitions.set(key, definitions.has(key) ? null : styleObject(prop.value))
        }
      }
    })
    const labelled = inputs.filter((i) => ['accessibilityLabel', 'aria-label', 'placeholder'].some((n) => defect.labels.includes(strAttr(i.el, n))))
    const chosen = labelled.length ? labelled : inputs
    if (!chosen.length || !rnImport) continue
    // 입력칸을 모두 품는 가장 가까운 JSX 조상부터 바깥으로
    const first = chosen[0]
    const common = first.chain.filter((anc) => chosen.every((i) => i.el.start >= anc.start && i.el.end <= anc.end))
    if (!common.length) continue
    return { file, text, inputs: chosen, ancestors: common, definitions, rnImport }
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

function keyboardStructuralEdits (defect, ctx) {
  if (defect.rule !== 'K2') return []
  const source = keyboardSource(defect, ctx)
  if (!source) return []
  const { file, text, ancestors, definitions, rnImport } = source
  const avoidFails = (defect.diag || []).some((g) => g.code === 'keyboard_avoid_fails')
  let edits; let why
  const scroller = ancestors.find((a) => SCROLLERS.has(nameOf(a)))
  if (scroller) {
    if (attr(scroller, 'automaticallyAdjustKeyboardInsets')) return []
    const add = ' automaticallyAdjustKeyboardInsets' + (attr(scroller, 'keyboardShouldPersistTaps') ? '' : ' keyboardShouldPersistTaps="handled"')
    edits = [rangeEdit(file, text, scroller.openingElement.name.end, scroller.openingElement.name.end, add, '입력칸을 품은 스크롤 상자가 키보드 높이만큼 아래 여백을 두게 한다')]
    why = `입력칸을 품은 ${nameOf(scroller)}에 automaticallyAdjustKeyboardInsets를 켜 키보드가 뜨면 입력칸과 버튼을 스크롤로 올릴 수 있게 합니다.`
  } else {
    const flexOne = ancestors.filter((a) => { const s = readStyle(a, definitions); return s && s.flex >= 1 })
    if (!flexOne.length) return []
    if (avoidFails) {
      const target = flexOne.find((a) => absoluteBottom(a, definitions) > 0)
      if (!target) return []
      const minHeight = Math.ceil(absoluteBottom(target, definitions) + 24)
      const imports = importEdits(file, text, rnImport, ['ScrollView'])
      if (!imports) return []
      edits = [...imports,
        rangeEdit(file, text, target.start, target.start, `<ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, minHeight: ${minHeight} }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">`, '절대 위치 화면을 스크롤 상자로 감싼다'),
        rangeEdit(file, text, target.end, target.end, '</ScrollView>', '스크롤 상자를 닫는다')]
      why = `절대 위치로 고정한 화면이라 키보드를 피해 줄여도 입력칸이 올라오지 않습니다. 입력칸을 품은 틀을 ScrollView로 감싸 내용 높이 ${minHeight}을 유지하고, automaticallyAdjustKeyboardInsets로 키보드 높이만큼 스크롤할 수 있게 합니다.`
    } else {
      const target = flexOne[flexOne.length - 1]
      const imports = importEdits(file, text, rnImport, ['KeyboardAvoidingView', 'Platform'])
      if (!imports) return []
      edits = [...imports,
        rangeEdit(file, text, target.start, target.start, "<KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>", '화면을 키보드 피하기 틀로 감싼다'),
        rangeEdit(file, text, target.end, target.end, '</KeyboardAvoidingView>', '키보드 피하기 틀을 닫는다')]
      why = '키보드가 뜨면 화면을 줄여 입력칸과 버튼이 키보드 위에 오도록 가장 바깥 flex 틀을 KeyboardAvoidingView(iOS는 padding)로 감쌉니다.'
    }
  }
  return [{ source: 'rule', file, line: edits[edits.length - 1].line, edits, why }]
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

module.exports = { keyboardStructuralEdits, keyboardSourceWindows }
