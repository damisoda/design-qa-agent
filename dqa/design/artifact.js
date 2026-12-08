// Claude 아티팩트(디자인 캔버스) HTML을 시안으로 가져오기.
// 아티팩트의 화면 파일(*.dc.html 또는 *.html)과 배치 정보(canvas.json)를 받은 폴더를 연다.
// claude.ai에 직접 접속하지 않는다(로그인·사람 확인을 자동으로 넘기지 않는다). 파일은 사용자가 내려받거나 Claude가 아티팩트 도구로 받아 넘긴다.
// 화면마다 dqa 브라우저로 열어 구현 쪽과 같은 추출기(dqaDesignDom)로 글자·상자·그림을 뽑고, Figma 시안과 같은 design.json 모양으로 저장한다.
const fs = require('node:fs')
const path = require('node:path')
const library = require('./library')
const { dqaDesignDom } = require('./extract')
const { renderArtifactTemplate } = require('./artifact-template')

const BOARD = /\.(dc\.)?html?$/i
const R = (v) => Math.round(v * 10) / 10
// 렌더 전 템플릿 자리({{total}}, {{cur.when}} 등). 실제 화면에서는 데이터로 바뀌므로 시안 글자로 비교하지 않는다
const TEMPLATE = /\{\{[^{}]*\}\}/
const dropTemplate = (s) => String(s || '').replace(/\{\{[^{}]*\}\}?/g, '').replace(/\s+/g, ' ').trim()

// 폴더 안 화면 목록: canvas.json이 있으면 그 제목·크기·순서를, 없으면 HTML 파일 이름과 기본 크기(390×844)
function boards (dir) {
  const canvasFile = [path.join(dir, 'canvas.json'), path.join(dir, 'project', 'canvas.json')].find(f => fs.existsSync(f))
  const root = canvasFile ? path.dirname(canvasFile) : dir
  const canvas = canvasFile ? JSON.parse(fs.readFileSync(canvasFile, 'utf8')) : null
  const files = fs.readdirSync(root).filter(f => BOARD.test(f) && f !== 'index.html')
  const meta = (canvas && canvas.boards) || {}
  const order = (canvas && canvas.order) || files
  return order.filter(f => files.includes(f)).map(f => ({
    file: path.join(root, f), key: f,
    title: String((meta[f] && meta[f].title) || f.replace(BOARD, '')),
    w: Number(meta[f] && meta[f].w) || 390, h: Number(meta[f] && meta[f].h) || 844,
    page: (meta[f] && meta[f].page) || null
  })).concat(files.filter(f => !order.includes(f)).map(f => ({ file: path.join(root, f), key: f, title: f.replace(BOARD, ''), w: 390, h: 844, page: null })))
}

// 추출 결과(dqaDesignDom)를 시안 명세로. 글자는 TEXT, 배경·테두리가 있는 상자는 FRAME(누를 수 있으면 이름에 Button), 그림은 IMAGE.
// 부모는 DOM 조상 중 가장 가까운 시안 노드다(비교의 버튼 라벨 찾기, 부모 안 위치에 쓰인다)
function toSpec (dom, { title, w, h, file, bg }) {
  const nodes = new Map()
  const inFrame = (b) => b && b.width > 0 && b.height > 0 && b.left < w && b.top < h && b.right > 0 && b.bottom > 0
  for (const b of dom.boxes || []) {
    if (!inFrame(b.box)) continue
    const fill = b.raw && b.raw.a > 0.05 ? { hex: b.raw.hex, opacity: b.raw.a } : null
    if (!fill && !b.border && !b.button && !(b.radius > 0 && b.bgimg)) continue
    if (!fill && !b.border && !b.button) continue
    const label = dropTemplate(b.button ? (b.buttonText || b.label) : b.label)
    nodes.set(b.i, { id: `b${b.i}`, name: b.button ? `Button ${label.slice(0, 24)}`.trim() : (label ? label.slice(0, 24) : b.tag), type: b.bgimg ? 'IMAGE' : 'FRAME',
      x: R(b.box.left), y: R(b.box.top), w: R(b.box.width), h: R(b.box.height),
      ...(fill ? { fill } : {}), ...(b.border ? { stroke: { width: b.border.w, hex: b.border.color } } : {}), radius: b.radius || 0, ...(b.drawn ? { drawn: true } : {}), anc: b.anc || [] })
  }
  for (const g of dom.imgs || []) {
    if (!inFrame(g.box) || nodes.has(g.i)) continue
    nodes.set(g.i, { id: `g${g.i}`, name: dropTemplate(g.label) || 'image', type: 'IMAGE', x: R(g.box.left), y: R(g.box.top), w: R(g.box.width), h: R(g.box.height), radius: g.radius || 0, anc: g.anc || [] })
  }
  const skipped = []
  for (const t of dom.texts || []) {
    if (t.representation) continue
    const b = t.line || t.box; if (!inFrame(b)) continue
    const content = t.mixed ? t.own : t.full; if (!String(content || '').trim()) continue
    // 템플릿 자리를 품은 글자는 길이·위치도 실제와 다르다. 일부 고정 문구가 있어도 통째로 뺀다
    if (TEMPLATE.test(content)) { skipped.push(String(content).trim().slice(0, 60)); continue }
    const st = t.style || {}
    const text = { content, fontFamily: st.fontFamily || null, fontSize: st.fontSize || null, fontWeight: st.fontWeight || null, lineHeight: st.lineHeight || null, letterSpacing: st.letterSpacing || 0, color: st.color ? { hex: st.color, opacity: 1 } : null, align: String(st.textAlign || 'left').toUpperCase() }
    const prev = nodes.get(t.i)
    // 글자를 품은 버튼·상자는 상자 노드와 글자 노드를 따로 둔다(같은 요소면 글자를 자식으로)
    const node = { id: `t${t.i}`, name: content.slice(0, 24), type: 'TEXT', x: R(b.left), y: R(b.top), w: R(b.width), h: R(b.height), text, anc: prev ? [t.i, ...(t.anc || [])] : (t.anc || []) }
    nodes.set(prev ? `t${t.i}` : t.i, node)
  }
  // 나무 모양으로: 가까운 조상 노드의 children
  const roots = []
  for (const [k, n] of nodes) {
    const p = n.anc.find(a => a !== k && nodes.has(a) && nodes.get(a).type !== 'TEXT')
    if (p !== undefined) (nodes.get(p).children ||= []).push(n); else roots.push(n)
  }
  const clean = (ns) => ns.map(({ anc, children, ...n }) => ({ ...n, ...(children ? { children: clean(children) } : {}) }))
  return { source: 'claude-artifact', file: file || null, frame: { id: 'frame', name: title, width: w, height: h, fill: bg ? { hex: bg, opacity: 1 } : null }, base: `${w}x${h}`, tokens: {}, nodes: clean(roots), ...(skipped.length ? { skipped_template_texts: skipped } : {}), exported_at: new Date().toISOString() }
}

// 화면 하나를 열어 추출. 외부 요청(웹 글꼴 등)은 막는다(파일만 읽는다)
async function renderBoard (browser, board) {
  const page = await browser.newPage({ viewport: { width: board.w, height: board.h }, deviceScaleFactor: 2 })
  try {
    await page.route('**/*', (route) => route.request().url().startsWith('file:') || route.request().url().startsWith('data:') ? route.continue() : route.abort())
    await page.goto('file://' + board.file, { waitUntil: 'load', timeout: 30000 })
    // 캔버스 래퍼(<x-dc>, <helmet>)가 줄 상자를 만들어 화면을 밀지 않게 한다(<style>은 숨겨도 적용된다)
    await page.addStyleTag({ content: 'x-dc{display:block}helmet{display:none}*{animation:none!important;transition:none!important}' })
    await page.evaluate(renderArtifactTemplate)
    await page.evaluate(() => document.fonts.ready)
    const dom = await page.evaluate(dqaDesignDom, {})
    const bg = await page.evaluate(() => { const el = document.querySelector('x-dc > div, body > div'); const c = el ? getComputedStyle(el).backgroundColor : ''; const m = c.match(/\d+/g); return m && m.length >= 3 ? '#' + m.slice(0, 3).map(v => Number(v).toString(16).padStart(2, '0')).join('').toUpperCase() : null })
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: board.w, height: board.h } })
    return { dom, bg, png }
  } finally { await page.close() }
}

// 폴더의 화면을 모두 시안 목록에 넣는다. only: 화면 키나 제목 일부로 거르기
async function importFolder (dir, { group = 'artifact', only = null, page = null, onBoard } = {}) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`아티팩트 폴더가 없다: ${dir}`)
  let list = boards(dir)
  if (page) list = list.filter(b => !b.page || b.page === page)
  if (only && only.length) list = list.filter(b => only.some(o => b.key === o || b.title.includes(o)))
  if (!list.length) throw new Error('가져올 화면 HTML이 없다(*.dc.html 또는 *.html)')
  const browser = await require('../measure/browser').launch()
  const out = []
  try {
    for (const b of list) {
      const { dom, bg, png } = await renderBoard(browser, b)
      const spec = toSpec(dom, { title: b.title, w: b.w, h: b.h, file: b.key, bg })
      const saved = library.save({ name: b.title, spec, pngB64: png.toString('base64'), group, source: 'claude-artifact' })
      const row = { ...saved, key: b.key, texts: (dom.texts || []).length }
      out.push(row); onBoard && onBoard(row)
    }
  } finally { await browser.close() }
  return out
}

module.exports = { boards, toSpec, importFolder }
