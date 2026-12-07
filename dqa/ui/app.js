// dqa 웹 화면(로컬). 서버(dqa serve)의 /api만 부른다. 화면은 최종 프로토타입(1 프로젝트 연결, 2 화면 확인, 3 검사 진행, 4 결과 확인, 5 변경 승인)을 따른다.
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const api = async (path, body) => {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DQA': '1' }, body: JSON.stringify(body) } : {})
  const j = await r.json().catch(() => ({}))
  if (!r.ok && j && j.error) throw new Error(j.error)
  return j
}
const file = (id, p) => `/api/runs/${encodeURIComponent(id)}/file/${p}`
const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true }, 2200) }
const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('복사했습니다'), () => toast('복사하지 못했습니다'))
const when = (iso) => {
  if (!iso) return ''
  const d = new Date(iso); const s = (Date.now() - d) / 1000
  if (s < 90) return '방금'; if (s < 3600) return `${Math.round(s / 60)}분 전`; if (s < 86400) return `${Math.round(s / 3600)}시간 전`
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const dur = (sec) => sec == null ? '' : `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`

let OPT = null; let ACCEPT = []; let timer = null
let reviewRequest = 0
const inspectionCache = new Map(); const measureCache = new Map()
const inspectionRecords = id => { if (!inspectionCache.has(id)) inspectionCache.set(id, api(`/api/runs/${id}/inspections`).then(j => j.items || []).catch(() => [])); return inspectionCache.get(id) }
async function measuredBox (id, d, size) {
  const w = (d.widths || []).find(v => `${v.w}x${v.h}` === size); if (!w) return null
  if (d.kind === 'design' || d.kind === 'interact') return d.elements && d.elements[0] && d.elements[0].box
  const name = `measure/head/${d.screen.replace(/\//g, '_')}_${size}.json`; const key = id + name
  if (!measureCache.has(key)) measureCache.set(key, api(file(id, name)).catch(() => ({})))
  const data = await measureCache.get(key)
  return (data.issues || []).find(i => i.rule === d.rule && i.metric === w.metric && i.step === (w.step || 0) && ((d.fps || []).includes(i.el?.fp) || (d.elements || []).some(e => e.path === i.el?.path)))?.el?.box || null
}
async function focusIssueInFigma (id, d, rows, size) {
  const row = DqaTriage.recordFor(d, rows, size)
  if (!row || !row.figma) return toast('해당 크기에 대응하는 Figma 요소 기록이 없습니다. 요소 검사 기록에서 확인하세요.')
  try {
    const j = await api('/api/figma/focus', { run_id: id, inspection_id: row.id })
    for (let i = 0; i < 16; i++) { const r = await api('/api/figma/result/' + j.request_id); if (r.result) { if (!r.result.ok) throw new Error(r.result.error); return toast(`${r.result.name}을 Figma에서 선택했습니다`) } await new Promise(resolve => setTimeout(resolve, 500)) }
    toast('Figma에서 선택 확인이 도착하지 않았습니다. 해당 파일의 dqa 플러그인을 확인하세요.')
  } catch (e) { toast(e.message) }
}

// ── 공통 조각 ────────────────────────────────────────────
let USERDOC = null
// 환경 준비 상태. 진단 결과(/api/doctor)를 읽기 전에는 '확인 중'으로만 둔다
function readyLink () {
  if (!USERDOC) return '<a class="ready wait" href="#/setup" id="ready-link"><span class="dot" aria-hidden="true"></span>환경 확인 중</a>'
  const blocking = DqaSetup.blocking(USERDOC)
  return `<a class="ready${blocking.length ? ' warn' : ''}" href="#/setup" id="ready-link"><span class="dot" aria-hidden="true"></span>${blocking.length ? `확인할 항목 ${blocking.length}개` : '검사 준비 완료'}</a>`
}
// 진행, 결과, 승인 화면과 같은 위쪽 막대(.rs). crumbs: [작은 글자, 굵은 글자]
function shell (crumbs, inner, actions = '') {
  return `<div class="rs"><div class="page"><header class="top"><a class="mark" href="#/" aria-label="DQA 처음 화면">${DqaResults.MARK}dqa</a>
    <div class="crumbs"><span>${esc(crumbs[0])}</span><span aria-hidden="true">/</span><b>${esc(crumbs[1])}</b></div>
    <div class="actions" style="margin-left:auto">${actions || `<a class="btn" href="#/">${Icon('home')}처음 화면으로</a>`}</div></header>
    <main class="body">${inner}</main></div></div>`
}
const notFound = msg => shell(['검사', '열 수 없음'], `<div class="dv bad">${Icon('x')}<span><b>${esc(msg)}</b> 처음 화면에서 검사를 다시 고르세요.</span></div>`)


// ── 새 검사 1단계, 2단계 ──────────────────────────────────
// start.js(DqaStart)가 그린다. 1단계 #/ (프로젝트 연결), 2단계 #/new/screens (화면 확인)
const startCtx = () => ({ api, esc, toast, when, readyLink, OPT })

async function viewRecipes () {
  $('#app').innerHTML = shell(['설정', '화면 레시피'], `<div class="ph"><div><h1>화면 레시피</h1><p>화면에 들어가는 방법(누를 글자, 입력, 기다릴 글자)을 적은 파일입니다. 등록된 레시피는 <code>dqa/recipes/</code>에, 폴더에서 연결한 화면은 dqa 상태 폴더에 JSON으로 있습니다.</p></div></div>
    <section class="panel"><header><h2>레시피 ${OPT.recipes.length}개</h2></header><div class="rtable"><table><thead><tr><th>ID</th><th>화면</th><th>앱</th><th>기본 크기</th></tr></thead><tbody>${OPT.recipes.map((r) => `<tr><td class="mono">${esc(r.id)}</td><td>${esc(r.title)}</td><td>${esc(r.app)}</td><td class="mono">${esc(r.widths || '')}</td></tr>`).join('')}</tbody></table></div></section>
    <p class="hint rhint">새 레시피는 파일을 만든 뒤 <code>node dqa/cli.js recipe test --dist &lt;빌드&gt; --recipe &lt;id&gt;</code>로 들어가지는지 확인합니다.</p>`)
}

// 검사 진행 화면은 run.js(DqaRun)가 그린다. 측정 기록(SSE)과 /live, 끝난 뒤 /api/runs/:id만 쓴다
let runView = null
function viewLive (id) {
  if (runView) runView.close()
  runView = DqaRun.mount($('#app'), id, { esc, api, file, toast, DqaTriage, DqaState })
}


// ── 검토 ────────────────────────────────────────────────

async function viewReview (id) {
  const request = ++reviewRequest
  const [j, acc] = await Promise.all([api(`/api/runs/${id}`), api('/api/accept')])
  if (request !== reviewRequest) return
  ACCEPT = acc
  const m = j.manifest
  if (!m) { $('#app').innerHTML = notFound('실행을 찾지 못했습니다.'); return }
  // 진행 중(검사, 수정, PR)이거나 결함이 없거나 결과 요약이 없으면 진행 화면이 상태와 끝난 결과를 보여 준다
  if (j.running || !m.summary || !(j.defects || []).length) return viewLive(id)
  return DqaResults.mount($('#app'), id, j, acc, { esc, file, api, toast, copy, dur, measuredBox, inspectionRecords, focusIssueInFigma, DqaTriage, DqaState, reload: () => viewReview(id) })
}

async function viewFix (id) {
  const j = await api(`/api/runs/${id}`)
  if (!j.manifest) { $('#app').innerHTML = notFound('실행을 찾지 못했습니다.'); return }
  // 수정 중이거나 수정이 실패해 기록이 없으면 진행 화면, 아직 고치지 않았으면 결과 화면(거기서 수정을 시작한다)
  if (j.running || ((!j.fix || !j.fix.items) && j.task_error && j.task_error.kind === 'fix')) return viewLive(id)
  if (!j.fix || !j.fix.items) { location.replace(`#/runs/${id}`); return }
  const acc = await api('/api/accept').catch(() => [])
  return DqaApprove.mount($('#app'), id, j, acc, { esc, file, api, toast, copy, DqaTriage, DqaState, reload: () => viewFix(id) })
}

async function route () {
  reviewRequest++; clearInterval(timer); DqaStart.close(); DqaLinkedReview.close(); if (runView) { runView.close(); runView = null } document.onkeydown = null; window.onresize = null
  const h = location.hash || '#/'
  let m
  try {
    if ((m = h.match(/^#\/runs\/([\w.-]+)\/inspect$/))) return await viewLive(m[1])
    if ((m = h.match(/^#\/runs\/([\w.-]+)\/fix$/))) return await viewFix(m[1])
    if ((m = h.match(/^#\/runs\/([\w.-]+)$/))) return await viewReview(m[1])
    if (h === '#/connect') {
      return DqaLinkedReview.mount($('#app'), api, esc)
    }
    if (h === '#/new/screens') return await DqaStart.screens($('#app'), startCtx())
    if (h === '#/new' || h === '#/new?kind=url') { location.replace('#/'); return }
    if (h === '#/setup') {
      $('#app').innerHTML = DqaSetup.html()
      return DqaSetup.mount(api, rows => { USERDOC = rows })
    }
    if (h === '#/recipes') return viewRecipes()
    return DqaStart.home($('#app'), startCtx())
  } catch (e) { $('#app').innerHTML = notFound(e.message) }
}
$('#lightbox').onclick = () => { $('#lightbox').hidden = true }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#lightbox').hidden = true })
window.addEventListener('hashchange', route)
;(async () => {
  if (document.body.hasAttribute('data-hosted')) return DqaLinkedReview.mount($('#app'), api, esc)
  OPT = await api('/api/options')
  await route()
  api('/api/doctor?profile=user').then(rows => { USERDOC = rows; const r = $('#ready-link'); if (r) r.outerHTML = readyLink() }).catch(() => {})
})()
