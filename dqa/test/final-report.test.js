const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { writeJSON } = require('../core/util')
const { history, render, save } = require('../server/final-report')

function fixture (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-report-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const record = (file, data) => writeJSON(path.join(dir, file), data)
  const before = { screen: 'home', id: 'filter', size: '375x812', ok: false }
  record('manifest.json', {
    title: 'Home <script>bad</script>', status: 'done', started_at: '2026-11-30T03:00:00Z',
    summary: { total: 2 }, recipes: [{ id: 'home', title: 'Home' }], recipe_sizes: { home: [[375, 812]] },
    design: { home: { frame: 'Home', base: '375x812' } }, journeys: [before]
  })
  record('recipe-snapshot.json', [{ id: 'home', start: { path: '/' } }])
  record('defects.json', [
    { id: 'problem', screen: 'home', labels: ['Filter remained on All'] },
    { id: 'ignored', screen: 'home', labels: ['Accepted'], accepted: true }
  ])
  return { dir, record, before }
}

test('history and reports count only fixes that pass combined verification', t => {
  const { dir, record, before } = fixture(t)
  const combined = { build_ok: true, ok: false, fixed_count: 1, fixed: ['problem'], regress: [], edits: [{ file: 'home.js' }],
    journeys: [{ ...before, ok: true }] }
  record('fix/fixes.json', { combined, summary: { verified: 1 } })
  assert.equal(history(dir).state, 'attention')
  assert.equal(history(dir).fixed, 0)
  assert.match(render(dir), /미검증/)
  assert.doesNotMatch(render(dir), /수정 후 1\/1/)
  record('fix/fixes.json', { combined: { ...combined, ok: true } })
  assert.equal(history(dir).state, 'verified')
  assert.equal(history(dir).found, 1)
  assert.equal(history(dir).remaining, 0)
  assert.match(render(dir), /수정 전 0\/1 통과 → 수정 후 1\/1 통과/)
  assert.match(render(dir), /&lt;script&gt;bad/)
  assert.doesNotMatch(render(dir), /<script>bad/)
  save(dir)
  const downloaded = fs.readFileSync(path.join(dir, 'final-report.html'), 'utf8')
  assert.match(downloaded, /최종 보고서/)
  assert.doesNotMatch(downloaded, /HTML 다운로드/)
})

test('unmapped and failed runs show incomplete coverage instead of a clean verdict', t => {
  const { dir, record } = fixture(t)
  record('linked-review.json', {
    state: 'needs_mapping', github_url: 'https://github.com/test/demo',
    missing: [{ frame: { name: 'Settings' }, choices: ['/settings'] }]
  })
  assert.equal(history(dir).state, 'mapping')
  assert.match(render(dir), /주소를 확인하지 못한 Figma 프레임 1개/)
  record('linked-review.json', { state: 'failed', error: 'Figma credential missing', missing: [] })
  assert.equal(history(dir).state, 'incomplete')
  assert.match(render(dir), /Figma credential missing/)
})

test('report prefers the visually repaired screen and its original-size Figma comparison', t => {
  const { dir, record } = fixture(t)
  const frame = 'home'
  const manifestPath = path.join(dir, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  manifest.design[frame].png = 'design/home.png'
  record('manifest.json', manifest)
  record('defects.json', [{ id: 'font', kind: 'design', screen: frame, labels: ['Title'], evidence: [{ text: '시안 26px, 구현 38px' }],
    elements: [{ box: { top: 240, bottom: 360 }, design: { box: { y: 240, h: 80 } } }] }])
  record('fix/fixes.json', { combined: {
    ok: true, build_ok: true, fixed_count: 1, fixed: ['font'], regress: [], edits: [{ file: 'style.css' }]
  } })
  record('fix/comparison.json', { frames: [
    { screen: 'another', title: 'Other screen', paired: true, before: 'shots/from/other.png', after: 'shots/to/other.png', before_issues: 8, after_issues: 0 },
    { screen: frame, paired: true, size: '320x700', before: 'shots/from/home.png', after: 'shots/to/home.png' }
  ] })
  const files = ['design/home.png', 'shots/from/other.png', 'shots/to/other.png', 'shots/from/home_design_375x812.png', 'shots/to/home_design_375x812.png']
  for (const relative of files) {
    const filename = path.join(dir, relative)
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, 'fixture')
  }
  const html = render(dir, { standalone: true })
  const media = html.slice(html.indexOf('id="report-comparison-title"'), html.indexOf('<h2>검사 범위'))
  assert.match(media, /Figma 목업과 수정 전후/)
  assert.match(media, /<strong>Figma 목업<\/strong>.*<strong>수정 전<\/strong>.*<strong>수정 후<\/strong>/s)
  assert.equal((media.match(/375×812/g) || []).length, 3)
  assert.match(media, /시안 26px, 구현 38px/)
  assert.match(media, /같은 세로 구간 200–475px/)
  assert.doesNotMatch(media, /Other screen/)
})
