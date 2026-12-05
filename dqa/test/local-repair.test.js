const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { compareDesign } = require('../design/compare')
const { applyRanges, lineEdit } = require('../fix/source-edit')
const { journeyDefects } = require('../recipes/journeys')
const { loadConfig } = require('../core/util')
const { profileConfig } = require('../workflow/local-repair')

test('런타임 문구는 연결한 노드의 스타일을 비교하며 누락된 요소를 통과시키지 않는다', () => {
  const node = { id: '1:1', type: 'TEXT', name: 'Price', x: 0, y: 0, w: 120, h: 24, text: { content: '₩58,000', fontSize: 16 } }
  const spec = { frame: { width: 375, height: 812 }, nodes: [node] }
  const box = { left: 0, top: 0, right: 120, bottom: 24, width: 120, height: 24 }
  const t = { i: 1, full: '₩73,500', label: '₩73,500', box, path: 'p', style: { fontSize: 24 } }
  const dom = { vw: 375, texts: [t], boxes: [], imgs: [], runtime_text: { '1:1': 1 } }
  const fixed = compareDesign(spec, dom, null).issues
  assert.equal(fixed.some(i => i.rule === 'T1' || i.rule === 'M1'), false)
  assert.equal(fixed.some(i => i.rule === 'D3' && i.prop === 'font-size'), true)
  assert.equal(compareDesign(spec, { ...dom, runtime_text: { '1:1': null } }, null).issues.some(i => i.rule === 'M1'), true)
})

test('두 크기에서 재현되는 동일 동작 실패는 하나의 수정 대상으로 정리한다', () => {
  const recipe = { id: 'shop/catalog', title: 'Catalog' }
  const common = { id: 'filter', ok: false, error: 'filter changed nothing', step: { expect: { selector: '.count', text: '2' } }, observed: '4' }
  const rows = journeyDefects([{ ...common, size: '320x700' }, { ...common, size: '1024x900' }], recipe)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].widths.length, 2)
  assert.match(rows[0].evidence[0].text, /"2".*"4"/)
})

test('줄 범위 수정은 원본이 바뀌거나 새 코드 문법이 잘못된 경우 거부한다', (t) => {
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-line-edit-'))
  t.after(() => fs.rmSync(srcRoot, { recursive: true, force: true }))
  const text = 'let a = 0;\nlet b = 0;\n'
  fs.writeFileSync(path.join(srcRoot, 'app.js'), text)
  const args = { file: 'app.js', start: 2, end: 2, replace: 'let b = 1;' }
  const ctx = { srcRoot, srcDir: '.' }
  const edit = lineEdit(args, ctx)
  assert.equal(applyRanges(text, [edit]), 'let a = 0;\nlet b = 1;\n')
  assert.throws(() => applyRanges(text.replace('a = 0', 'a = 2'), [edit]), /바뀌었습니다/)
  assert.throws(() => lineEdit({ ...args, replace: 'let = ;' }, ctx))
})

test('로컬 수정 프로필은 외부 Ollama 주소를 거부한다', (t) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-profile-'))
  t.after(() => fs.rmSync(out, { recursive: true, force: true }))
  const f = path.join(out, 'profile.json')
  fs.writeFileSync(f, JSON.stringify({ local: out, recipes: ['fieldwork-repair/catalog'], ollama: { url: 'https://example.org', model: 'qwen3.5:4b' } }))
  assert.throws(() => profileConfig(f, loadConfig()), /루프백/)
})

test('코드 에이전트가 직접 읽은 줄로 실제 수정 후보를 전달한다', async (t) => {
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-agent-lines-'))
  t.after(() => fs.rmSync(srcRoot, { recursive: true, force: true }))
  fs.writeFileSync(path.join(srcRoot, 'app.js'), 'let filter = "All";\n')
  const ollama = require('../judge/ollama')
  const previous = ollama.askJSON
  const modulePath = require.resolve('../fix/agent')
  const actions = [
    { action: 'read', file: 'app.js', start: 1, end: 1 },
    { action: 'edit_lines', file: 'app.js', start: 1, end: 1, replace: 'let filter = "Craft";' }
  ]
  ollama.askJSON = async () => ({ ans: actions.shift() })
  delete require.cache[modulePath]
  const { codeAgent } = require(modulePath)
  ollama.askJSON = previous
  delete require.cache[modulePath]
  const defect = { id: 'filter', rule: 'J1', kind: 'journey', screen: 'shop', labels: ['filter'], widths: [], evidence: [], elements: [], causes: { candidates: [] } }
  const result = await codeAgent(defect, {
    cfg: { ollama: {}, fix: {} }, srcRoot, srcDir: '.', llm: true, modelOnly: true, say: () => {},
    tryEdits: async ([edit]) => {
      assert.equal(edit.find, 'let filter = "All";')
      assert.equal(edit.replace, 'let filter = "Craft";')
      return { ok: true, fixed: ['filter'] }
    }
  })
  assert.equal(result.verified, 0)
  assert.equal(result.attempts[0].source, 'llm')
})

test('수정 모델에 같은 런타임 요소의 서로 다른 응답과 정상 사례를 함께 제공한다', () => {
  const { relatedJourneyEvidence } = require('../recipes/journeys')
  const d = { screen: 'shop/detail', journey: { selector: '.price' } }
  const make = (id, expected, observed) => ({
    id, screen: d.screen, stubbed: [{ method: 'GET', path: '/api/price' }],
    assertions: [{ expected: { selector: '.price', text: expected }, observed }]
  })
  const cases = [make('a', '20', '10'), make('a', '20', '10'), make('b', '30', '10'), make('c', '10', '10')]
  assert.deepEqual(relatedJourneyEvidence(d, cases).map(r => [r.scenario, r.request[0].path, r.expected.text, r.observed]), [
    ['a', '/api/price', '20', '10'], ['b', '/api/price', '30', '10'], ['c', '/api/price', '10', '10']
  ])
})

test('줄 번호보다 교체 코드에 포함된 유일한 문맥이 명확하면 읽은 범위 안에서 다시 맞춘다', (t) => {
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-context-edit-'))
  t.after(() => fs.rmSync(srcRoot, { recursive: true, force: true }))
  const text = [
    'async function load() {', '  const response = await getQuote();',
    '  const quote = await response.json();', '  if (!quote) return;',
    '  field.textContent = money(mock.price);', '}', 'load();'
  ].join('\n')
  fs.writeFileSync(path.join(srcRoot, 'app.js'), text)
  const changed = text.replace('money(mock.price)', 'money(quote.price)')
  const replace = changed.split('\n').slice(0, 6).join('\n')
  const edit = lineEdit({ file: 'app.js', start: 2, end: 5, replace }, { srcRoot, srcDir: '.', readRanges: [[1, 7]] })
  assert.equal(edit.line, 1)
  assert.equal(applyRanges(text, [edit]), changed)
})

test('configured project scripts run by name and a failed team check stops approval checks', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-team-check-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    scripts: {
      prelint: 'node -e "process.exit(2)"',
      lint: 'node -e "process.exit(0)"',
      typecheck: 'node -e "process.exit(3)"',
      test: 'node -e "process.exit(0)"'
    }
  }))
  const { projectScripts, verifyProjectScripts, assertProjectChecks } = require('../fix/project-checks')
  assert.throws(() => projectScripts(['--help'], dir), /스크립트 이름/)
  assert.throws(() => projectScripts(['lint', 'lint'], dir), /중복/)
  assert.throws(() => projectScripts(['format'], dir), /스크립트가 없습니다/)
  const names = projectScripts(['lint', 'typecheck', 'test'], dir)
  const results = await verifyProjectScripts(dir, names)
  assert.deepEqual(results.map(({ name, ok }) => ({ name, ok })), [
    { name: 'lint', ok: true },
    { name: 'typecheck', ok: false }
  ])
  assert.doesNotThrow(() => assertProjectChecks(results, ['lint']))
  assert.throws(() => assertProjectChecks(results, names), /모두 통과/)
})

test('dependent changes in one or more files are checked together against previously read source', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-batch-edit-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, 'a.js'), 'export function answer() {\n  return 1\n}\n')
  fs.writeFileSync(path.join(root, 'b.js'), 'export const value = 1\n')
  const ctx = { srcRoot: root, srcDir: '.' }
  const { batchLineEdits } = require('../fix/source-edit')
  const { applyEdits } = require('../fix/fix')
  const reads = new Map([['a.js', [[1, 3]]], ['b.js', [[1, 1]]]])
  const ops = [
    { file: 'a.js', start: 1, end: 1, replace: 'export const answer = () => [' },
    { file: 'a.js', start: 2, end: 3, replace: '  2\n]' },
    { file: 'b.js', start: 1, end: 1, replace: 'export const value = 2' }
  ]
  assert.throws(() => lineEdit(ops[0], ctx))
  const changed = applyEdits(root, batchLineEdits(ops, ctx, reads))
  assert.equal(changed.get('a.js').after, 'export const answer = () => [\n  2\n]\n')
  assert.equal(changed.get('b.js').after, 'export const value = 2\n')
  assert.throws(() => batchLineEdits(ops, ctx, new Map([['a.js', [[1, 3]]]])), /먼저/)
  assert.throws(() => batchLineEdits([ops[0], ops[0]], ctx, reads), /겹치는/)
  const fragments = [
    { file: 'a.js', start: 1, end: 1, find: 'answer', replace: 'result' },
    { file: 'b.js', start: 1, end: 1, find: 'value', replace: 'total' }
  ]
  const fragmentChanges = applyEdits(root, batchLineEdits(fragments, ctx, reads))
  assert.match(fragmentChanges.get('a.js').after, /export function result\(/)
  assert.equal(fragmentChanges.get('b.js').after, 'export const total = 1\n')
  assert.throws(() => batchLineEdits([{ ...fragments[0], find: 'missing' }, fragments[1]], ctx, reads), /읽은 범위/)
  assert.equal(fs.readFileSync(path.join(root, 'b.js'), 'utf8'), 'export const value = 1\n')
})

test('no-design profiles are explicit while paired Figma profiles still require a reference', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-without-design-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const f = path.join(dir, 'profile.json')
  const base = { local: dir, recipes: ['local/home'], ollama: { model: 'qwen3.5:4b' } }
  fs.writeFileSync(f, JSON.stringify(base))
  assert.throws(() => profileConfig(f, loadConfig()), /Figma/)
  fs.writeFileSync(f, JSON.stringify({ ...base, design_required: false }))
  assert.deepEqual(profileConfig(f, loadConfig()).design, {})
  fs.writeFileSync(f, JSON.stringify({ ...base, design_required: false, designs: { 'local/home': './missing' } }))
  assert.throws(() => profileConfig(f, loadConfig()), /Figma/)
})

test('the local agent verifies grouped actions as a single candidate', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-agent-batch-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, 'app.js'), 'export const title = "Archived"\n')
  fs.writeFileSync(path.join(root, 'view.js'), 'export const status = "Archived"\n')
  const operations = [
    { file: 'app.js', start: 1, end: 1, replace: 'export const title = "Active"' },
    { file: 'view.js', start: 1, end: 1, replace: 'export const status = "Active"' }
  ]
  const judge = require('../judge/ollama')
  const previous = judge.askJSON
  const filename = require.resolve('../fix/agent')
  const responses = operations.map(({ file, start, end }) => ({ action: 'read', file, start, end }))
  responses.push({ action: 'edit_batch', operations })
  judge.askJSON = async (_cfg, schema) => {
    const ans = responses.shift()
    assert.ok(schema.properties.action.enum.includes(ans.action))
    return { ans }
  }
  delete require.cache[filename]
  const { codeAgent } = require('../fix/agent')
  judge.askJSON = previous
  delete require.cache[filename]
  let trials = 0
  const result = await codeAgent({
    id: 'view', rule: 'J1', kind: 'journey', labels: ['State'], screen: 'home', widths: [], evidence: [], elements: [], causes: { candidates: [] }
  }, {
    cfg: { ollama: { local_only: true, model: 'test' }, fix: {} }, srcRoot: root, srcDir: '.',
    tryEdits: async edits => {
      trials++
      assert.deepEqual(edits.map(e => e.file), ['app.js', 'view.js'])
      return { ok: true, fixed: ['view'] }
    },
    modelOnly: true, llm: true, say: () => {}
  })
  assert.equal(trials, 1)
  assert.equal(result.verified, 0)
})

test('dialog repair uses the failing observation and keeps the unrelated selection branch', t => {
  const { relatedJourneyEvidence } = require('../recipes/journeys')
  const { dialogTriggerEdits } = require('../code/dialog-context')
  const { applyEdits } = require('../fix/fix')
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-dialog-repair-'))
  t.after(() => fs.rmSync(srcRoot, { recursive: true, force: true }))
  fs.writeFileSync(path.join(srcRoot, 'Panel.tsx'), `
import {useEffect, useRef} from 'react'
import {Detail} from './Detail'
export function Panel({selection}) {
  return <main>{selection && (<aside role="dialog">
    {selection.detailId !== undefined ? (<div><Detail id={selection.detailId} /></div>) : <p>Collection</p>}
  </aside>)}</main>
}
`)
  fs.writeFileSync(path.join(srcRoot, 'Detail.tsx'), `
export function Detail({id, trigger}) {
  function open() {}
  return <>{trigger ? trigger(open) : <button onClick={open}>Read article</button>}<aside role="dialog">{id}</aside></>
}
`)
  const selector = '[role="dialog"]'
  const defect = { kind: 'journey', screen: 'panel', journey: { selector } }
  const row = { id: 'open-details', screen: 'panel', assertions: [
    { expected: { selector, count: 0 }, observed: 0 },
    { expected: { selector, contains: 'Article body' }, observed: 'Title\nRead article' }
  ] }
  const journeyEvidence = relatedJourneyEvidence(defect, [row])
  assert.equal(journeyEvidence[0].observed, 'Title\nRead article')
  const ctx = { srcRoot, srcDir: '.', sourceWindows: [{ file: 'Panel.tsx' }, { file: 'Detail.tsx' }], journeyEvidence }
  const [proposal] = dialogTriggerEdits(defect, ctx)
  const changed = applyEdits(srcRoot, proposal.edits).get('Panel.tsx').after
  assert.match(changed, /trigger=\{open => <OpenOnActivation/)
  assert.match(changed, /role="dialog">\s*\{<p>Collection<\/p>\}/)
  assert.equal(dialogTriggerEdits(defect, { ...ctx, journeyEvidence: [] }).length, 0)
})

test('a journey declaration repair keeps the adjacent statements in the model range', t => {
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-single-declaration-'))
  t.after(() => fs.rmSync(srcRoot, { recursive: true, force: true }))
  fs.writeFileSync(path.join(srcRoot, 'ui.js'), 'const label = "old"\nview.textContent = label\n')
  const edit = require('../fix/source-edit').lineEdit(
    { file: 'ui.js', start: 1, end: 2, replace: 'const label = "new"' },
    { srcRoot, srcDir: '.', readRanges: [[1, 2]], preserveAdjacent: true }
  )
  assert.equal(require('../fix/fix').applyEdits(srcRoot, [edit]).get('ui.js').after,
    'const label = "new"\nview.textContent = label\n')
})
