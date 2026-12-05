const fs = require('node:fs')
const path = require('node:path')
const { ast, visit, rangeEdit } = require('../fix/source-edit')
const { safe } = require('./source-context')
const { readJSON } = require('../core/util')

const sourceOf = (text, node) => text.slice(node.start, node.end)
const nameOf = node => node?.type === 'Identifier' || node?.type === 'JSXIdentifier' ? node.name : null
const attr = (node, key) => node.openingElement.attributes.find(a => a.type === 'JSXAttribute' && nameOf(a.name) === key)
const dialog = node => node?.type === 'JSXElement' && attr(node, 'role')?.value?.value === 'dialog'

function callbackProp (tree, exported, observed) {
  const fn = tree.program.body.find(node => node.type === 'ExportNamedDeclaration' &&
    node.declaration?.type === 'FunctionDeclaration' && node.declaration.id.name === exported)?.declaration
  const props = fn?.params[0]
  if (props?.type !== 'ObjectPattern') return null
  let rendersDialog = false
  visit(fn.body, node => { if (dialog(node)) rendersDialog = true })
  if (!rendersDialog) return null
  const candidates = new Set()
  visit(fn.body, node => {
    if (node.type !== 'ConditionalExpression' || node.consequent.type !== 'CallExpression') return
    const prop = nameOf(node.test)
    const callback = nameOf(node.consequent.arguments[0])
    if (!prop || !callback || nameOf(node.consequent.callee) !== prop ||
        !props.properties.some(p => nameOf(p.key) === prop && nameOf(p.value) === prop)) return
    let hasObservedButton = false
    visit(node.alternate, element => {
      if (element.type !== 'JSXElement' || nameOf(element.openingElement.name) !== 'button' ||
          nameOf(attr(element, 'onClick')?.value?.expression) !== callback) return
      visit(element, child => {
        const label = ['JSXText', 'StringLiteral'].includes(child.type) && child.value.trim()
        if (label && observed.split('\n').some(line => line.trim() === label)) hasObservedButton = true
      })
    })
    if (hasObservedButton) candidates.add(prop)
  })
  return candidates.size === 1 ? [...candidates][0] : null
}

function dialogTriggerEdits (defect, ctx) {
  if (defect.kind !== 'journey' || !ctx.sourceWindows?.length) return []
  const observed = ctx.journeyEvidence?.find(row =>
    row.expected?.selector === '[role="dialog"]' && row.expected.contains &&
    typeof row.observed === 'string' && row.observed && !row.observed.includes(row.expected.contains))?.observed
  if (!observed) return []
  const files = [...new Set(ctx.sourceWindows.map(window => window.file))].filter(file => /\.tsx$/.test(file))
  const entries = new Map()
  for (const file of files) {
    const absolute = safe(ctx.srcRoot, ctx.srcDir, file)
    if (!absolute || fs.statSync(absolute).size > 350000) continue
    try {
      const text = fs.readFileSync(absolute, 'utf8')
      entries.set(file, { text, tree: ast(text) })
    } catch {}
  }
  const compilerOptions = readJSON(path.join(ctx.srcRoot, 'tsconfig.json'), {})?.compilerOptions
  const rootAlias = compilerOptions?.paths?.['@/*']
  const aliasAtRoot = rootAlias?.length === 1 && rootAlias[0] === './*' &&
    ['', '.'].includes(compilerOptions.baseUrl || '')
  const proposals = []
  for (const [file, { text, tree }] of entries) {
    const imports = tree.program.body.filter(node => node.type === 'ImportDeclaration')
    const react = imports.find(node => node.source.value === 'react')
    if (!['useEffect', 'useRef'].every(hook => react?.specifiers.some(spec =>
      spec.imported?.name === hook && spec.local.name === hook)) || /\bOpenOnActivation\b/.test(text)) continue
    visit(tree, (child, parents) => {
      if (child.type !== 'JSXElement' || child.closingElement ||
          child.openingElement.attributes.some(a => a.type === 'JSXSpreadAttribute')) return
      const component = nameOf(child.openingElement.name)
      const imported = imports.find(node => node.specifiers.some(spec =>
        spec.type === 'ImportSpecifier' && spec.local.name === component))
      if (!imported) return
      const spec = imported.specifiers.find(spec => spec.local.name === component)
      const module = imported.source.value
      const dependency = module.startsWith('.') ? path.normalize(path.join(path.dirname(file), module))
        : aliasAtRoot && module.startsWith('@/') ? module.slice(2) : null
      const target = dependency && (entries.get(dependency) || entries.get(dependency + '.tsx'))
      const prop = target && callbackProp(target.tree, spec.imported.name, observed)
      if (!prop || attr(child, prop) || attr(child, 'key')) return

      const branch = parents.find(node => node.type === 'ConditionalExpression' &&
        node.consequent.start <= child.start && node.consequent.end >= child.end)
      const modal = parents.find(dialog)
      const guard = modal && parents.find(node => node.type === 'LogicalExpression' && node.operator === '&&' &&
        node.right.start <= modal.start && node.right.end >= modal.end && nameOf(node.left))
      if (!guard || !branch || branch.start < modal.start || branch.end > modal.end) return
      const selection = nameOf(guard.left)
      const test = branch.test
      if (test.type !== 'BinaryExpression' || test.operator !== '!==' || nameOf(test.right) !== 'undefined' ||
          test.left.type !== 'MemberExpression' || nameOf(test.left.object) !== selection || test.left.computed) return
      if (branch.consequent.type !== 'JSXElement' || branch.consequent.children.filter(n =>
        n.type !== 'JSXText' || n.value.trim()).some(n => n !== child)) return

      const childSource = sourceOf(text, child)
      const trigger = `${prop}={open => <OpenOnActivation open={open} activation={${selection}} />}`
      const detail = childSource.replace(/\/>$/, `key={${sourceOf(text, test.left)}} ${trigger} />`)
      const fallback = text.slice(guard.right.start, branch.start) + sourceOf(text, branch.alternate) +
        text.slice(branch.end, guard.right.end)
      const replacement = `${selection} && (${sourceOf(text, test)} ? (${detail}) : (${fallback}))`
      const helper = `
function OpenOnActivation({ open, activation }: { open: () => void; activation: object }) {
  const last = useRef<object | null>(null);
  useEffect(() => {
    if (last.current !== activation) {
      last.current = activation;
      open();
    }
  }, [activation, open]);
  return null;
}
`
      const after = text.slice(0, guard.start) + replacement + text.slice(guard.end) + helper
      try {
        ast(after)
        proposals.push({
          source: 'rule', file, line: guard.loc.start.line,
          edits: [rangeEdit(file, text, guard.start, guard.end, replacement, 'Reuse the existing detail dialog on selection'),
            rangeEdit(file, text, text.length, text.length, helper, 'Open on each selection activation')]
        })
      } catch {}
    })
  }
  return proposals.length === 1 ? proposals : []
}

module.exports = { dialogTriggerEdits }
