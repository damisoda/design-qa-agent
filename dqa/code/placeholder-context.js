const fs = require('node:fs')
const { ast, visit, rangeEdit } = require('../fix/source-edit')
const { safe } = require('./source-context')

function placeholderContrastEdits (defect, { srcRoot, srcDir }) {
  if (!defect.evidence?.some(e => e.metric === 'placeholder_contrast_x100')) return []
  const labels = new Set(defect.elements.filter(e => e.tag === 'input' || e.tag === 'textarea').map(e => e.label))
  if (labels.size !== 1) return []
  const choices = []
  const files = new Set((defect.causes?.candidates || []).map(row => row.file))
  for (const file of files) {
    if (!/\.[jt]sx$/.test(file)) continue
    const absolute = safe(srcRoot, srcDir, file)
    if (!absolute || fs.statSync(absolute).size > 350000) continue
    const source = fs.readFileSync(absolute, 'utf8')
    let tree
    try { tree = ast(source) } catch { continue }
    visit(tree, node => {
      if (node.type !== 'JSXOpeningElement') return
      const attr = key => node.attributes.find(a => a.type === 'JSXAttribute' && a.name.name === key)?.value
      if (!labels.has(attr('placeholder')?.value)) return
      const classes = attr('className')
      if (classes?.type !== 'StringLiteral') return
      const tokens = [...source.slice(classes.start + 1, classes.end - 1).matchAll(/(?<!\S)(placeholder:text-(?:black|white))\/(?:\d{1,2})(?=\s|$)/g)]
      if (tokens.length !== 1) return
      const [token] = tokens
      const start = classes.start + 1 + token.index
      const why = 'Increase opacity of the measured placeholder foreground while preserving the field and its surrounding classes'
      const edit = rangeEdit(file, source, start, start + token[0].length, token[1], why)
      choices.push({ source: 'rule', file, line: edit.line, edits: [edit], why })
    })
  }
  return choices.length === 1 ? choices : []
}

module.exports = { placeholderContrastEdits }
