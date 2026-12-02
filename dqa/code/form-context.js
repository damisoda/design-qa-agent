// Link a measured form element to its existing JSX and named React Native styles.
const fs = require('node:fs')
const path = require('node:path')
const { ast, visit, lineEdit } = require('../fix/source-edit')
const { safe } = require('./source-context')

function styleObject (value) {
  while (['TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion'].includes(value?.type)) value = value.expression
  return value?.type === 'ObjectExpression' ? value : null
}

function formSource (defect, { srcRoot, srcDir }) {
  if (!['F2', 'F3'].includes(defect.rule)) return null
  for (const { file } of (defect.causes?.candidates || []).slice(0, 2)) {
    if (!/\.[jt]sx?$/.test(file) || !safe(srcRoot, srcDir, file)) continue
    let text, tree
    try {
      const abs = path.join(srcRoot, file)
      if (fs.statSync(abs).size > 350000) continue
      text = fs.readFileSync(abs, 'utf8')
      tree = ast(text)
    } catch { continue }
    const matches = []
    const definitions = new Map()
    visit(tree, (node, parents) => {
      if (node.type === 'JSXOpeningElement') {
        const attr = node.attributes.find(a => a.type === 'JSXAttribute' && a.value?.type === 'StringLiteral' &&
          (defect.rule === 'F3' ? ['role', 'accessibilityRole'].includes(a.name.name) && a.value.value === 'alert'
            : ['aria-label', 'accessibilityLabel', 'placeholder'].includes(a.name.name) && defect.labels.includes(a.value.value)))
        if (attr) matches.push({
          control: node,
          parent: parents.filter(a => a.type === 'JSXElement')[1]?.openingElement
        })
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
          node.callee.object.name === 'StyleSheet' && node.callee.property.name === 'create' &&
          node.arguments[0]?.type === 'ObjectExpression') {
        for (const prop of node.arguments[0].properties.filter(p => p.type === 'ObjectProperty' && !p.computed)) {
          const key = prop.key.name || prop.key.value
          const object = styleObject(prop.value)
          definitions.set(key, definitions.has(key) ? null : object)
        }
      }
    })
    if (matches.length === 1) return { file, text, ...matches[0], definitions }
  }
  return null
}

function jsxStyle (element) {
  return element?.attributes.find(a => a.type === 'JSXAttribute' && a.name.name === 'style')?.value?.expression
}

function namedStyle (expression) {
  return expression?.type === 'MemberExpression' && !expression.computed && expression.object.name === 'styles'
    ? expression.property.name : null
}

function readWindows (file, text, sourceLines) {
  const lines = [...new Set(sourceLines)].sort((a, b) => a - b)
  const count = text.split('\n').length
  const windows = []
  for (const line of lines) {
    const start = Math.max(1, line - 3)
    const end = Math.min(count, line + 7)
    const last = windows.at(-1)
    if (last && start <= last.end && end - last.start < 40) last.end = Math.max(last.end, end)
    else windows.push({ file, start, end })
  }
  return windows
}

function buttonPositionSource (defect, { srcRoot, srcDir }) {
  const position = defect.design?.values?.find(v => v.prop === 'viewport-top' &&
    Number.isFinite(v.design) && Number.isFinite(v.impl))
  if (!position) return null
  for (const { file, line } of (defect.causes?.candidates || []).slice(0, 2)) {
    if (!Number.isInteger(line) || !/\.[jt]sx?$/.test(file) || !safe(srcRoot, srcDir, file)) continue
    let text, tree
    try {
      const abs = path.join(srcRoot, file)
      if (fs.statSync(abs).size > 350000) continue
      text = fs.readFileSync(abs, 'utf8')
      tree = ast(text)
    } catch { continue }
    const controls = []
    const definitions = []
    visit(tree, node => {
      if (node.type === 'JSXElement' && node.loc.start.line <= line && line <= node.loc.end.line) {
        const opening = node.openingElement
        const name = opening.name.name || opening.name.property?.name
        if (!/^(Pressable|Button|Touchable\w+)$/.test(name)) return
        let expression = jsxStyle(opening)
        if (expression?.type === 'ArrowFunctionExpression') expression = expression.body
        const key = namedStyle(expression?.type === 'ArrayExpression' ? expression.elements[0] : expression)
        if (key) controls.push({ opening, key })
      }
      if (node.type === 'VariableDeclarator' && node.id.name === 'styles' &&
          node.init?.type === 'CallExpression' && node.init.callee.object?.name === 'StyleSheet' &&
          node.init.callee.property?.name === 'create') {
        const object = node.init.arguments[0]
        if (object?.type === 'ObjectExpression') definitions.push(...object.properties)
      }
    })
    if (controls.length !== 1) continue
    const [{ opening, key }] = controls
    const matches = definitions.filter(p => p.type === 'ObjectProperty' && !p.computed &&
      (p.key.name || p.key.value) === key && styleObject(p.value))
    if (matches.length !== 1) continue
    return { file, key, position, windows: readWindows(file, text, [opening.loc.start.line, matches[0].loc.start.line]) }
  }
  return null
}

function formSourceWindows (defect, ctx) {
  const source = formSource(defect, ctx)
  if (!source) return []
  const { file, text, control, parent, definitions } = source
  const nodes = [control, parent].filter(Boolean)
  const styleLines = nodes.map(n => definitions.get(namedStyle(jsxStyle(n)))?.loc.start.line).filter(Boolean)
  return readWindows(file, text, [...nodes.map(n => n.loc.start.line), ...styleLines])
}

function formStructuralEdits (defect, ctx) {
  const source = formSource(defect, ctx)
  if (!source) return []
  const { file, text, control, parent, definitions } = source
  const observed = defect.elements.find(element => element.form_layout)?.form_layout
  if (!observed) return []
  const read = key => definitions.get(key)?.properties.filter(p => p.type === 'ObjectProperty' && !p.computed)
  const prop = (props, key) => props?.find(p => (p.key.name || p.key.value) === key)
  let anchor, replacement, why
  if (defect.rule === 'F3') {
    const props = read(namedStyle(jsxStyle(parent)))
    const height = prop(props, 'height')
    if (height?.value.type !== 'NumericLiteral' || prop(props, 'minHeight') || defsHaveSpread(definitions, parent) ||
        !Number.isFinite(observed.parent_height) || !Number.isFinite(observed.content_height) ||
        Math.abs(height.value.value - observed.parent_height) > 1 || observed.content_height - observed.parent_height < 6) return []
    anchor = height.key
    replacement = 'minHeight'
    why = '측정에서 확인한 고정 높이를 최소 높이로 바꿔 검증 문구를 유지하면서 부모가 늘어날 수 있도록 합니다.'
  } else {
    const style = jsxStyle(control)
    const props = read(namedStyle(style))
    const height = prop(props, 'height')?.value
    const flex = prop(props, 'flex')?.value
    if (height?.type !== 'NumericLiteral' || height.value > 80 || height.value < 20 ||
        flex?.type !== 'NumericLiteral' || flex.value <= 0 || !Number.isFinite(observed.flex_grow) || observed.flex_grow <= 0 ||
        ['flexGrow', 'flexShrink', 'flexBasis'].some(name => prop(props, name)) || defsHaveSpread(definitions, control)) return []
    anchor = style
    replacement = '[' + text.slice(style.start, style.end) + `, { flex: 0, minHeight: ${height.value} }]`
    why = '이 입력칸에서만 flex 확장을 해제해 기존 입력 높이를 사용합니다.'
  }
  const line = anchor.loc.start.line
  if (line !== anchor.loc.end.line) return []
  const current = text.split('\n')[line - 1]
  const next = current.slice(0, anchor.loc.start.column) + replacement + current.slice(anchor.loc.end.column)
  try {
    const edit = lineEdit({ file, start: line, end: line, replace: next, why }, ctx)
    return [{ source: 'rule', file, line, edits: [edit], why }]
  } catch { return [] }
}

function defsHaveSpread (definitions, node) {
  const style = definitions.get(namedStyle(jsxStyle(node)))
  return style?.properties.some(p => p.type === 'SpreadElement' || p.computed)
}

module.exports = { formSourceWindows, formStructuralEdits, buttonPositionSource }
