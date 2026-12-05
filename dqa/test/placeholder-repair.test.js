const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { placeholderContrastEdits } = require('../code/placeholder-context')
const { applyRanges } = require('../fix/source-edit')

test('placeholder contrast candidate changes only the measured Tailwind color utility', t => {
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-placeholder-'))
  t.after(() => fs.rmSync(srcRoot, { recursive: true, force: true }))
  const file = 'Form.tsx'
  const source = '<><Input placeholder="Email" className="bg-white placeholder:text-black/40 placeholder:text-sm"/><Input placeholder="Name" className="placeholder:text-black/40"/></>'
  fs.writeFileSync(path.join(srcRoot, file), source)
  const defect = { elements: [{ label: 'Email', tag: 'input' }], evidence: [{ metric: 'placeholder_contrast_x100' }], causes: { candidates: [{ file }] } }
  const [candidate] = placeholderContrastEdits(defect, { srcRoot, srcDir: '.' })
  assert.equal(applyRanges(source, candidate.edits), source.replace('placeholder:text-black/40', 'placeholder:text-black'))
  assert.deepEqual(placeholderContrastEdits({ ...defect, evidence: [{ metric: 'contrast_x100' }] }, { srcRoot, srcDir: '.' }), [])
})
