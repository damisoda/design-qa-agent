// 검사 진행 화면. 최종 프로토타입(prototypes/ui-redesign-final/run.html)의 구조를 실제 기록으로 그린다.
// - 화면과 측정 상자: inspection-stream(SSE)의 측정 행(shot, element.box, scroll_y, test, status, findings)
// - 네 단계와 세부 작업: progress.json(stages, tasks), 파이프라인 기록, 수정 기록(fix/fixes.json의 app_plan, comparison)
// - 발견한 문제: /live의 결함(측정 중에는 임시 결함), 끝난 뒤에는 /api/runs/:id의 엔진 상태(status)
// 예시 재생은 없다. 이벤트가 없으면 막대를 움직이지 않고 기다리는 중으로 둔다. 시간으로 진행률을 지어내지 않는다.
window.DqaRun = (() => {
  const R = () => window.DqaResults
  const PHASE_NAME = { measure: '측정 중', design: '시안 비교 중', interact: '눌러 보는 중' }
  const STAGES = [['prepare', '작업 사본 만들기'], ['design', '시안 연결'], ['interact', '버튼 눌러 보기'], ['ios', '아이폰 사파리 검사'], ['measure', '화면 재기'], ['journey', '사용자 흐름 확인'], ['verify', '재측정과 이전 코드 비교'], ['cause', '원인 파일 찾기'], ['judge', '문제 설명 정리']]
  const LBL = { found: '발견', fixing: '수정 중', verified: '수정 검증됨', combined: '함께 적용으로 해결', failed: '수정 실패', open: '수정 안 함', unmeasured: '측정 안 됨' }
  const sizeLabel = s => String(s || '').replace('x', '×')

  function mount (root, id, ctx) {
    const { esc, api, file, toast } = ctx
    const hash = location.hash
    const rows = new Map()
    const S = { live: null, full: null, follow: true, pick: null, stopped: false, closed: false }
    let timer = null; let inFlight = false; let scheduled = false; let lastFull = 0; let stream = null

    root.innerHTML = `<div class="rs"><div class="page"><div id="rn-top"></div>
      <main class="run2" id="main">
        <header class="run2-head"><div class="rh-l"><h1 id="rn-h1">검사를 준비하고 있습니다</h1><span class="clock2" id="rn-clock" role="timer" aria-label="걸린 시간"></span></div>
          <div class="rh-r"><span class="hint" id="rn-count"></span><button class="btn ghost" id="rn-follow" type="button" hidden>${Icon('target')}최신 측정 따라가기</button></div></header>
        <ol class="phases" id="rn-phases" aria-label="검사 단계"></ol>
        <div id="rn-done" aria-live="polite"></div>
        <div class="run2-grid">
          <section class="stage2" aria-label="검사 중인 화면">
            <div class="s2-cap" id="rn-cap"></div>
            <div class="s2-view" id="rn-view"><div class="s2-shot" id="rn-shot"></div></div>
            <ol class="s2-strip" id="rn-strip" aria-label="화면과 크기"></ol>
          </section>
          <aside class="side2" aria-label="현재 작업">
            <div class="now2"><span class="lab">현재 검사 중</span><b id="rn-now"></b></div>
            <div class="found2"><b id="rn-foundN">0</b><span id="rn-foundT">건 발견</span></div>
            <ul class="tasks2" id="rn-tasks"></ul>
            <h2 class="lab">발견한 문제</h2>
            <ol class="flist" id="rn-flist" aria-live="polite"></ol>
            <details class="more2" id="rn-more"><summary>상세 실행 기록 보기</summary><div class="cells2" id="rn-cells"></div><ol class="log" id="rn-log"></ol></details>
          </aside>
        </div>
      </main></div>
      <dialog id="rn-stopdlg" aria-labelledby="rn-sdt"><form method="dialog"><div class="dlg"><h2 id="rn-sdt">검사를 멈출까요?</h2><p>지금까지 잰 결과는 남습니다. 아직 다시 재지 않은 수정은 검증되지 않았으므로 적용할 수 없습니다.</p></div>
        <div class="dlgfoot"><button class="btn" value="cancel">계속 검사</button><button class="btn primary" value="stop">멈추기</button></div></form></dialog></div>`
    const $ = s => root.querySelector(s)

    // ── 데이터 ──
    const allRows = () => [...rows.values()]
    const latest = () => allRows().reduce((a, r) => (!a || r.seq > a.seq ? r : a), null)
    const running = () => !!(S.live && S.live.running)
    const manifest = () => (S.full && S.full.manifest) || (S.live && S.live.manifest) || {}
    const defects = () => (S.full && S.full.defects) || (S.live && S.live.defects) || []
    const fixRec = () => S.full && S.full.fix
    const sorted = () => [...defects()].sort((a, b) => ctx.DqaTriage.compare(a, b))
    const numberOf = (() => { let cache = null; let key = ''; return d => { const list = sorted(); const k = list.map(x => x.id).join(); if (k !== key) { cache = new Map(list.map((x, i) => [x.id, i + 1])); key = k } return cache.get(d.id) } })()
    const screens = () => {
      const m = manifest(); const out = (m.recipes || []).map(r => ({ id: r.id, title: r.title || r.id }))
      for (const r of allRows()) if (!out.some(s => s.id === r.screen)) out.push({ id: r.screen, title: r.title || r.screen })
      return out
    }
    const sizes = () => { const m = manifest(); const out = (m.sizes || []).map(s => Array.isArray(s) ? s.slice(0, 2).join('x') : String(s)); for (const r of allRows()) if (!out.includes(r.size)) out.push(r.size); return out }
    const title = sid => (screens().find(s => s.id === sid) || { title: sid }).title
    const info = () => ctx.DqaState.progress(S.live || {})
    // 끝났는지와 실패했는지: 파이프라인 기록이 없는 실행(명령줄 검사)도 있으므로 manifest 상태를 기준으로 본다
    const terminal = () => !!S.live && !running()
    const failure = () => {
      if (!terminal()) return null
      const m = manifest(); const p = S.live.pipeline; const fp = S.full && S.full.fix_pipeline
      if (m.status === 'cancelled') return m.error || '사용자가 검사를 멈췄습니다'
      if (m.status === 'error' || m.exit_code === 2 && !m.summary) return m.error || '검사를 마치지 못했습니다'
      if (!m.summary) return m.error || (p && p.error) || '검사 결과 요약이 없습니다'
      if (p && ['failed', 'cancelled', 'timeout'].includes(p.state)) return p.error || p.message || '검사 파이프라인이 끝나지 않았습니다'
      if (fp && ['failed', 'cancelled', 'timeout'].includes(fp.state)) return fp.error || fp.message || '수정 실행이 끝나지 않았습니다'
      const te = S.full && S.full.task_error; if (te && te.kind === 'fix' && !(fixRec() && fixRec().items)) return te.error || '수정 실행이 끝나지 않았습니다'
      return null
    }
    const fixFailed = () => { const fp = S.full && S.full.fix_pipeline; const te = S.full && S.full.task_error; return !!(fp && ['failed', 'cancelled', 'timeout'].includes(fp.state)) || !!(te && te.kind === 'fix' && !(fixRec() && fixRec().items)) }
    const partial = () => terminal() && ctx.DqaState.incomplete(manifest())

    // 수정 실행 중 지금 고치는 작업(app_plan의 inspecting, replanning)
    const activeTask = () => { const f = fixRec(); const plan = f && f.app_plan; return plan && running() ? (plan.tasks || []).find(t => ['inspecting', 'replanning'].includes(t.status)) : null }
    const fixPhase = () => !!(S.full && (S.full.fix_pipeline && S.full.fix_pipeline.state === 'running' || S.full.job === 'fix'))

    // 결함 하나의 지금 상태
    function stateOf (d) {
      const t = activeTask()
      if (t && (t.target_ids || []).includes(d.id)) return 'fixing'
      if (fixRec() && !fixPhase()) { const v = d.status === 'not_fixed' || !d.status ? 'open' : d.status; return LBL[v] ? v : 'found' }
      return 'found'
    }

    // ── 보는 화면 고르기 ──
    // 따라가기: 가장 최근 측정 행. 끝난 뒤에는 결함이 가장 많은 구현 화면부터. 사용자가 고르면 그 화면과 크기
    function viewKey () {
      const t = activeTask()
      if (S.follow && t) { const d = defects().find(x => x.id === t.representative); const w = d && (d.widths || [])[0]; if (d && w) return { screen: d.screen, size: `${w.w}x${w.h}`, side: 'head', fixing: d } }
      if (S.follow && running()) { const r = latest(); if (r) return { screen: r.screen, size: r.size, side: r.side, row: r } }
      if (S.pick) return { ...S.pick, side: 'head' }
      const ds = defects(); const count = new Map()
      for (const d of ds) for (const w of d.widths || []) { const k = d.screen + '|' + w.w + 'x' + w.h; count.set(k, (count.get(k) || 0) + 1) }
      const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]
      if (best) { const [screen, size] = best[0].split('|'); return { screen, size, side: 'head' } }
      const r = allRows().find(x => x.side === 'head') || latest()
      return r ? { screen: r.screen, size: r.size, side: r.side } : null
    }
    // 그 화면, 크기, 쪽의 행들. 같은 스크롤 단계의 캡처와 상자만 함께 그린다
    function rowsAt (v, step) { return allRows().filter(r => r.screen === v.screen && r.size === v.size && r.side === v.side && (step == null || (r.scroll_step || 1) === step)) }

    // ── 그리기 ──
    function renderTop () {
      const m = manifest(); const steps = R().STEPS.map((label, i) => { const n = i + 1; const inner = `<span class="sn">${n < 3 ? Icon('check') : n}</span>${label}`; return n === 3 ? `<li class="now" aria-current="step">${inner}</li>` : n < 3 ? `<li class="done">${inner}</li>` : n === 4 && terminal() && m.summary && defects().length ? `<li><a href="#/runs/${esc(id)}">${inner}</a></li>` : `<li>${inner}</li>` }).join('<li class="sep" aria-hidden="true"></li>')
      const where = (m.local && m.local.project) || (m.targets && m.targets.head && (m.targets.head.ref || m.targets.head.url)) || ''
      const t = String(m.title || '').replace(/\s*·\s*[^·]+\(작업 중\)$/, '')
      const wide = sizes().some(s => R().isWide(s))
      const act = running() ? `<button class="btn" id="rn-stop" type="button">${Icon('stop')}검사 멈추기</button>` : ''
      const html = `<header class="top"><a class="mark" href="#/" aria-label="DQA 처음 화면">${R().MARK}dqa</a>
        <div class="crumbs" title="${esc(t)}">${Icon(wide ? 'monitor' : 'phone')}<span>${esc(String(where).replace(/^\/Users\/[^/]+/, '~'))}</span><span aria-hidden="true">/</span><b>${esc(t || '새 검사')}</b></div>
        <ol class="steps" aria-label="검사 단계">${steps}</ol><div class="actions">${act}</div></header>`
      const top = $('#rn-top'); if (top.dataset.h !== html) { top.innerHTML = html; top.dataset.h = html; const b = $('#rn-stop'); if (b) b.onclick = () => $('#rn-stopdlg').showModal() }
    }
    function renderHead () {
      const fail = failure(); const inf = info()
      $('#rn-h1').textContent = running() ? (fixPhase() ? '코드를 고치고 다시 재고 있습니다' : '디자인을 검사하고 있습니다') : !S.live ? '검사를 준비하고 있습니다' : manifest().status === 'cancelled' ? '검사를 멈췄습니다' : fail && manifest().summary && fixFailed() ? '코드 수정을 마치지 못했습니다' : fail ? '검사를 마치지 못했습니다' : partial() ? '검사가 일부만 끝났습니다' : '검사가 끝났습니다'
      // 걸린 시간: 진행 중이면 시작부터 지금까지, 끝났으면 마지막 실행 기록의 시각(명령줄 실행은 파이프라인 종료 시각이 없다)
      const ev = (S.live && S.live.events) || []
      const lastSec = ev.reduce((a, e) => Math.max(a, Number(e.sec) || 0), 0)
      // 수정은 검사가 끝나고 한참 뒤에 시작할 수 있으므로 그 사이 대기 시간을 빼고, 검사 시간과 수정 기록의 처음부터 끝까지를 더한다
      const fixSecs = ev.filter(e => e.stage === 'fix' || e.stage === 'pr').map(e => Number(e.sec) || 0)
      const checkSec = Number(manifest().total_sec) || ev.filter(e => e.stage !== 'fix' && e.stage !== 'pr').reduce((a, e) => Math.max(a, Number(e.sec) || 0), 0)
      const fixT0 = Math.min(...ev.filter(e => e.stage === 'fix' || e.stage === 'pr').map(e => Date.parse(e.t)).filter(Number.isFinite))
      // 수정 중에는 검사 시간에 수정 시작부터 지금까지를 더한다(검사와 수정 사이 대기 시간은 빼고, 수정 기록의 sec는 수정 프로세스 기준이다)
      const sec = running() ? (Number.isFinite(fixT0) && checkSec ? checkSec + Math.max(0, (Date.now() - fixT0) / 1000) : inf.elapsed) : (checkSec + (fixSecs.length ? Math.max(...fixSecs) - Math.min(...fixSecs) : 0)) || lastSec || inf.elapsed
      const clock = s => { s = Math.round(s); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }
      $('#rn-clock').textContent = S.live && (running() || sec) ? clock(sec) : ''
      $('#rn-count').textContent = inf.total ? `크기 측정 ${inf.done}/${inf.total}${inf.failed ? `, 실패 ${inf.failed}` : ''}` : running() ? '측정할 크기를 확인하는 중' : ''
      $('#rn-follow').hidden = S.follow || !running()
      const ph = ctx.DqaState.phases(inf, S.full, { autofix: manifest().autofix, running: running() })
      $('#rn-phases').innerHTML = ph.map(p => `<li class="${p.status}"${p.status === 'now' ? ' aria-current="step"' : ''}><span class="bar"><i style="width:${Math.round(p.ratio * 100)}%"></i></span><span class="pl">${p.status === 'done' ? Icon('check') : p.status === 'failed' ? Icon('x') : p.status === 'skipped' ? Icon('dash') : ''}${esc(p.label)}${p.status === 'skipped' ? ' <span class="muted">생략</span>' : p.status === 'failed' ? ' <span class="muted">끝나지 않음</span>' : p.status === 'now' && p.count ? ` <span class="mono">${esc(p.count)}</span>` : ''}</span></li>`).join('')
    }
    function renderDone () {
      const el = $('#rn-done')
      if (!terminal()) { el.innerHTML = ''; return }
      const fail = failure(); const m = manifest(); const ds = defects(); const f = fixRec(); const B = (S.full && S.full.fix_bundle) || { verified: false }
      if (fail) { el.innerHTML = `<div class="done2 muted" role="status"><div><b>${esc(fail)}</b><p>${m.summary && fixFailed() ? `검사 결과(문제 ${ds.length}건)는 그대로 남아 있습니다. 원인을 해결한 뒤 결과 화면에서 수정을 다시 시작하세요.` : `완료한 측정은 남아 있습니다.${m.summary ? ' 결과에서 확인할 수 있습니다.' : ''}`}</p></div>${m.summary && fixFailed() ? '' : '<a class="btn" href="#/new">다시 검사</a>'}${m.summary && ds.length ? `<a class="btn primary" href="#/runs/${esc(id)}">결과 확인</a>` : ''}</div>`; return }
      const cnt = { verified: 0, combined: 0, failed: 0, open: 0, unmeasured: 0 }
      for (const d of ds) { const v = d.status === 'not_fixed' || !d.status ? 'open' : d.status; if (cnt[v] != null) cnt[v]++ }
      const action = cnt.open + cnt.failed
      const parts = f ? [['verified', cnt.verified, '수정 검증됨'], ['combined', cnt.combined, '함께 적용으로 해결'], ['failed', cnt.failed, '수정 실패'], ['open', cnt.open, '수정 안 함'], ['unmeasured', cnt.unmeasured, '측정 안 됨']].filter(x => x[1]) : (cnt.unmeasured ? [['unmeasured', cnt.unmeasured, '측정 안 됨']] : [])
      const JN = f ? R().journeyNote(B, esc, title) : null
      const bundleLine = !f ? (S.full && S.full.fixable && !S.full.fixable.ok ? esc(S.full.fixable.reason) : '아직 코드를 고치지 않았습니다. 결과에서 수정을 시작할 수 있습니다.')
        : B.verified ? (JN ? `검증된 수정을 함께 적용해도 새 결함이나 나빠진 곳은 없었습니다. 다만 ${esc(JN.short)}.` : '검증된 수정을 함께 적용해도 새 결함이나 나빠진 곳이 없었습니다.')
          : `함께 적용 회귀 검증은 끝나지 않았습니다(${esc(B.reason || '묶음 결과 없음')}). 묶음 전체 적용은 할 수 없습니다.`
      const head = f ? `문제 ${ds.length}건을 찾았고, 사람이 볼 것이 ${action}건입니다` : `문제 ${ds.length}건을 찾았습니다`
      el.innerHTML = `<div class="done2"><div><b>${head}</b>${parts.length ? `<p class="parts">${parts.map(([v, n, l]) => `<span><i class="sw ${v}"></i>${l} ${n}</span>`).join('')}</p>` : ''}${partial() ? '<p>일부 화면과 크기를 재지 못했습니다. 재지 못한 범위는 결함 없음으로 판정하지 않습니다.</p>' : ''}<p>${bundleLine}</p></div>${ds.length ? `<a class="btn primary lg" href="#/runs/${esc(id)}" id="rn-toresults">결과 확인${Icon('arrow')}</a>` : `<a class="btn" href="#/new">새 검사</a><a class="btn primary lg" href="/reports/${esc(id)}">최종 보고서${Icon('arrow')}</a>`}</div>`
    }
    function renderStage () {
      const v = viewKey(); const cap = $('#rn-cap'); const shot = $('#rn-shot'); const view = $('#rn-view')
      if (!v) { cap.innerHTML = '<b>화면을 기다리고 있습니다</b>'; shot.innerHTML = `<p class="hint">${running() ? '첫 화면을 여는 중입니다. 측정 기록이 오면 이곳에 실제 화면이 나타납니다.' : '이 검사에는 요소 측정 기록이 없습니다.'}</p>`; return }
      const step = v.row ? (v.row.scroll_step || 1) : Math.min(...rowsAt(v).map(r => r.scroll_step || 1).concat([1]))
      const here = rowsAt(v, step)
      const ref = v.row || here[here.length - 1] || null
      const [vw, vh] = v.size.split('x').map(Number)
      const shots = ((S.full && S.full.shots) || {})[v.side] || {}
      // 수정이 끝났으면 묶음 검증에서 다시 찍은 고친 화면(fix/comparison.json의 frames)을 보여 준다. 결과 화면과 같은 기록
      const frames = (!running() && S.full && S.full.fix_comparison && S.full.fix_comparison.frames) || []
      const sy = ref ? (ref.scroll_y || 0) : 0
      const frame = frames.find(x => x.screen === v.screen && x.size === v.size && (x.scroll_y || 0) === sy) || frames.find(x => x.screen === v.screen && x.size === v.size)
      const fixedSrc = frame && frame.after
      const src = fixedSrc || (ref && ref.shot) || ((((shots[v.screen] || {})[v.size]) || [])[0] || {}).shot || (v.fixing && (v.fixing.widths || [])[0] && (v.fixing.widths[0].clean || v.fixing.widths[0].shot)) || null
      // 세로형 모바일은 원본을 옆에 나란히 둔다(결과 화면의 3단과 같은 순서: Figma 시안, 이전 코드 또는 수정 전, 지금 화면).
      // 넓은 데스크톱은 한 장만 크게. 원본 기록이 없는 칸은 만들지 않는다
      const refs = []
      if (!R().isWide(v.size)) {
        const des = (manifest().design || {})[v.screen]
        if (des && des.png) refs.push({ label: (des.figma ? 'Figma 시안' : '시안') + (des.base && des.base !== v.size ? ` (${sizeLabel(des.base)} 기준)` : ''), src: des.png })
        if (fixedSrc && frame.before) refs.push({ label: '수정 전', src: frame.before })
        else if (v.side === 'head') {
          const b = allRows().filter(r => r.side === 'base' && r.screen === v.screen && r.size === v.size && (r.scroll_step || 1) === step && r.shot).pop()
          const bs = (b && b.shot) || (((((S.full && S.full.shots) || {}).base || {})[v.screen] || {})[v.size] || [])[0]?.shot
          if (bs) refs.push({ label: '이전 코드', src: bs })
        }
      }
      const n = refs.length + 1; const gap = 20; const capH = refs.length ? 24 : 0
      const sc = Math.min((view.clientWidth - 48 - gap * (n - 1)) / (vw * n), (view.clientHeight - 40 - capH) / vh, 1.4)
      const w = Math.round(vw * sc), h = Math.round(vh * sc)
      const mainLabel = fixedSrc ? '고친 화면' : v.fixing ? '수정 전 화면' : v.side === 'base' ? '이전 코드(측정 중)' : running() ? '지금 화면(측정 중)' : '구현 화면'
      const idx = screens().findIndex(s => s.id === v.screen) + 1
      const pc = b => b && { l: b.left / vw * 100, t: b.top / vh * 100, w: Math.max(b.width, 2) / vw * 100, h: Math.max(b.height, 2) / vh * 100 }
      // 측정 상자: 지금 재는 요소(따라가기 중일 때만), 수정 중이면 그 결함의 요소
      let box = ''
      if (v.row && running() && v.row.element && v.row.element.box) { const r = pc(v.row.element.box); box = `<div class="mbox" style="left:${r.l}%;top:${r.t}%;width:${r.w}%;height:${r.h}%"><span>${esc(v.row.status === 'checking' ? PHASE_NAME[v.row.phase] || '측정 중' : '확인함')}</span></div>` }
      // 핀: 이 화면, 크기, 스크롤 단계에서 차이가 나온 요소. 같은 요소의 결함 번호를 붙인다
      const seen = new Set(); const ds = defects()
      const pins = here.filter(r => (r.findings || []).length && r.element && r.element.box).map(r => {
        const d = ds.find(x => x.screen === r.screen && (r.findings || []).some(fd => fd.rule === x.rule) && ((x.fps || []).includes(r.element.fp) || (x.elements || []).some(e => e.path === r.element.path)))
        const k = d ? d.id : r.element.fp; if (seen.has(k)) return ''; seen.add(k)
        if (v.fixing && d && d.id === v.fixing.id) { const q = pc(r.element.box); box = `<div class="mbox fix" style="left:${q.l}%;top:${q.t}%;width:${q.w}%;height:${q.h}%"><span>수정 중</span></div>` }
        const st = d ? stateOf(d) : 'found'; const b = (frame && d && ((frame.after_targets || {})[d.id] || (frame.before_targets || {})[d.id])) || r.element.box
        // 화면 밖으로 넘친 요소(넘침 결함)도 핀은 캡처 안쪽 가장자리에 둔다
        const px = Math.min(Math.max(b.left + b.width, 0), vw) / vw * 100; const py = Math.min(Math.max(b.top, 0), vh) / vh * 100
        return `<span class="pin2 ${st}" style="left:calc(${px}% - ${px > 97 ? 18 : 6}px);top:calc(${py}% - ${py < 2 ? 0 : 8}px)" title="${esc(d ? ctx.DqaTriage.title(d) : (r.findings[0].text || ''))}">${d ? numberOf(d) : '!'}</span>`
      }).join('')
      cap.innerHTML = `<b>${esc(title(v.screen))}</b><span class="mono">${esc(sizeLabel(v.size))}</span>${refs.length ? '' : `<span>${esc(mainLabel)}</span>`}${ref && ref.scroll_y ? `<span class="mono">스크롤 ${ref.scroll_y}px</span>` : ''}<span class="r">화면 ${idx || '?'}/${screens().length}</span>`
      const key = `${src}|${w}x${h}|${refs.map(r => r.src).join()}`
      const main = src ? `<div class="s2-img" style="width:${w}px;height:${h}px"><img src="${esc(file(id, src))}" alt="${esc(title(v.screen))} ${esc(sizeLabel(v.size))} ${esc(mainLabel)}" draggable="false"><div class="ovl" id="rn-ovl"></div></div>` : `<div class="s2-img empty" style="width:${w}px;height:${h}px"><p class="hint">이 화면과 크기의 캡처가 아직 없습니다.</p><div class="ovl" id="rn-ovl"></div></div>`
      const board = (label, inner, cls) => `<figure class="s2-board${cls ? ' ' + cls : ''}"><figcaption>${esc(label)}</figcaption>${inner}</figure>`
      if (shot.dataset.k !== key) { shot.dataset.k = key; shot.innerHTML = refs.length ? refs.map(r => board(r.label, `<div class="s2-img ref" style="width:${w}px;height:${h}px"><img src="${esc(file(id, r.src))}" alt="${esc(title(v.screen))} ${esc(r.label)}" draggable="false"></div>`)).join('') + board(mainLabel, main, 'cur') : main }
      $('#rn-ovl').innerHTML = box + pins
    }
    function renderStrip () {
      const tasks = info().tasks.filter(t => t.side === 'head')
      const v = viewKey()
      const list = tasks.length ? tasks : screens().flatMap(s => sizes().map(z => ({ screen: s.id, title: s.title, size: z, status: 'pending' })))
      const html = list.map(t => {
        const cur = v && v.screen === t.screen && v.size === t.size
        const st = t.status === 'failed' ? 'fail' : t.status === 'done' ? 'done' : t.status === 'running' ? 'run' : ''
        return `<li class="${st}${cur ? ' now' : ''}"><button type="button" data-pick="${esc(t.screen)}|${esc(t.size)}"${cur ? ' aria-current="true"' : ''} aria-label="${esc(t.title || title(t.screen))} ${esc(sizeLabel(t.size))}, ${t.status === 'done' ? '측정 끝남' : t.status === 'failed' ? '측정 실패' : t.status === 'running' ? '측정 중' : '대기'}">${st === 'done' ? Icon('check') : st === 'fail' ? Icon('x') : ''}${esc(t.title || title(t.screen))} <span class="mono">${esc(String(t.size).split('x')[0])}</span></button></li>`
      }).join('')
      const el = $('#rn-strip'); if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html }
    }
    function renderSide () {
      const inf = info(); const v = viewKey(); const ds = sorted(); const t = activeTask()
      const r = latest()
      const measuring = ['measure', 'design', 'interact'].includes((((S.live && S.live.progress) || {}).phase) || 'measure')
      const stageNow = STAGES.find(([k]) => (((S.live && S.live.progress) || {}).stages || {})[k]?.status === 'running')
      $('#rn-now').innerHTML = !S.live ? '연결하는 중' : running() && !t && !measuring && stageNow ? esc(stageNow[1]) : running() ? (t ? `코드 수정 · ${esc(title((defects().find(x => x.id === t.representative) || {}).screen || ''))}` : r ? `${esc(PHASE_NAME[r.phase] ? { measure: '화면 재기', design: '시안 비교', interact: '눌러 보기' }[r.phase] : '검사')} · ${esc(title(r.screen))} <span class="mono">${esc(sizeLabel(r.size))}</span>` : esc(inf.message)) : failure() ? '끝나지 않음' : '검사 끝남'
      $('#rn-foundN').textContent = ds.length
      $('#rn-foundT').textContent = S.live && S.live.provisional && running() ? '건 발견(측정 중, 묶기 전)' : '건 발견'
      // 세부 작업: 엔진 단계 그대로. 생략한 단계는 빼고, 수정 실행이 있으면 수정과 묶음 검증을 더한다
      const all = ((S.live && S.live.progress) || {}).stages || {}
      const items = STAGES.filter(([k]) => all[k] && all[k].status !== 'skipped').map(([k, label]) => {
        let st = all[k].status; if (!running() && st === 'running') st = 'incomplete'
        const count = k === 'measure' && inf.total ? ` ${inf.done}/${inf.total}` : ''
        const msg = all[k].message && all[k].message !== k ? all[k].message : ''
        return { st, label: label + count, em: st === 'running' ? msg : st === 'failed' || st === 'incomplete' ? msg : '' }
      })
      const f = fixRec(); const fp = S.full && S.full.fix_pipeline
      if (f || fp) {
        const plan = f && f.app_plan; const tasks = (plan && plan.tasks) || []
        const doneN = tasks.filter(x => !['pending', 'inspecting', 'replanning', 'running'].includes(x.status)).length
        const fixRunning = running() && fixPhase() && !(f && f.combined)
        items.push({ st: fixRunning ? 'running' : f && f.items ? 'done' : fp && fp.state === 'failed' ? 'failed' : 'pending', label: `수정안 만들고 하나씩 다시 재기${tasks.length ? ` ${doneN}/${tasks.length}` : ''}`, em: fixRunning && t ? `${ctx.DqaTriage.title(defects().find(x => x.id === t.representative) || { rule: '', labels: [] })}` : '' })
        const cmp = S.full.fix_comparison; const B = S.full.fix_bundle || {}
        items.push(cmp ? (B.verified ? { st: 'done', label: '함께 적용 회귀 검증' } : { st: 'unfin', label: '함께 적용 회귀 검증 끝나지 않음', em: B.reason || '' }) : { st: running() && f && f.items ? 'running' : 'pending', label: '함께 적용 회귀 검증' })
      }
      $('#rn-tasks').innerHTML = items.length ? items.map(x => {
        const cls = x.st === 'done' ? 'done' : x.st === 'running' ? 'now' : x.st === 'unfin' || x.st === 'failed' || x.st === 'incomplete' ? 'unfin' : ''
        return `<li class="${cls}"><span class="tk">${cls === 'done' ? Icon('check') : cls === 'now' ? '<i class="spin" aria-hidden="true"></i>' : cls === 'unfin' ? Icon('dash') : ''}</span><span>${esc(x.label)}${cls === 'done' ? ' 완료' : cls === 'unfin' && x.st !== 'unfin' ? ' 끝나지 않음' : ''}${x.em ? `<em>${esc(x.em)}</em>` : ''}</span></li>`
      }).join('') : `<li><span class="tk"></span><span>${esc(inf.message)}</span></li>`
      // 발견한 문제
      const fl = $('#rn-flist')
      const html = ds.length ? ds.map(d => { const st = stateOf(d); const w = (d.widths || [])[0]; return `<li><button type="button" data-goto="${esc(d.id)}"><span class="fd ${st}" aria-hidden="true"></span><span class="ft"><b>#${numberOf(d)} ${esc(ctx.DqaTriage.title(d))}</b><span>${esc(title(d.screen))}${w ? `, ${esc(sizeLabel(w.w + 'x' + w.h))}` : ''}, ${esc(ctx.DqaTriage.fact(d))}</span></span><span class="fs ${st}">${LBL[st]}</span></button></li>` }).join('')
        : `<li class="empty">${running() ? '아직 발견한 문제가 없습니다. 측정이 끝난 범위부터 나타납니다.' : '검사한 범위에서 발견한 문제가 없습니다.'}</li>`
      if (fl.dataset.h !== html) { fl.innerHTML = html; fl.dataset.h = html }
      // 상세 기록: 화면, 크기별 발견 수와 엔진 실행 기록
      const sz = sizes(); const sc = screens()
      const cells = `<table><thead><tr><th></th>${sz.map(z => `<th class="mono">${esc(sizeLabel(z))}</th>`).join('')}</tr></thead><tbody>${sc.map(s => `<tr><th>${esc(s.title)}</th>${sz.map(z => { const task = inf.tasks.find(t => t.side === 'head' && t.screen === s.id && t.size === z); const n = ds.filter(d => d.screen === s.id && (d.widths || []).some(w => `${w.w}x${w.h}` === z)).length; return `<td>${task && task.status === 'failed' ? '측정 실패' : n ? n + '건' : task && task.status === 'done' ? '없음' : '—'}</td>` }).join('')}</tr>`).join('')}</tbody></table>`
      if ($('#rn-cells').dataset.h !== cells) { $('#rn-cells').innerHTML = cells; $('#rn-cells').dataset.h = cells }
      const ev = ((S.live && S.live.events) || []).filter(e => e.msg)
      const log = ev.slice(-200).reverse().map(e => `<li><time>${esc(Math.round(e.sec || 0))}초</time><span>${esc(e.msg)}</span></li>`).join('')
      if ($('#rn-log').dataset.h !== log) { $('#rn-log').innerHTML = log; $('#rn-log').dataset.h = log }
    }
    function render () {
      if (S.closed || location.hash !== hash) return
      renderTop(); renderHead(); renderDone(); renderStage(); renderStrip(); renderSide()
    }
    const schedule = () => { if (scheduled || S.closed) return; scheduled = true; requestAnimationFrame(() => { scheduled = false; render() }) }

    // ── 연결 ──
    function openStream () {
      stream = new EventSource(`/api/runs/${encodeURIComponent(id)}/inspection-stream`)
      const take = r => { if (!r || !r.id) return; const old = rows.get(r.id); if (old && old.seq >= r.seq) return; rows.set(r.id, r); schedule() }
      stream.addEventListener('snapshot', e => { for (const r of JSON.parse(e.data).items || []) take(r) })
      stream.addEventListener('inspect', e => take(JSON.parse(e.data)))
      // 서버가 띄운 작업이 아니면 스트림은 처음 기록만 주고 끝난다. 아직 진행 중이면 잠시 뒤 다시 연다(그동안 쌓인 행이 snapshot으로 온다)
      stream.addEventListener('complete', () => { stream.close(); if (!S.closed && (!S.live || running())) setTimeout(() => { if (!S.closed && location.hash === hash) openStream() }, 1500) })
    }
    // 끝난 뒤 한 번 전체 측정 행을 읽어 빠진 행을 채운다
    async function finalRows () { try { const j = await api(`/api/runs/${encodeURIComponent(id)}/inspections`); for (const r of j.items || []) { if (r && r.id && !(rows.get(r.id) && rows.get(r.id).seq >= r.seq)) rows.set(r.id, r) } schedule() } catch (e) {} }
    async function tick () {
      if (inFlight || S.closed || location.hash !== hash) return
      inFlight = true
      try {
        S.live = await api(`/api/runs/${id}/live`)
        // 끝났거나 검사 뒤 수정 단계면 엔진 상태가 붙은 전체 기록을 함께 읽는다(수정 중에는 3초마다)
        const needFull = !S.live.running || (S.live.manifest && S.live.manifest.summary)
        if (needFull && (!S.live.running ? !S.full || S.full.running !== false || Date.now() - lastFull > 3000 : Date.now() - lastFull > 3000)) { S.full = await api(`/api/runs/${id}`); S.full.running = S.live.running; lastFull = Date.now() }
        if (!S.live.running && S.full) { clearInterval(timer); timer = null; if (stream) stream.close(); finalRows() }
        render()
      } catch (e) { const el = $('#rn-count'); if (el) el.textContent = '연결이 잠시 끊겼습니다. 다시 연결하고 있습니다.' } finally { inFlight = false }
    }
    root.onclick = e => {
      const p = e.target.closest('[data-pick]'); if (p) { const [screen, size] = p.dataset.pick.split('|'); S.pick = { screen, size }; S.follow = false; render(); return }
      const g = e.target.closest('[data-goto]'); if (g) { const d = defects().find(x => x.id === g.dataset.goto); const w = d && (d.widths || [])[0]; if (w) { S.pick = { screen: d.screen, size: `${w.w}x${w.h}` }; S.follow = false; render() } return }
      if (e.target.closest('#rn-follow')) { S.follow = true; S.pick = null; render() }
    }
    $('#rn-stopdlg').addEventListener('close', async () => {
      if ($('#rn-stopdlg').returnValue !== 'stop') return
      try { await api('/api/stop', { run_id: id }); toast('검사를 멈추도록 요청했습니다') } catch (err) { toast(err.message) }
    })
    openStream()
    timer = setInterval(tick, 1000); tick()
    let rt; window.onresize = () => { clearTimeout(rt); rt = setTimeout(() => { const s = $('#rn-shot'); if (s) s.dataset.k = ''; schedule() }, 120) }
    return { close () { S.closed = true; clearInterval(timer); if (stream) stream.close() } }
  }
  return { mount }
})()
