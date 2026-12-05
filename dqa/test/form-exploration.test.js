const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createServer } = require('node:http')
const { launch, newContext } = require('../measure/browser')
const { formInventory, probeForm } = require('../interact/form-states')
const { coverage } = require('../fix/comparison')

test('button position repair reads the measured native button and the style it actually uses', (t) => {
  const { buttonPositionSource } = require('../code/form-context')
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-button-context-'))
  t.after(() => fs.rmSync(srcRoot, { recursive: true, force: true }))
  const file = 'Report.tsx'
  const source = [
    'export function Report() {',
    '  return <Pressable style={({ pressed }) => [styles.send, pressed && styles.dim]}>',
    '    <Text>Send report</Text>',
    '  </Pressable>',
    '}',
    ...Array(16).fill(''),
    'const styles = StyleSheet.create({',
    '  dim: { opacity: 0.7 },',
    '  send: { marginTop: 12 }',
    '})'
  ].join('\n')
  fs.writeFileSync(path.join(srcRoot, file), source)
  const position = { prop: 'viewport-top', design: 720, impl: 685 }
  const defect = { design: { values: [position] }, causes: { candidates: [{ file, line: 3 }] } }
  assert.deepEqual(buttonPositionSource(defect, { srcRoot, srcDir: '.' }), {
    file, key: 'send', position, windows: [{ file, start: 1, end: 9 }, { file, start: 21, end: 25 }]
  })
  assert.equal(buttonPositionSource({ ...defect, design: { values: [{ ...position, prop: 'top' }] } }, { srcRoot, srcDir: '.' }), null)
})

test('button repair requires the same Figma button to be measured after applying a candidate', () => {
  const row = { node: '1:1', label: 'Send report', observed: 685, expected: 720, error: 35 }
  const before = { designs: { 'report': { matched: 5, button_positions: [row] } } }
  const after = { designs: { 'report': { matched: 5, button_positions: [{ ...row, observed: 720, error: 0 }] } } }
  assert.deepEqual(coverage(before, after), [])
  after.designs.report.button_positions = [{ ...row, node: '1:2' }]
  assert.deepEqual(coverage(before, after), ['report Send report 버튼 위치 재측정 누락'])
})

test('blank form exploration finds obscured feedback and blocks application requests', async (t) => {
  let sent = 0
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
    <form style="font:16px sans-serif">
      <input aria-label="Name" style="height:190px"><input aria-label="Email">
      <button type="submit">Send report</button>
      <div style="height:14px;overflow:hidden" id="status"></div><p>Next section</p>
    </form>
    <script>document.querySelector('form').onsubmit = event => {
      event.preventDefault();
      document.querySelector('#status').innerHTML = '<div role="alert">This field is required and the visible validation feedback must wrap to multiple lines.</div>';
      fetch('/validate', {method:'POST',body:'fake'}).catch(() => {});
    };</script>`
  const server = createServer((req, res) => {
    if (req.url === '/validate') sent++
    res.setHeader('Content-Type', 'text/html')
    res.end(html)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-form-states-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const browser = await launch()
  try {
    const ctx = await newContext(browser, { origin, width: 375, height: 812 })
    const page = await ctx.newPage()
    await page.goto(origin)
    const inventory = await page.evaluate(formInventory)
    assert.equal(inventory.measured[0]?.rule, 'F2')
    assert.equal(inventory.submitters.length, 1)
    const { result, issues } = await probeForm(page, inventory, { run: { file: rel => path.join(dir, rel) }, tag: 'test', shots: false })
    assert.equal(sent, 0)
    assert.equal(result.action.status, 'measured')
    assert.ok(result.action.blocked_requests > 0)
    assert.equal(issues[0]?.rule, 'F3')
    const row = { ok: true, screen: 'home', w: 375, h: 812, exploration: result }
    assert.deepEqual(coverage({ measurements: [row] }, { measurements: [row] }), [])
    const undersized = { ...row, exploration: { ...result, field_heights: { ...result.field_heights, 'input|Name': 15 } } }
    assert.match(coverage({ measurements: [row] }, { measurements: [undersized] }).join(' '), /15px/)
    const hidden = { ...row, exploration: { ...result, action: { ...result.action, status: 'no_semantic_feedback', feedback: 0 } } }
    assert.match(coverage({ measurements: [row] }, { measurements: [hidden] }).join(' '), /검증 메시지/)
    await page.setContent(`<form>
      <input><input><button>Send report</button>
      <div style="position:relative;height:15px" id="status"></div>
      <div style="position:relative;pointer-events:none">Next section</div>
    </form><script>
      document.querySelector('form').onsubmit = event => {
        event.preventDefault()
        document.querySelector('#status').innerHTML =
          '<div role="alert" style="position:absolute;top:12px">Required field</div>'
      }
    </script>`)
    const overlap = await probeForm(page, await page.evaluate(formInventory), {
      run: { file: rel => path.join(dir, rel) }, tag: 'overlap', shots: false
    })
    assert.equal(overlap.issues[0]?.rule, 'F3')
  } finally { await browser.close() }
})

test('React Native structural proposals anchor the layout and preserve the validation text', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-rn-form-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const input = `const App = () => <View style={styles.container}>
  <TextInput style={styles.field} accessibilityLabel="Name" />
  <View style={styles.error} accessibilityRole="alert">Required field</View>
</View>
const styles = StyleSheet.create({
  container: { height: 200, backgroundColor: "white" },
  field: { height: 32, flex: 1 } as any,
  error: { marginTop: 8 }
})
`
  fs.writeFileSync(path.join(dir, 'App.tsx'), input)
  const ctx = { srcRoot: dir, srcDir: '.' }
  const causes = { candidates: [{ file: 'App.tsx', line: 1 }] }
  const { formStructuralEdits } = require('../code/form-context')
  const { applyEdits } = require('../fix/fix')
  const clipped = { rule: 'F3', causes, elements: [{ form_layout: { parent_height: 200, content_height: 248 } }], labels: ['Required field'] }
  const tall = { rule: 'F2', causes, elements: [{ form_layout: { flex_grow: 1 } }], labels: ['Name'] }
  const edited = [...formStructuralEdits(clipped, ctx), ...formStructuralEdits(tall, ctx)].flatMap(row => row.edits)
  assert.equal(edited.length, 2)
  const after = applyEdits(dir, edited).get('App.tsx').after
  assert.match(after, /container: \{ minHeight: 200/)
  assert.match(after, /style=\{\[styles.field, \{ flex: 0, minHeight: 32 \}\]\}/)
  assert.match(after, /accessibilityRole="alert">Required field/)
  assert.deepEqual(formStructuralEdits({ ...clipped, elements: [{ form_layout: { parent_height: 201.5, content_height: 248 } }] }, ctx), [])
  assert.deepEqual(formStructuralEdits({ ...clipped, elements: [{ form_layout: {} }] }, ctx), [])
})
