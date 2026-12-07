// dqa 웹 화면(로컬). 서버(dqa serve)의 /api만 부른다. 화면 구성은 디자인 시안(홈 · 새 검사 · 검토 · 코드 에이전트·PR)을 따른다.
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

let OPT = null; let DOC = null; let ACCEPT = []; let timer = null; let DESIGNS = null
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
function envPills () {
  if (!DOC) return '<span class="pill">상태 확인 중</span>'
  const row = (k) => DOC.find((r) => r.name.startsWith(k))
  const tunnel = row('맥미니 터널'); const model = row('판정 모델'); const clone = row('저장소 클론')
  const llmOk = tunnel && tunnel.ok && model && model.ok
  return `<span class="pill" title="${esc(tunnel ? tunnel.detail : '')}"><span class="dot ${llmOk ? 'ok' : 'bad'}"></span>${llmOk ? '로컬 모델 연결됨' : '로컬 모델 끊김(dqa up)'}</span>
    ${clone ? `<span class="pill" title="${esc(clone.detail)}"><span class="dot ${clone.ok ? 'ok' : 'bad'}"></span>${clone.ok ? '저장소 클론 준비됨' : '저장소 클론 없음'}</span>` : ''}
    <span class="pill muted">이 컴퓨터에서만 열림</span>`
}
const MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#2340EE"/><path d="M7 16.5h10M7 16.5V7.5M7 7.5l2 0M7 12h1.6M12 16.5v-1.6M17 16.5v-2" stroke="#fff" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>'
let USERDOC = null
// 환경 준비 상태. 진단 결과(/api/doctor)를 읽기 전에는 '확인 중'으로만 둔다
function readyLink () {
  if (!USERDOC) return '<a class="ready wait" href="#/setup" id="ready-link"><span class="dot" aria-hidden="true"></span>환경 확인 중</a>'
  const blocking = DqaSetup.blocking(USERDOC)
  return `<a class="ready${blocking.length ? ' warn' : ''}" href="#/setup" id="ready-link"><span class="dot" aria-hidden="true"></span>${blocking.length ? `확인할 항목 ${blocking.length}개` : '검사 준비 완료'}</a>`
}
function topbar (left, right) {
  return `<header class="topbar">${left || `<a class="studio-mark" href="#/" aria-label="DQA 홈">${MARK}DQA<span>디자인 검수</span></a>`}<div class="pills">${right == null ? envPills() : right}</div></header>`
}


// ── 홈 ──────────────────────────────────────────────────
let HOME_FILTER = 'all'
let historyRequest = 0
async function viewHome () {
  const request = ++historyRequest
  const { runs } = await api('/api/runs?view=history')
  if (request !== historyRequest || (location.hash && location.hash !== '#/')) return
  const shown = runs.filter(row => HOME_FILTER === 'all' || (HOME_FILTER === 'open'
    ? row.pending : ['verified', 'published'].includes(row.state)))
  const tabs = [['all', '전체'], ['open', '확인 필요'], ['verified', '수정 검증 완료']]
  // 상태 문구(row.label)는 서버의 최종 보고서 판정을 그대로 쓴다. 여기서는 모양만 고른다
  const tone = { published: ['ok', 'check'], verified: ['ok', 'check'], inspected: ['ok', 'check'], attention: ['act', 'decide'], mapping: ['act', 'decide'], running: ['run', 'run'], incomplete: ['bad', 'dash'], publish_failed: ['bad', 'x'] }
  const sources = [
    ['#/connect', 'branch', 'GitHub 저장소와 Figma', '저장소 브랜치와 Figma 프레임을 짝지어 검사합니다. 검증된 수정은 초안 PR로 보낼 수 있습니다.', true],
    ['#/new', 'folder', '내 컴퓨터 폴더', '작업 중인 프런트엔드 폴더를 바로 검사합니다. 검증된 수정은 확인 문구를 넣어 폴더에 적용합니다.'],
    ['#/new?kind=url', 'search', '실행 중인 주소', '이미 띄운 화면을 검사합니다. 코드를 고치지 않고 차이와 원인 후보만 알려 줍니다.']
  ]
  $('#app').innerHTML = `<div class="hm2-page">${topbar(null, readyLink() + '<a class="navlink" href="#/recipes">화면 레시피</a>')}
    <main class="hm2">
      <header class="hm2-head"><h1>어떤 디자인을 검사할까요?</h1><p>디자인과 코드를 연결하면 DQA가 차이를 찾아 드립니다.</p></header>
      <nav class="connect" aria-label="검사할 대상 고르기">${sources.map(([href, icon, title, hint, rec]) => `<a class="crow${rec ? ' recommend' : ''}" href="${href}"><span class="cic">${Icon(icon)}</span><span class="cbody"><span class="ct">${title}</span><span class="hint">${hint}</span></span><span class="go">${Icon('chevron')}</span></a>`).join('')}</nav>
      <section class="recent2" aria-labelledby="recent-title">
        <div class="recent2-head"><h2 id="recent-title">최근 검사 <span class="num">${shown.length}</span></h2>
          <div class="filters" role="group" aria-label="검사 기록 필터">${tabs.map(([key, title]) => `<button type="button" data-f="${key}" class="${key === HOME_FILTER ? 'on' : ''}" aria-pressed="${key === HOME_FILTER}">${title}</button>`).join('')}</div></div>
        ${shown.length ? `<ul>${shown.map(row => {
          const [cls, icon] = tone[row.state] || ['plain', 'dash']
          const context = [when(row.started), row.screens ? `화면 ${row.screens}개` : '', row.detail && !row.detail.includes('(작업 중)') ? row.detail : ''].filter(Boolean)
          const summary = row.found == null ? '' : `발견 ${row.found}건${row.fixed ? `, 수정 ${row.fixed}건` : ''}`
          return `<li><a href="${esc(row.report_url)}" aria-label="${esc(row.title)}, ${esc(row.label)}${row.state === 'running' ? ', 진행 상황 보기' : ', 최종 보고서 보기'}">
            <span class="ki">${Icon(row.pr ? 'branch' : 'file')}</span>
            <span class="t">${esc(row.title)}<span class="w">${esc(context.join(', '))}</span></span>
            <span class="s"><span class="st ${cls}">${Icon(icon)}${esc(row.label)}</span>${summary ? `<span class="n num">${esc(summary)}</span>` : ''}</span>
            <span class="chev">${Icon('chevron')}</span></a></li>`
        }).join('')}</ul>` : `<div class="empty">${runs.length ? '이 조건에 해당하는 기록이 없습니다.' : '아직 검사 기록이 없습니다. 위에서 검사할 대상을 고르면 결과가 여기에 쌓입니다.'}</div>`}
      </section>
    </main></div>`
  $$('[data-f]').forEach(button => { button.onclick = async () => {
    HOME_FILTER = button.dataset.f
    await viewHome()
    $(`[data-f="${button.dataset.f}"]`)?.focus({ preventScroll: true })
  } })
  clearInterval(timer)
  if (runs.some(row => row.state === 'running')) timer = setTimeout(() => viewHome(), 4000)
}

async function viewRecipes () {
  $('#app').innerHTML = `${topbar()}<div class="wrap"><div class="titlerow"><div><h1>화면 레시피</h1><p class="muted" style="margin:4px 0 0">화면에 들어가는 방법(누를 글자, 입력, 기다릴 글자)을 적은 파일입니다. <code>dqa/recipes/</code>에 JSON으로 있습니다.</p></div><a class="btn" href="#/">검사 기록</a></div>
    <section class="card"><table class="t" style="margin:8px"><thead><tr><th>ID</th><th>화면</th><th>앱</th><th>기본 크기</th></tr></thead><tbody>${OPT.recipes.map((r) => `<tr><td class="mono">${esc(r.id)}</td><td>${esc(r.title)}</td><td>${esc(r.app)}</td><td class="mono small">${esc(r.widths || '')}</td></tr>`).join('')}</tbody></table></section>
    <p class="hint">새 레시피는 파일을 만든 뒤 <code>node dqa/cli.js recipe test --dist &lt;빌드&gt; --recipe &lt;id&gt;</code>로 들어가지는지 확인합니다.</p></div>`
}

// ── 새 검사 ──────────────────────────────────────────────
let NS = null
function nsInit () {
  const cloneOk = (DOC || []).some((r) => r.name.startsWith('저장소 클론') && r.ok)
  const report = OPT.recipes.find((r) => r.id.endsWith('/report'))
  let lastLocal = ''; try { lastLocal = localStorage.getItem('dqa.local') || '' } catch (e) {}
  return { step: 1, kind: 'local', local: lastLocal, localBase: 'none', ref: 'develop', base: '', url: '', baseUrl: '', src: '', dist: OPT.dists[0] ? OPT.dists[0].name : '', baseDist: '', recipes: new Set(), profile: OPT.default_profile, llm: false, interact: true, autofix: true, repairMode: 'model-only', err: '' }
}
function nsBody () {
  const b = { kind: NS.kind, recipes: [...NS.recipes], widths: NS.profile, llm: NS.llm ? 'auto' : 'off', autofix: NS.autofix && NS.kind !== 'url', interact: !!NS.interact }
  if (b.autofix) { b.repair_mode = 'model-only'; b.repair_llm = 'auto' }
  if (NS.kind === 'repo') { const v = NS.ref.trim(); if (/^#?\d+$/.test(v)) b.pr = v.replace('#', ''); else b.ref = v; if (NS.base.trim() && !b.pr) b.base = NS.base.trim(); b.repo = OPT.repos[0] ? OPT.repos[0].name : 'cbh' }
  if (NS.kind === 'url') Object.assign(b, { url: NS.url, base_url: NS.baseUrl || undefined, src: NS.src || undefined })
  if (NS.kind === 'dist') Object.assign(b, { dist: NS.dist, base_dist: NS.baseDist || undefined })
  if (NS.kind === 'local') Object.assign(b, { local: NS.local.trim(), base: NS.localBase })
  // 시안: 화면을 고르지 않은 작업 폴더 검사는 한 시안, 아니면 화면별
  const ds = Object.entries(NS.designs || {}).filter(([k, v]) => v && (k === '' ? !NS.recipes.size : NS.recipes.has(k)))
  if (NS.designs?.[''] && NS.recipes.size === 1) b.design = { [[...NS.recipes][0]]: NS.designs[''] }
  else if (ds.length) b.design = ds.length === 1 && ds[0][0] === '' ? ds[0][1] : Object.fromEntries(ds)
  return b
}
function nsCommand () {
  const b = nsBody(); const a = ['node dqa/cli.js check']
  if (b.kind === 'repo') a.push(`--repo ${b.repo}`, b.pr ? `--pr ${b.pr}` : `--ref ${b.ref}`, ...(b.base ? [`--base ${b.base}`] : []))
  if (b.kind === 'url') a.push(`--url ${b.url}`, ...(b.base_url ? [`--base-url ${b.base_url}`] : []), ...(b.src ? [`--src ${b.src}`] : []))
  if (b.kind === 'dist') a.push(`--dist ${b.dist}`, ...(b.base_dist ? [`--base-dist ${b.base_dist}`] : []))
  if (b.kind === 'local') a.push(`--local ${b.local || '(작업 폴더)'}`, ...(b.base !== 'HEAD' ? [`--base ${b.base}`] : []))
  a.push(...(b.recipes.length || b.kind !== 'local' ? [`--recipe ${b.recipes.join(',') || '(화면)'}`] : []), ...(b.design ? [`--design ${typeof b.design === 'string' ? b.design : Object.entries(b.design).map(([k, v]) => `${k}=${v}`).join(',')}`] : []), ...(b.interact ? ['--interact'] : []), `--widths ${b.widths}`, ...(b.llm === 'off' ? ['--llm off'] : []))
  return a.join(' ') + (b.autofix ? '\nnode dqa/cli.js fix --run <실행 ID>' + (b.repair_mode === 'model-only' ? ' --repair-mode model-only' : '') : '')
}
function nsSummary () {
  const target = NS.kind === 'local' ? (NS.local || '(작업 폴더)') : NS.kind === 'repo' ? (NS.ref || '(브랜치)') : NS.kind === 'url' ? NS.url : NS.dist
  const base = NS.kind === 'local' ? (NS.localBase === 'HEAD' ? '커밋 전 상태(HEAD), 커밋 안 된 변경이 있을 때' : '없음') : NS.kind === 'repo' ? (/^#?\d+$/.test(NS.ref.trim()) ? 'PR 병합 전(자동)' : NS.base || '없음') : NS.kind === 'url' ? (NS.baseUrl || '없음') : (NS.baseDist || '없음')
  const prof = OPT.profiles.find((p) => p.name === NS.profile)
  const titles = OPT.recipes.filter((r) => NS.recipes.has(r.id)).map((r) => r.title)
  $('#sum').innerHTML = `<h2 class="h2">실행할 내용</h2>
    <dl class="sum"><dt>대상</dt><dd>${esc(target)}</dd><dt>비교 기준</dt><dd>${esc(base)}</dd><dt>화면</dt><dd>${esc(titles.join(', ') || (NS.kind === 'local' ? '폴더의 기본 화면(.dqa.json, 없으면 첫 화면)' : '고르지 않음'))}</dd><dt>크기</dt><dd>${prof ? `${prof.sizes.length}개(${esc(prof.sizes.join(', '))})` : ''}</dd><dt>시안</dt><dd>${esc(nsBody().design ? (typeof nsBody().design === 'string' ? nsBody().design : Object.entries(nsBody().design).map(([k, v]) => `${k} → ${v}`).join(', ')) : '고르지 않음(폴더의 design.json이 있으면 그것)')}</dd><dt>예상 시간</dt><dd>${base === '없음' ? '약 20~30초' : '약 40초~1분'}${nsBody().design ? ' + 시안 비교 약 5초' : ''}${NS.interact ? ' + 눌러 보기 20초~1분' : ''}${NS.llm ? ' + 문제 정의 약 40초' : ''}${NS.autofix && NS.kind !== 'url' ? ' + 수정 2~4분' : ''}</dd></dl>
    <div class="cmd">${esc(nsCommand())}</div>
    <p class="hint">측정 결과와 캡처는 이 컴퓨터에만 남습니다. 앱 밖으로 나가는 요청은 모두 막습니다.</p>`
}
// 3단계의 시안 고르기: Figma 플러그인으로 넣은 시안 목록에서 화면마다 하나
function designPick (st) {
  if (!DESIGNS) return '<p class="hint">시안 목록을 읽는 중</p>'
  const opts = (sel) => `<option value="">시안 없이</option>${DESIGNS.map((d) => `<option value="${esc(d.name)}" ${sel === d.name ? 'selected' : ''}>${esc(d.frame)} · ${esc(d.base || '')}${d.group ? ` · ${esc(d.group)}` : ''}</option>`).join('')}`
  const screens = st.recipes.size ? OPT.recipes.filter((r) => st.recipes.has(r.id)).map((r) => [r.id, r.title]) : [['', '기본 화면']]
  return `<div class="field"><b>Figma 시안과 비교(선택)</b>${DESIGNS.length ? screens.map(([k, t]) => `<label class="grid2" style="align-items:center"><span class="small">${esc(t)}</span><select data-design="${esc(k)}">${opts((st.designs || {})[k])}</select></label>`).join('') : '<p class="hint" style="margin:0">아직 시안이 없습니다. Figma에서 dqa 플러그인으로 프레임을 보내면 여기에 나옵니다(figma-plugin/README.md).</p>'}
    <p class="hint" style="margin:0">고르면 시안 프레임 크기로 한 번 더 열어 색·글자·간격·정렬·크기 방식·문구를 시안 값과 비교합니다.</p></div>`
}
function viewNew () {
  if (!NS) NS = nsInit()
  if (!DESIGNS) api('/api/designs').then(j => { DESIGNS = j.designs || []; if (location.hash.startsWith('#/new')) viewNew() }).catch(() => { DESIGNS = [] })
  const st = NS
  const kinds = [['local', '작업 폴더'], ['repo', '브랜치 · PR'], ['url', '실행 중인 주소'], ['dist', '빌드 폴더']]
  const target = st.kind === 'local' ? `<label class="field">프런트 프로젝트 폴더<input data-k="local" value="${esc(st.local)}" placeholder="/Users/.../my-app" autocomplete="off" required><span class="hint">폴더의 전체 경로를 넣으세요. 사본에서 빌드하고 검사합니다.</span></label>`
    : st.kind === 'repo' ? `<label class="field">검사할 브랜치·커밋 또는 PR 번호<input data-k="ref" value="${esc(st.ref)}" placeholder="develop 또는 #221" required></label>`
      : st.kind === 'url' ? `<label class="field">실행 중인 주소<input data-k="url" type="url" value="${esc(st.url)}" placeholder="http://127.0.0.1:3000/" required></label>`
        : `<label class="field">빌드 폴더<select data-k="dist">${OPT.dists.map(d => `<option value="${esc(d.name)}" ${st.dist === d.name ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>`
  const base = st.kind === 'local' ? `<label class="field">이전 코드와 비교<select data-k="localBase"><option value="HEAD" ${st.localBase === 'HEAD' ? 'selected' : ''}>커밋 전 상태(HEAD)</option><option value="none" ${st.localBase === 'none' ? 'selected' : ''}>단독 검사</option></select></label>`
    : st.kind === 'repo' ? `<label class="field">비교 기준<input data-k="base" value="${esc(st.base)}" placeholder="선택 사항"></label>`
      : st.kind === 'url' ? `<label class="field">비교 기준 주소<input data-k="baseUrl" value="${esc(st.baseUrl)}" placeholder="선택 사항"></label><label class="field">원인 파일을 찾을 소스 폴더<input data-k="src" value="${esc(st.src)}" placeholder="선택 사항"></label>`
        : `<label class="field">비교할 빌드<select data-k="baseDist"><option value="">없음</option>${OPT.dists.map(d => `<option value="${esc(d.name)}" ${st.baseDist === d.name ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>`
  $('#app').innerHTML = `${topbar(null, '<a class="btn" href="#/">검사 기록</a>')}
    <main class="wrap new-simple"><div class="import-heading"><span class="page-kicker">새 검사</span><h1>어떤 화면을 비교할까요?</h1><p class="muted">Figma 시안이나 Claude 아티팩트를 로컬 화면과 연결하면, 차이를 찾고 원하면 사본에서 수정해 다시 검증합니다.</p></div>
    <form class="card form" id="nf">
      <div class="comparison-pair">${DqaFigma.html(st, DESIGNS)}<section class="local-target"><div class="section-heading"><span class="step-number">02</span><div><h2>로컬 화면 연결</h2><p class="hint">프로젝트를 선택하고 시안에 대응하는 화면을 고르세요.</p></div></div><div class="project-location">${target}</div><div id="local-target">${DqaTarget.card(st, DESIGNS || [])}</div></section></div><section id="comparison-summary" class="comparison-summary">${DqaTarget.summary(st, DESIGNS)}</section>
      <div class="check-defaults"><span class="step-number">03</span><div><b>연결한 화면으로 검사 시작</b><p class="hint">이 컴퓨터에서 화면을 열어 시안과 비교합니다. 원본 적용은 결과를 확인한 뒤 승인합니다.</p>
        <div class="check-mode" role="radiogroup" aria-label="검사 방식"><label><input type="radio" name="check-mode" value="check" ${st.autofix ? '' : 'checked'}> 검사만</label><label><input type="radio" name="check-mode" value="fix" ${st.autofix ? 'checked' : ''}> 검사 후 사본에서 수정하고 다시 검증</label></div>
        <label class="check-llm"><input type="checkbox" data-opt="llm" ${st.llm ? 'checked' : ''}> 문제 설명에 로컬 모델 사용(환경 확인에서 연결된 Ollama)</label></div></div>
      <p class="err" id="nerr" role="alert">${esc(st.err)}</p><div class="formfoot"><span class="hint">검사 중인 화면 · 발견한 문제 · 실행 로그를 함께 확인하세요.</span><button type="submit" class="btn primary big">검사 시작</button></div>
    </form></main>`
  $$('[data-k]').forEach(i => { i.oninput = i.onchange = () => { st[i.dataset.k] = i.value } })
  $$('[data-opt]').forEach(i => { i.onchange = () => { st[i.dataset.opt] = i.checked } })
  $$('input[name="check-mode"]').forEach(i => { i.onchange = () => { st.autofix = i.value === 'fix' } })
  $$('[data-design]').forEach(i => { i.onchange = () => { st.designs = { ...(st.designs || {}), [i.dataset.design]: i.value }; viewNew() } })
  $$('[data-kind]').forEach(b => { b.onclick = () => { st.kind = b.dataset.kind; st.recipes = new Set(); st.designs = {}; st.advanced = true; viewNew() } })
  $$('[data-recipe]').forEach(i => { i.onchange = () => { st.recipesTouched = true; if (i.checked) st.recipes.add(i.dataset.recipe); else st.recipes.delete(i.dataset.recipe); viewNew() } })
  DqaFigma.mount(st, api, () => DESIGNS, list => { DESIGNS = list }, viewNew, toast)
  DqaTarget.mount(st, api, viewNew, DESIGNS || [])
  $('#nf').onsubmit = async e => {
    e.preventDefault()
    if (st.kind === 'local' && !st.local.trim()) { st.err = '프런트 프로젝트 폴더의 전체 경로를 넣으세요'; return viewNew() }
    if (st.kind === 'local' && !st.local.trim().startsWith('/')) { st.err = '폴더의 전체 경로는 /로 시작해야 합니다'; return viewNew() }
    if (!st.recipes.size && st.kind !== 'local') { st.err = '추가 설정에서 검사할 화면을 골라 주세요'; st.advanced = true; return viewNew() }
    if (st.kind === 'local' && !DqaTarget.selected(st)) { st.err = '프로젝트 폴더와 검사할 화면을 먼저 확인해 주세요'; return viewNew() }
    if (st.kind !== 'local' && !DqaFigma.chosen(st, DESIGNS)) { st.err = '비교할 Figma 시안을 먼저 가져오거나 선택해 주세요'; return viewNew() }
    if (st.figmaImporting) { st.err = '시안을 가져오는 중입니다. 완료된 뒤 검사해 주세요'; return viewNew() }
    const btn = $('button[type="submit"]', $('#nf')); btn.disabled = true; btn.textContent = '검사 시작 중'
    try { const body = nsBody(); if (st.kind === 'local') { const connected = await api('/api/local/connect', DqaTarget.payload(st, DESIGNS)); Object.assign(body, {local:connected.local, recipes:connected.recipes, design:connected.design}) } const r = await api('/api/check', body); if (st.kind === 'local') { try { localStorage.setItem('dqa.local', st.local.trim()) } catch (e) {} } NS = null; location.assign(r.live_url || `/#/runs/${r.run_id}`) }
    catch (err) { st.err = err.message; viewNew() }
  }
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
  if (!m) { $('#app').innerHTML = `${topbar()}<div class="empty">실행을 찾지 못했습니다.</div>`; return }
  // 진행 중(검사, 수정, PR)이거나 결함이 없거나 결과 요약이 없으면 진행 화면이 상태와 끝난 결과를 보여 준다
  if (j.running || !m.summary || !(j.defects || []).length) return viewLive(id)
  return DqaResults.mount($('#app'), id, j, acc, { esc, file, api, toast, copy, dur, measuredBox, inspectionRecords, focusIssueInFigma, DqaTriage, DqaState, reload: () => viewReview(id) })
}

async function viewFix (id) {
  const j = await api(`/api/runs/${id}`)
  if (!j.manifest) { $('#app').innerHTML = `${topbar()}<div class="empty">실행을 찾지 못했습니다.</div>`; return }
  // 수정 중이거나 수정이 실패해 기록이 없으면 진행 화면, 아직 고치지 않았으면 결과 화면(거기서 수정을 시작한다)
  if (j.running || ((!j.fix || !j.fix.items) && j.task_error && j.task_error.kind === 'fix')) return viewLive(id)
  if (!j.fix || !j.fix.items) { location.replace(`#/runs/${id}`); return }
  const acc = await api('/api/accept').catch(() => [])
  return DqaApprove.mount($('#app'), id, j, acc, { esc, file, api, toast, copy, DqaTriage, DqaState, reload: () => viewFix(id) })
}

async function route () {
  reviewRequest++; clearInterval(timer); DqaFigma.close(); DqaLinkedReview.close(); if (runView) { runView.close(); runView = null } document.onkeydown = null; window.onresize = null
  const h = location.hash || '#/'
  let m
  try {
    if ((m = h.match(/^#\/runs\/([\w.-]+)\/inspect$/))) return await viewLive(m[1])
    if ((m = h.match(/^#\/runs\/([\w.-]+)\/fix$/))) return await viewFix(m[1])
    if ((m = h.match(/^#\/runs\/([\w.-]+)$/))) return await viewReview(m[1])
    if (h === '#/connect') {
      $('#app').innerHTML = `${topbar(null, '<a class="btn sm" href="#/">검사 기록</a>')}<div id="linked-page"></div>`
      return DqaLinkedReview.mount($('#linked-page'), api, esc)
    }
    if (h === '#/new' || h === '#/new?kind=url') { if (h.endsWith('kind=url') && !NS) { NS = nsInit(); NS.kind = 'url'; NS.advanced = true } return viewNew() }
    if (h === '#/setup') {
      $('#app').innerHTML = `${topbar(null, '<a class="navlink" href="#/">처음으로</a>')}${DqaSetup.html()}`
      return DqaSetup.mount(api, rows => { USERDOC = rows })
    }
    if (h === '#/recipes') return viewRecipes()
    return await viewHome()
  } catch (e) { $('#app').innerHTML = `${topbar()}<div class="empty">${esc(e.message)}</div>` }
}
$('#lightbox').onclick = () => { $('#lightbox').hidden = true }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#lightbox').hidden = true })
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/new')) NS = null; route() })
;(async () => {
  if (document.body.hasAttribute('data-hosted')) return DqaLinkedReview.mount($('#app'), api, esc)
  OPT = await api('/api/options')
  await route()
  api('/api/doctor?profile=user').then(rows => { USERDOC = rows; const r = $('#ready-link'); if (r) r.outerHTML = readyLink() }).catch(() => {})
  DOC = await api('/api/doctor').catch(() => null)
  const pills = $('.topbar .pills'); if (pills && pills.textContent.includes('상태 확인 중')) pills.innerHTML = envPills()
})()
