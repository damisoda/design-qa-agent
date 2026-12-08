// 결과 확인 화면. 최종 프로토타입(prototypes/ui-redesign-final/results.html)의 구조를 실제 실행 기록으로 그린다.
// 판정은 서버가 엔진 기록으로 정한 d.status만 쓴다. 캡처와 상자는 수정 비교(fix/comparison.json)와 측정 기록에서 가져온다.
window.DqaResults = (() => {
  const VI = { verified: 'check', combined: 'layers', failed: 'x', open: 'decide', unmeasured: 'dash', none: 'dash' }
  const RANK = { open: 0, failed: 1, unmeasured: 2, combined: 3, verified: 4 }
  const STEPS = ['프로젝트 연결', '화면 확인', '검사 진행', '결과 확인', '변경 승인']
  const MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5" fill="none" stroke="#0E1318" stroke-width="2.2" stroke-linecap="round"/><rect x="8" y="8" width="8" height="8" rx="1.5" fill="#2340EE"/></svg>'
  const ST = {}
  let C = null // 화면 상태(현재 실행)

  const fmt = (metric, v) => v == null || v === '' ? '—' : /contrast_x100$/.test(metric || '') ? `${(Number(v) / 100).toFixed(2)}:1` : metric === 'lines' ? `${v}줄` : metric === 'height_ratio' ? `${v}배` : /_pct$/.test(metric || '') ? `${v}%` : /px$|^$|undefined/.test(String(metric)) || !metric ? `${v}px` : `${v}`
  const basis = (w) => { const m = String(w.text || '').match(/기준\s*\(?\s*([^)\s,]+)/); return m ? m[1] : '—' }
  const sizeKey = (s) => Array.isArray(s) ? s.slice(0, 2).join('x') : String(s)
  const sizeLabel = (s) => String(s).replace('x', '×')

  function model (j, acc, ctx) {
    const m = j.manifest
    const accepted = d => acc.some(a => a.screen === d.screen && a.rule === d.rule && (a.fps || []).some(f => (d.fps || []).includes(f)))
    const sorted = [...j.defects].sort((a, b) => ctx.DqaTriage.compare(a, b))
    const recipes = (m.recipes || []).map(r => ({ id: r.id, title: r.title || r.id }))
    const screens = recipes.filter(r => sorted.some(d => d.screen === r.id))
    for (const d of sorted) if (!screens.some(s => s.id === d.screen)) screens.push({ id: d.screen, title: d.screen })
    const defects = sorted.map((d, i) => {
      const verdict = d.status === 'not_fixed' || !d.status ? 'open' : d.status
      return { ...d, n: i + 1, verdict, accepted: accepted(d), title: ctx.DqaTriage.title(d), elName: (d.labels || []).slice(0, 2).join(', ') || d.rule_name || d.rule, sizes: (d.widths || []).map(w => `${w.w}x${w.h}`) }
    })
    const counts = { open: 0, failed: 0, verified: 0, combined: 0, unmeasured: 0 }
    for (const d of defects) counts[d.verdict] = (counts[d.verdict] || 0) + 1
    return { j, m, screens, defects, counts, sizes: (m.sizes || []).map(sizeKey), cmp: j.fix_comparison, fix: j.fix, bundle: j.fix_bundle || { verified: false, reason: null } }
  }
  const VL = (v) => ({ verified: '수정 검증됨', combined: '함께 적용으로 해결', failed: '수정 실패', open: C.D.fix ? '수정 안 함' : '확인 필요', unmeasured: '측정 안 됨', none: '해당 없음' }[v])
  const vd = (v) => `<span class="vd ${v}">${Icon(VI[v])}${VL(v)}</span>`
  const TAB = { action: ['조치 필요', d => d.verdict === 'open' || d.verdict === 'failed'], verified: ['해결됨', d => d.verdict === 'verified' || d.verdict === 'combined'], unmeasured: ['측정 안 됨', d => d.verdict === 'unmeasured'], all: ['전체', () => true] }
  const $ = (s) => C.root.querySelector(s)
  const $$ = (s) => [...C.root.querySelectorAll(s)]
  const esc = (s) => C.ctx.esc(s)
  const byId = (id) => C.D.defects.find(d => d.id === id)
  const scr = (id) => C.D.screens.find(s => s.id === id) || { id, title: id }
  const fixItem = (d) => { const items = (C.D.fix && C.D.fix.items) || []; return items.find(x => x.defect_id === d.id || (x.target_ids || []).includes(d.id)) || items.find(x => x.verified != null && (((x.attempts || [])[x.verified] || {}).fixed || []).includes(d.id)) }
  // 시안 출처 이름: Figma에서 가져온 시안만 'Figma', 아티팩트 등은 그냥 '시안'
  const isFigma = () => Object.values((C.D.m && C.D.m.design) || {}).some(x => x && x.figma)
  const desName = () => isFigma() ? 'Figma 시안' : '시안'
  const widthAt = (d, size) => (d.widths || []).find(w => `${w.w}x${w.h}` === size)

  // 수정 뒤 값: 묶음 적용 뒤 다시 잰 목록(fixes.json combined.after)에 남아 있으면 그 값, 없으면 사라진 것
  function afterValue (d, size) {
    const w = widthAt(d, size); if (!w) return '—'
    if (d.verdict === 'unmeasured') return '재지 못함'
    if (d.verdict === 'open') return C.D.fix ? '고치지 않음' : '—'
    const c = C.D.fix && C.D.fix.combined
    const hit = c && (c.after || []).find(x => x.id === d.id)
    const val = hit && (hit.widths || []).find(s => s.startsWith(size + ':'))
    if (val) return fmt(w.metric, val.split(':')[1])
    if (d.verdict === 'verified') return '기준 통과'
    if (d.verdict === 'combined') return '함께 적용 뒤 사라짐'
    return C.D.bundle.verified ? '사라짐' : '다시 잰 값 없음'
  }
  function visible () {
    const qq = C.st.q.trim().toLowerCase()
    return C.D.defects.filter(TAB[C.st.tab][1]).filter(d => !qq || [d.title, d.elName, d.rule, d.rule_name, scr(d.screen).title].join(' ').toLowerCase().includes(qq))
  }
  // 한 화면, 한 크기의 캡처와 상자. 수정 비교 프레임이 있으면 그것을, 없으면 검사 캡처를 쓴다
  function frameFor (screen, size) {
    const d = byId(C.st.sel)
    const w = d && d.screen === screen ? widthAt(d, size) : null
    const sy = w ? (w.scroll_y || 0) : 0
    const frames = (C.D.cmp && C.D.cmp.frames) || []
    const f = frames.find(x => x.screen === screen && x.size === size && (x.scroll_y || 0) === sy) || frames.find(x => x.screen === screen && x.size === size)
    const steps = (((C.D.j.shots || {}).head || {})[screen] || {})[size] || []
    const head = w ? (w.clean || (steps[w.step || 0] || {}).shot) : (steps[0] || {}).shot
    const des = C.D.m.design && C.D.m.design[screen] && C.D.m.design[screen].png ? C.D.m.design[screen] : null
    return { before: (f && f.before) || head || null, after: (f && f.after) || null, figma: des ? des.png : null, figmaSame: des ? sizeKey(des.base) === size : false, bt: (f && f.before_targets) || {}, at: (f && f.after_targets) || {} }
  }

  function renderTop () {
    const m = C.D.m; const id = C.id
    const steps = STEPS.map((label, i) => { const n = i + 1; const inner = `<span class="sn">${n < 4 ? Icon('check') : n}</span>${label}`; return n === 4 ? `<li class="now" aria-current="step">${inner}</li>` : n === 3 ? `<li class="done"><a href="#/runs/${esc(id)}/inspect">${inner}</a></li>` : n < 4 ? `<li class="done">${inner}</li>` : C.D.fix ? `<li><a href="#/runs/${esc(id)}/fix">${inner}</a></li>` : `<li>${inner}</li>` }).join('<li class="sep" aria-hidden="true"></li>')
    const where = (m.local && m.local.project) || (m.targets && m.targets.head && (m.targets.head.ref || m.targets.head.url)) || ''
    const title = String(m.title || '').replace(/\s*·\s*[^·]+\(작업 중\)$/, '')
    $('#rs-top').innerHTML = `<header class="top"><a class="mark" href="#/" aria-label="DQA 처음 화면">${MARK}dqa</a>
      <div class="crumbs" title="${esc(title)}">${Icon((m.sizes || [])[0] && (m.sizes[0][0] || 0) > 1000 ? 'monitor' : 'phone')}<span>${esc(where.replace(/^\/Users\/[^/]+/, '~'))}</span><span aria-hidden="true">/</span><b>${esc(title)}</b></div>
      <ol class="steps" aria-label="검사 단계">${steps}</ol>
      <div class="actions"><a class="btn ghost" href="/reports/${esc(id)}">최종 보고서</a><a class="btn ghost" href="#/runs/${esc(id)}/inspect">요소 검사 기록</a>${C.D.fix ? `<a class="btn primary" href="#/runs/${esc(id)}/fix">${Icon('check')}변경사항 검토</a>` : !C.ctx.DqaState.incomplete(m) && (C.D.j.fixable ? C.D.j.fixable.ok : true) && !C.D.j.running && C.D.defects.length ? `<button class="btn primary" type="button" data-fixall="1" title="규칙 수정안만 적용하고 검증합니다. 모델 수정은 결함을 골라 다시 고치기로 실행합니다">${Icon('sparkle')}모두 고치고 검증</button>` : ''}</div></header>`
  }
  // 묶음 회귀검증에서 확인하지 못한 사용자 흐름(검사 환경 탓으로 수정 전부터 실패해 회귀 판정에서 뺀 것).
  // '회귀 실패 없음'과 '모든 흐름을 검증함'을 구분해 보여 준다. 근거는 fix_bundle.journeys(core/defect-status.js)
  function journeyNote (B, esc, scrTitle) {
    const J = B && B.journeys; if (!J || !J.environment.length) return null
    const items = J.environment.map(e => `${scrTitle(e.screen)}, ${e.id}, ${sizeLabel(e.size)}${e.step != null ? `, ${e.step}단계` : ''}${e.calls.length ? `, 응답 없는 요청 ${e.calls.join(' ')}` : ''}`)
    return {
      title: B.verified ? '회귀 실패 없음, 사용자 흐름 일부 확인 못 함' : '사용자 흐름 일부 확인 못 함',
      short: `사용자 흐름 ${J.total}개 중 ${J.passed}개 통과, ${J.environment.length}개는 검사 환경 탓에 확인 못 함`,
      text: `아래 흐름은 수정 전부터 같은 단계에서 실패해 회귀 판정에서 뺐습니다. 수정 때문에 깨지지 않았다는 뜻일 뿐, 정상 동작을 확인한 것은 아닙니다. 데이터 요청 대역을 넣거나 실제 환경에서 다시 확인해야 합니다.`,
      list: items.map(esc)
    }
  }
  function renderSum () {
    const Cn = C.D.counts, B = C.D.bundle, m = C.D.m
    const JN = C.D.fix ? journeyNote(B, esc, id => scr(id).title) : null
    const btn = (k, cls, n, label, sub, ic) => `<button class="cnt ${cls}" data-tab="${k}" aria-pressed="${C.st.tab === k}" aria-label="${label} ${n}건, 목록에서 보기"><b>${n}</b><span>${Icon(ic)}${label}</span><em>${sub}</em></button>`
    const fails = (m.failures || []).length
    const combos = C.D.screens.length * C.D.sizes.length
    const bundle = !C.D.fix ? `<div class="info"><b>${Icon('layers')}수정하지 않은 검사</b><span>코드 수정과 다시 재기를 하지 않았습니다</span><span>${C.D.j.fixable && !C.D.j.fixable.ok ? esc(C.D.j.fixable.reason || '') : '결과에서 수정을 시작할 수 있습니다'}</span></div>`
      : B.verified ? `<div class="info pass${JN ? ' partial' : ''}"><b>${Icon(JN ? 'dash' : 'shield')}${JN ? esc(JN.title) : '함께 적용 회귀 검증 통과'}</b><span>검증된 수정 ${C.D.fix.combined.fixed_count || 0}건을 함께 적용한 사본을 다시 봄</span><span>새로 생긴 결함 ${(C.D.fix.combined.regress || []).length}건${JN ? `, ${esc(JN.short)}` : ''}</span></div>`
        : `<div class="info unfin"><b>${Icon('dash')}함께 적용 회귀 검증 끝나지 않음</b><span title="${esc(B.reason || '')}">${esc(B.reason || '묶음 결과가 없습니다')}</span><span>묶음 전체 적용은 할 수 없음</span></div>`
    const started = m.started_at ? new Date(m.started_at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
    const total = m.pipeline && m.pipeline.total_sec != null ? m.pipeline.total_sec : m.total_sec
    const model = m.llm && m.llm.mode !== 'off' ? (m.llm.model || '문제 설명 모델 사용') : '문제 설명 모델 안 씀'
    $('#rs-sum').innerHTML = `<div class="grp">
      ${btn('action', 'action', Cn.open + Cn.failed, '조치 필요', `${VL('open')} ${Cn.open}, 수정 실패 ${Cn.failed}`, 'decide')}
      ${btn('verified', 'verified', Cn.verified + Cn.combined, '해결됨', Cn.combined ? `개별 검증 ${Cn.verified}, 함께 적용 ${Cn.combined}` : '다시 재기 통과', 'check')}
      ${btn('unmeasured', 'unmeasured', Cn.unmeasured, '측정 안 됨', '통과로 세지 않음', 'dash')}</div>
      <div class="info"><b>${Icon('target')}측정 범위</b><span>화면 ${C.D.screens.length}개 × 크기 ${C.D.sizes.length}개 = ${combos}조합${fails ? `, 측정 실패 ${fails}건` : ''}</span><span>${C.ctx.DqaState.incomplete(m) ? '일부 미측정, 결함 없음을 확정하지 않음' : '모든 조합 측정 완료'}</span></div>
      ${bundle}<div class="fill"></div>
      <div class="info" style="border-right:0"><b>${Icon('run')}${esc(started)}</b><span>${total != null ? esc(C.ctx.dur(total)) + ', ' : ''}${esc(model)}</span></div>
      ${JN ? `<div class="envnote" role="note"><b>${esc(JN.short)}.</b> ${esc(JN.text)}<ul>${JN.list.map(x => `<li>${x}</li>`).join('')}</ul></div>` : ''}`
    $('#rs-sum').classList.toggle('hasenv', !!JN)
  }
  function renderTabs () {
    $('#qtabs').innerHTML = Object.entries(TAB).map(([k, [l, f]]) => `<button role="tab" class="${k}" data-tab="${k}" aria-selected="${C.st.tab === k}">${l}<span class="n">${C.D.defects.filter(f).length}</span></button>`).join('')
    $('#qnote').textContent = C.st.tab === 'action' ? (C.D.fix ? '모델이 고치지 않았거나, 고쳤지만 다시 잰 값이 기준에 못 미친 것입니다.' : '수정을 시도하기 전입니다. 측정으로 찾은 문제입니다.') : C.st.tab === 'unmeasured' ? '재지 못한 값은 통과도 실패도 아닙니다. 다시 재야 판정할 수 있습니다.' : C.st.tab === 'verified' ? '다시 재어 기준을 넘은 수정입니다. 함께 적용으로만 해결된 것은 따로 표시합니다.' : '이 검사에서 찾은 모든 결함입니다.'
  }
  function thumb (d) {
    const w = widthAt(d, C.st.size) || (d.widths || [])[0]
    const src = w && (w.crop || null)
    return src ? `<span class="crop" style="width:40px;height:40px" aria-hidden="true"><img src="${esc(C.ctx.file(C.id, src))}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block"></span>` : `<span class="crop" style="width:40px;height:40px" aria-hidden="true"></span>`
  }
  function renderQueue () {
    const vis = visible()
    if (!vis.length) { $('#qlist').innerHTML = C.st.tab === 'action' && !C.st.q ? `<div class="qempty">조치할 결함이 없습니다.${C.D.fix ? `<br><a class="btn primary" href="#/runs/${esc(C.id)}/fix">변경사항 검토로</a>` : ''}</div>` : '<div class="qempty">맞는 결함이 없습니다. 검색어를 바꿔 보세요.</div>'; return }
    $('#qlist').innerHTML = C.D.screens.map(s => {
      const list = vis.filter(d => d.screen === s.id).sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || a.n - b.n)
      if (!list.length) return ''
      const open = C.st.open[s.id] !== false
      return `<div class="qgroup"><button class="gh" aria-expanded="${open}" data-g="${esc(s.id)}">${Icon('chevron')}${esc(s.title)}<span class="n">${list.length}</span></button>
        <div ${open ? '' : 'hidden'}>${list.map(d => `<button class="qrow${d.accepted ? ' decided' : ''}" data-id="${esc(d.id)}" aria-current="${d.id === C.st.sel}">${thumb(d)}
          <span style="min-width:0"><span class="t">${esc(d.title)}</span><span class="m">#${d.n} ${esc(d.rule)}${d.accepted ? ', 의도한 차이' : ''}</span></span>
          <span class="s ${d.verdict}" title="${VL(d.verdict)}">${Icon(VI[d.verdict])}<span class="sr" hidden>${VL(d.verdict)}</span></span></button>`).join('')}</div></div>`
    }).join('')
  }
  function renderBar () {
    const cnt = id => visible().filter(d => d.screen === id).length
    $('#tabs').innerHTML = C.D.screens.map(s => `<button role="tab" data-s="${esc(s.id)}" aria-selected="${C.st.screen === s.id}">${esc(s.title)}<span class="n">${cnt(s.id)}</span></button>`).join('')
    requestAnimationFrame(() => { const t = $('#tabs [aria-selected="true"]'); if (t) { const bar = $('#tabs'); const br = bar.getBoundingClientRect(), tr = t.getBoundingClientRect(); if (tr.left < br.left || tr.right > br.right) bar.scrollLeft += tr.left - br.left - 8 } })
    $('#sizes').innerHTML = C.D.sizes.map(z => `<button data-z="${esc(z)}" aria-pressed="${C.st.size === z}" class="mono">${esc(sizeLabel(z))}</button>`).join('')
    syncView()
    $('#views').innerHTML = [['three', 'columns', '3단'], ['onion', 'onion', '겹쳐 보기'], ['wipe', 'split', '슬라이더']].map(([k, ic, l]) => `<button data-v="${k}" aria-pressed="${C.st.view === k}">${Icon(ic)}${l}</button>`).join('')
    $('#pins').innerHTML = [['focus', 'target', '흐리게'], ['hide', 'eyeoff', '숨기기'], ['all', 'eye', '모두']].map(([k, ic, l]) => `<button data-p="${k}" aria-pressed="${C.st.pins === k}" title="선택하지 않은 핀을 ${l === '모두' ? '모두 보이기' : l}">${Icon(ic)}${l}</button>`).join('')
    $('#zoom').innerHTML = Icon('zoom') + '확대'; $('#zoom').setAttribute('aria-pressed', C.st.zoom)
  }

  // 무대: 실제 캡처. 상자는 측정 좌표(뷰포트 CSS px)를 백분율로 바꿔 얹는다
  function img (src, alt) { return src ? `<img src="${esc(C.ctx.file(C.id, src))}" alt="${esc(alt)}" draggable="false">` : '' }
  // 기본 비교 방식: 세로형(모바일) 화면은 3단, 넓은 화면(데스크톱 웹)은 슬라이더. 슬라이더로 비교할 두 캡처가 없으면 3단.
  // 사용자가 직접 고른 방식(viewByUser)은 화면과 크기를 바꿔도 그대로 둔다
  const isWide = size => { const [w, h] = String(size || '').split('x').map(Number); return !!w && (w >= 1024 || (h > 0 && w / h >= 1.2)) }
  function autoView (screen, size) {
    if (!isWide(size)) return 'three'
    const F = frameFor(screen, size)
    return (F.after && (F.before || F.figma)) || (F.figma && F.before) ? 'wipe' : 'three'
  }
  const VIEWKEY = id => 'dqa:view:' + id
  function savedView (id) { try { const v = localStorage.getItem(VIEWKEY(id)); return ['three', 'onion', 'wipe'].includes(v) ? v : null } catch (e) { return null } }
  function chooseView (v) { C.st.view = v; C.st.viewByUser = true; try { localStorage.setItem(VIEWKEY(C.id), v) } catch (e) {} }
  function syncView () { if (!C.st.viewByUser) C.st.view = autoView(C.st.screen, C.st.size) }
  function renderStage () {
    const cv = $('#canvas'); if (!cv) return
    const W = Math.max(320, cv.clientWidth - 20 - 36); const H = Math.max(320, cv.clientHeight - 58 - 36 - 34)
    const [vw, vh] = C.st.size.split('x').map(Number)
    const F = frameFor(C.st.screen, C.st.size)
    const three = C.st.view === 'three'
    const n = three ? 3 : 1
    const fit = Math.min((W - (n - 1) * 24) / n / vw, H / vh, 1.2)
    const z = C.st.zoom ? 2.2 : 1
    const bw = Math.round(vw * fit), bh = Math.round(vh * fit)
    const shot = (k, src, alt, extra = '') => src
      ? `<div class="shot${C.st.zoom ? ' zoomed' : ''}${extra}" data-b="${k}" style="width:${bw}px;height:${bh}px"><div class="pan" style="width:${bw * z}px;height:${bh * z}px">${img(src, alt)}<div class="ov"></div></div></div>`
      : `<div class="shot" data-b="${k}" style="width:${bw}px;height:${bh}px"><div class="noshot">${k === 'after' ? (C.D.fix ? '이 화면과 크기의 수정 후 캡처가 없습니다' : '수정하지 않은 검사입니다') : k === 'figma' ? '이 화면에 연결한 시안이 없습니다' : '이 크기의 캡처가 없습니다'}</div></div>`
    let html
    if (three) {
      html = [['figma', desName(), 'frame', F.figma, F.figmaSame ? '' : '시안 크기 다름'], ['before', '수정 전', 'code', F.before, sizeLabel(C.st.size)], ['after', '수정 후, 다시 잼', 'ruler', F.after, sizeLabel(C.st.size)]].filter(([k]) => k !== 'figma' || F.figma).map(([k, label, ic, src, note]) => `<div class="board ${k}" style="width:${bw}px"><div class="blabel">${Icon(ic)}<b>${label}</b><span class="src">${esc(note)}</span></div>${shot(k, src, label)}</div>`).join('')
    } else if (C.st.view === 'onion') {
      const base = C.st.onionBase === 'after' && F.after ? F.after : F.before
      html = `<div class="board" style="width:${bw}px"><div class="onionctl"><b>${isFigma() ? 'Figma' : '시안'} 겹치기</b><input type="range" id="onion" min="0" max="100" value="${C.st.onion}" aria-label="${desName()} 겹침 정도" ${F.figma ? '' : 'disabled'}><span class="mono" id="onv">${C.st.onion}%</span>
        <span class="seg" role="group" aria-label="아래 화면"><button aria-pressed="${C.st.onionBase === 'before'}" data-ob="before">수정 전</button><button aria-pressed="${C.st.onionBase === 'after'}" data-ob="after" ${F.after ? '' : 'disabled'}>수정 후</button></span></div>
        ${base ? `<div class="shot${C.st.zoom ? ' zoomed' : ''}" data-b="${C.st.onionBase === 'after' && F.after ? 'after' : 'before'}" style="width:${bw}px;height:${bh}px"><div class="pan" style="width:${bw * z}px;height:${bh * z}px"><div class="onion-wrap">${img(base, '구현 화면')}${F.figma ? `<div class="figlayer" style="opacity:${C.st.onion / 100}">${img(F.figma, desName())}</div>` : ''}</div><div class="ov"></div></div></div>` : shot('before', null)}
        ${F.figma ? '' : '<p class="zoomnote">연결한 시안이 없어 겹칠 수 없습니다.</p>'}</div>`
    } else {
      const pairs = { ba: ['before', 'after'], fa: ['figma', 'after'], fb: ['figma', 'before'] }
      const ok = { ba: !!(F.before && F.after), fa: !!(F.figma && F.after), fb: !!(F.figma && F.before) }
      if (!ok[C.st.pair] || (F.after && C.st.pair === 'fb')) C.st.pair = ok.ba ? 'ba' : ok.fa ? 'fa' : 'fb'
      const [A, B] = pairs[C.st.pair]
      const LBL = { before: '수정 전', after: '수정 후', figma: isFigma() ? 'Figma' : '시안' }
      const src = { before: F.before, after: F.after, figma: F.figma }
      html = `<div class="board" style="width:${bw}px"><div class="onionctl"><b>손잡이로 비교</b><span class="seg" role="group" aria-label="비교할 두 화면"><button aria-pressed="${C.st.pair === 'ba'}" data-pair="ba" ${ok.ba ? '' : 'disabled'}>수정 전과 수정 후</button><button aria-pressed="${C.st.pair === 'fa'}" data-pair="fa" ${ok.fa ? '' : 'disabled'}>Figma와 수정 후</button>${!F.after && ok.fb ? `<button aria-pressed="${C.st.pair === 'fb'}" data-pair="fb">Figma와 수정 전</button>` : ''}</span><span class="zoomnote">왼쪽 ${LBL[A]}, 오른쪽 ${LBL[B]}</span></div>
        ${ok[C.st.pair] ? `<div class="shot wipe${C.st.zoom ? ' zoomed' : ''}" data-b="${B}" style="width:${bw}px;height:${bh}px;--x:${C.st.x}%"><div class="pan" style="width:${bw * z}px;height:${bh * z}px">
          <div class="lb">${img(src[B], LBL[B])}</div><div class="la">${img(src[A], LBL[A])}</div><div class="ov"></div></div>
          <span class="side-l">${LBL[A]}</span><span class="side-r">${LBL[B]}</span>
          <div class="grip"><button type="button" role="slider" aria-label="비교 손잡이 위치" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(C.st.x)}" aria-valuetext="왼쪽 ${LBL[A]} ${Math.round(C.st.x)}%" id="grip">${Icon('split')}</button></div></div>` : `<div class="shot" style="width:${bw}px;height:${bh}px"><div class="noshot">비교할 두 캡처(수정 후 또는 Figma 시안)가 없어 손잡이로 비교할 수 없습니다. 3단 보기에서 수정 전 화면을 확인하세요.</div></div>`}</div>`
    }
    $('#boards').innerHTML = html
    drawOverlays(F, vw, vh)
  }
  const pct = (b, vw, vh) => b && vw ? { l: b.left / vw * 100, t: b.top / vh * 100, w: Math.max(b.width, 2) / vw * 100, h: Math.max(b.height, 2) / vh * 100 } : null
  async function drawOverlays (F, vw, vh) {
    const sel = byId(C.st.sel); const inTab = new Set(visible().map(d => d.id))
    let selBox = sel && sel.screen === C.st.screen ? (F.bt[sel.id] || null) : null
    if (sel && sel.screen === C.st.screen && !selBox && widthAt(sel, C.st.size)) {
      const want = C.st.sel; const b = await C.ctx.measuredBox(C.id, sel, C.st.size).catch(() => null)
      if (C.st.sel !== want) return
      if (b) selBox = { left: b.x != null ? b.x : b.left, top: b.y != null ? b.y : b.top, width: b.w != null ? b.w : b.width, height: b.h != null ? b.h : b.height }
    }
    $$('.shot').forEach(shot => {
      const b = shot.dataset.b; const ov = shot.querySelector('.ov'); if (!ov) return
      let html = ''
      if (b !== 'figma') {
        const targets = b === 'after' && !shot.classList.contains('wipe') ? F.at : F.bt
        C.D.defects.filter(d => d.screen === C.st.screen && d.id !== C.st.sel && targets[d.id]).forEach(d => {
          const r = pct(targets[d.id], vw, vh); if (!r) return
          const mode = C.st.pins === 'hide' ? ' hide' : C.st.pins === 'focus' || !inTab.has(d.id) ? ' dim' : ''
          html += `<button class="p ${d.verdict}${mode}" data-id="${esc(d.id)}" style="left:calc(${r.l + r.w}% - 22px);top:calc(${r.t}% + 2px)" aria-label="${d.n}번 ${esc(d.title)}, ${VL(d.verdict)}"${mode === ' hide' ? ' tabindex="-1"' : ''}>${d.n}</button>`
        })
        const box = b === 'after' && !shot.classList.contains('wipe') ? (F.at[C.st.sel] || selBox) : selBox
        const r = pct(box, vw, vh)
        if (r && sel) {
          const w = widthAt(sel, C.st.size)
          const isAfter = b === 'after' && !shot.classList.contains('wipe')
          const tone = isAfter ? (sel.verdict === 'verified' || sel.verdict === 'combined' ? 'solved' : sel.verdict === 'failed' ? 'left' : 'quiet') : ''
          const before = w ? fmt(w.metric, w.px) : ''
          if (shot.classList.contains('wipe')) {
            html += `<div class="box" style="left:${r.l}%;top:${r.t}%;width:${r.w}%;height:${r.h}%"></div><div class="tagv b ${tone || (sel.verdict === 'verified' ? 'solved' : 'quiet')}" style="left:${r.l + r.w}%;top:${r.t}%">수정 후 ${esc(afterValue(sel, C.st.size))}</div>`
          } else {
            html += `<div class="box ${tone}" style="left:${r.l}%;top:${r.t}%;width:${r.w}%;height:${r.h}%"></div><div class="tagv ${tone}" style="left:${r.l + r.w / 2}%;top:${r.t}%">${esc(isAfter ? afterValue(sel, C.st.size) : before)}</div>`
          }
          if (C.st.zoom) {
            const pan = shot.querySelector('.pan'); const bw = shot.clientWidth, bh = shot.clientHeight, pw = pan.clientWidth, ph = pan.clientHeight
            const cx = (r.l + r.w / 2) / 100 * pw, cy = (r.t + r.h / 2) / 100 * ph
            pan.style.transform = `translate(${Math.min(0, Math.max(bw - pw, bw / 2 - cx))}px, ${Math.min(0, Math.max(bh - ph, bh / 2 - cy))}px)`
          }
        }
      }
      ov.innerHTML = html
    })
  }

  function regress (d) {
    const B = C.D.bundle, inB = d.verdict === 'verified' || d.verdict === 'combined'
    if (!C.D.fix) return ''
    if (!inB) return `<div class="regress out"><header>${Icon('layers')}함께 적용 회귀 검증<span class="vd none">해당 없음</span></header><p>이 결함의 수정은 묶음에 들어가지 않았습니다.</p></div>`
    if (!B.verified) return `<div class="regress unfin"><header>${Icon('layers')}함께 적용 회귀 검증<span class="vd unmeasured">${Icon('dash')}끝나지 않음</span></header><p>${esc(B.reason || '묶음 결과가 없습니다')}. 묶음 전체의 결과가 없으므로 묶음 적용은 할 수 없습니다.${d.verdict === 'verified' ? ' 이 수정은 개별 검증만 통과한 상태입니다.' : ''}</p></div>`
    const c = C.D.fix.combined
    return `<div class="regress"><header>${Icon('layers')}함께 적용 회귀 검증<span class="vd verified">${Icon('check')}통과</span></header>
      <p>이 결함 하나가 아니라, 검증된 수정을 함께 적용한 사본 전체를 다시 본 결과입니다.</p>
      <ul><li>${Icon('check')}빌드<span class="v">${c.build_ok ? '통과' : '확인 안 됨'}</span></li><li>${Icon('check')}새로 생긴 결함<span class="v">${(c.regress || []).length}건</span></li><li>${Icon('check')}측정 실패<span class="v">${c.failed_sizes || 0}개 크기</span></li>${(c.journeys || []).length ? `<li>${Icon('check')}사용자 흐름<span class="v">${c.journeys.length}개 다시 확인</span></li>` : ''}</ul></div>`
  }
  function renderInspect () {
    const d = byId(C.st.sel); if (!d) { $('#inspect').innerHTML = ''; return }
    const s = scr(d.screen); const vis = visible(); const i = vis.findIndex(x => x.id === d.id)
    const size = widthAt(d, C.st.size) ? C.st.size : d.sizes[0]
    const w = widthAt(d, size) || {}
    const before = fmt(w.metric, w.px), after = afterValue(d, size), base = basis(w)
    const it = fixItem(d)
    const refixBlocked = !!C.D.fix
    const canFix = !C.ctx.DqaState.incomplete(C.D.m) && (C.D.j.fixable ? C.D.j.fixable.ok : true) && !C.D.j.running
    // 모델이 데이터 상태 차이·판단 보류로 본 S1은 고칠 코드가 없으므로 수정 버튼을 두지 않는다
    const stateOnly = (d.rule === 'S1' && d.state_judgment?.verdict !== 'code_defect') || (d.evidence || []).some((e) => e.metric === 'disabled_state')
    const refix = stateOnly ? '' : refixBlocked ? `<button class="btn" disabled title="이미 수정 기록이 있는 검사입니다">${Icon('sparkle')}이 결함만 다시 고치고 검증</button><p class="refix">이 검사에는 이미 수정과 검증 기록이 있습니다. 다시 고치면 그 기록을 덮어쓰므로, 새로 검사한 뒤 고쳐 주세요.</p>`
      : canFix ? `<button class="btn" data-refix="1">${Icon('sparkle')}이 결함만 고치고 검증</button>` : `<p class="refix">${esc((C.D.j.fixable && C.D.j.fixable.reason) || '이 검사는 사본을 만들 수 없어 코드를 고치지 않습니다.')}</p>`
    const accept = d.accepted ? `<div class="decided-note">${Icon('check')}<span>의도한 차이로 표시했습니다. 다음 검사부터 접힙니다.</span><button class="linkbtn" data-unaccept="1">되돌리기</button></div>` : `<button class="btn" data-accept="1">${Icon('check')}의도한 것으로 표시</button>`
    const reasonText = d.status_reason ? String(d.status_reason).replace(/^수정 실패:\s*/, '') : ''
    let act = ''
    if (d.verdict === 'open') act = `${C.D.fix ? `<p class="reason">${esc(reasonText || '모델이 수정안을 만들지 않았습니다.')}</p>` : ''}<div class="choices">${accept}${refix}<button class="btn ghost" data-later="1">나중에</button></div>`
    else if (d.verdict === 'failed') act = `<p class="reason" style="background:var(--bad-bg);color:#7E1C18">${esc(reasonText || '고쳐 봤지만 다시 잰 값이 기준에 못 미쳤습니다.')} 이 수정은 적용할 수 없습니다.</p><div class="choices">${refix}${accept}</div>`
    else if (d.verdict === 'unmeasured') act = `<p class="reason q">${esc(reasonText || '이 화면과 크기를 재지 못했습니다.')}</p><div class="choices"><button class="btn" disabled title="아직 지원하지 않는 기능입니다">${Icon('ruler')}이 화면 다시 검사</button><p class="refix">화면 하나만 다시 재는 기능은 아직 없습니다. 새로 검사해 주세요.</p>${accept}</div>`
    else if (d.verdict === 'combined') act = `<p class="reason q">이 수정만 따로 다시 쟀을 때는 기준을 넘지 못했고, 다른 검증된 수정과 함께 적용했을 때 사라졌습니다. 그래서 하나씩 적용할 수 없고 묶음 전체에만 들어갑니다.</p>`
    else act = d.accepted ? accept : ''
    const hero = d.verdict === 'unmeasured' ? `<span class="a">${esc(before)}</span>${Icon('arrow')}<span class="b unmeasured">재지 못함</span>`
      : d.verdict === 'open' ? `<span class="b open" style="font-size:26px">${esc(before)}</span>`
        : `<span class="a${after === before ? ' same' : ''}">${esc(before)}</span>${Icon('arrow')}<span class="b ${d.verdict}">${esc(after)}</span>`
    const attempt = it && it.verified != null && it.attempts ? it.attempts[it.verified] : null
    const edit = attempt && attempt.edits && attempt.edits[0]
    const trail = (it && it.trail) || []
    const fixStep = !C.D.fix ? `<li class="model noact"><span class="ico">${Icon('sparkle')}</span><div class="bd"><div class="hd">고침<span class="who">모델 판단</span></div><div class="card">아직 수정을 시도하지 않았습니다.</div></div></li>`
      : edit ? `<li class="model"><span class="ico">${Icon('sparkle')}</span><div class="bd"><div class="hd">고침<span class="who">모델 판단</span></div><div class="card"><p>${esc(edit.why || '')}</p><div class="fixfile">${Icon('file')}${esc(edit.file)}:${esc(edit.line)}</div><div class="meta">시도 ${(it.attempts || []).length}번</div>
          ${trail.length ? `<details class="more"><summary>${Icon('chevron')}모델이 한 일 ${trail.length}단계</summary><div><ol class="trail">${trail.map(t => `<li><b>${esc(t.action)}</b> ${esc(t.result || '')}</li>`).join('')}</ol></div></details>` : ''}</div></div></li>`
        : `<li class="model noact"><span class="ico">${Icon('sparkle')}</span><div class="bd"><div class="hd">고침<span class="who">모델 판단</span></div><div class="card">${d.verdict === 'combined' ? '이 결함만을 위한 채택된 수정은 없습니다.' : '채택된 수정이 없습니다.'}${trail.length ? `<details class="more"><summary>${Icon('chevron')}모델이 한 일 ${trail.length}단계</summary><div><ol class="trail">${trail.map(t => `<li><b>${esc(t.action)}</b> ${esc(t.result || '')}</li>`).join('')}</ol></div></details>` : ''}</div></div></li>`
    // S1: 모델이 근거를 들어 데이터·API 상태 차이인지 코드 결함인지 판단한 결과
    const sj = d.state_judgment
    const stateStep = sj ? `<li class="model${sj.verdict === 'unclear' ? ' noact' : ''}"><span class="ico">${Icon('sparkle')}</span><div class="bd"><div class="hd">화면 상태 판단<span class="who">모델 판단${sj.model ? ' · ' + esc(sj.model) : ''}</span></div><div class="card"><p><b>${esc(sj.label || '')}</b>${sj.reason ? ' — ' + esc(sj.reason) : ''}</p>${sj.evidence ? `<p class="mono">근거: "${esc(sj.evidence)}"</p>` : ''}${(sj.api || []).length ? `<div class="meta">화면이 받은 API 응답: ${sj.api.map(a => esc(a)).join(' · ')}</div>` : ''}<div class="meta">${sj.verdict === 'code_defect' ? '코드 결함으로 판단해 수정 대상에 넣었습니다.' : '코드를 고치지 않습니다. 시안과 같은 데이터 상태로 맞춘 뒤 다시 재야 합니다.'}${sj.ms ? ` (${(sj.ms / 1000).toFixed(1)}초)` : ''}</div></div></div></li>` : ''
    const sizeRows = d.sizes.map(z => `<div><span class="mono">${esc(sizeLabel(z))}</span>${vd(d.verdict)}<span class="v">${esc(afterValue(d, z))}</span></div>`).join('')
    const proof = `<li class="proof ${d.verdict}"><span class="ico">${Icon(d.verdict === 'failed' ? 'x' : d.verdict === 'verified' ? 'shield' : d.verdict === 'combined' ? 'layers' : 'dash')}</span><div class="bd"><div class="hd">다시 잼<span class="who">독립 측정</span></div><div class="card">
      <p>${!C.D.fix ? '수정하지 않아 다시 재지 않았습니다.' : d.verdict === 'verified' ? '모델과 별개로, 고친 사본을 브라우저로 다시 열어 쟀습니다.' : d.verdict === 'failed' ? '고친 사본을 다시 열어 쟀지만 기준에 못 미쳤습니다.' : d.verdict === 'combined' ? '이 수정만으로는 사라지지 않았고, 검증된 수정을 함께 적용한 사본에서 사라졌습니다.' : d.verdict === 'unmeasured' ? '다시 재지 못했습니다.' : '수정하지 않아 다시 재지 않았습니다.'}</p>
      <div class="persize">${sizeRows}</div></div></div></li>`
    const causes = ((d.causes || {}).candidates || [])
    $('#inspect').innerHTML = `<div class="ihead">
        <div class="irow"><span class="rule">${esc(d.rule)}</span>${vd(d.verdict)}<span class="nav2"><button data-step="-1" aria-label="이전 결함" ${i <= 0 ? 'disabled' : ''}>${Icon('chevron')}</button><button data-step="1" aria-label="다음 결함" ${i < 0 || i >= vis.length - 1 ? 'disabled' : ''}>${Icon('chevron')}</button></span></div>
        <h2>${esc(d.title)}</h2><div class="where">#${d.n}, ${esc(s.title)}, ${esc(d.elName)}${i >= 0 ? `, 목록 ${i + 1}/${vis.length}` : ''}</div></div>
      <div class="sec"><h3>${Icon('ruler')}문제와 실제 측정<span class="aside">${esc(sizeLabel(size))}</span></h3>
        <div class="hero-n">${hero}<span class="t">기준<br><b class="mono">${esc(base)}</b></span></div>
        <table class="m"><thead><tr><th>항목</th><th>기준</th><th>수정 전</th><th>수정 후</th></tr></thead><tbody><tr><td class="k">${esc(d.rule_name || d.rule)}</td><td class="v">${esc(base)}</td><td class="v">${esc(before)}</td><td class="v">${esc(after)}</td></tr></tbody></table>
        ${w.text ? `<p class="mtext">${esc(w.text)}</p>` : ''}
        ${act ? `<div style="margin-top:14px">${act}</div>` : ''}</div>
      <div class="sec"><h3>${Icon('list')}찾음, 고침, 다시 잼</h3><ol class="flow">
        <li><span class="ico">${Icon('search')}</span><div class="bd"><div class="hd">찾음<span class="who">브라우저 측정</span></div><p>${esc(w.text || `${d.rule_name} ${before}`)}</p></div></li>
        ${stateStep}${fixStep}${proof}</ol></div>
      ${regress(d)}
      <div class="sec"><h3>${Icon('code')}원인 후보</h3>${causes.length ? causes.slice(0, 4).map(c => `<div class="cause"><code>${esc(c.file)}:${esc(c.line)}</code><button class="linkbtn" data-copy="${esc(c.file)}:${esc(c.line)}">복사</button><span>${esc((c.why || []).join(', '))}</span></div>`).join('') : `<p class="mtext">${esc((d.causes || {}).note || '찾지 못했습니다')}</p>`}
        <div class="choices" style="margin-top:10px">${d.brief ? `<button class="btn" data-copybrief="1">${Icon('file')}이 문제의 수정 요청 복사</button>` : ''}<button class="btn ghost" data-figma="1" hidden>${Icon('frame')}Figma에서 요소 보기</button></div></div>
      <div class="sec" style="border-bottom:0"><details class="more"><summary>${Icon('chevron')}기술 정보</summary><div><table class="m"><tbody>
        <tr><td class="k">규칙</td><td class="v">${esc(d.rule)} ${esc(d.rule_name || '')}</td></tr><tr><td class="k">화면</td><td class="v">${esc(d.screen)}</td></tr><tr><td class="k">실행</td><td class="v">${esc(C.id)}</td></tr><tr><td class="k">결함 ID</td><td class="v">${esc(d.id)}</td></tr><tr><td class="k">상태 근거</td><td class="v">${esc(d.status || 'open')}</td></tr></tbody></table></div></details></div>`
    C.ctx.inspectionRecords(C.id).then(rows => {
      if (C.st.sel !== d.id) return
      const pair = C.ctx.DqaTriage.recordFor(d, rows, size); const b = $('[data-figma]')
      if (pair && b) { b.hidden = false; b.onclick = async () => { b.disabled = true; await C.ctx.focusIssueInFigma(C.id, d, rows, size); b.disabled = false } }
    }).catch(() => {})
  }
  function select (id, { scroll } = {}) {
    const d = byId(id); if (!d) return
    C.st.sel = id
    if (d.screen !== C.st.screen) C.st.screen = d.screen
    if (!widthAt(d, C.st.size) && d.sizes[0]) C.st.size = d.sizes[0]
    $$('.qrow').forEach(r => r.setAttribute('aria-current', String(r.dataset.id === id)))
    renderBar(); renderStage(); renderInspect()
    if (scroll) { const r = C.root.querySelector(`.qrow[data-id="${CSS.escape(id)}"]`); if (r) r.scrollIntoView({ block: 'nearest' }) }
  }
  function step (n) { const vis = visible(); const i = vis.findIndex(x => x.id === C.st.sel); const nx = vis[Math.max(0, Math.min(vis.length - 1, i + n))]; if (nx) select(nx.id, { scroll: true }) }
  function setTab (k) {
    C.st.tab = k; renderTabs(); renderSum(); renderQueue()
    const vis = visible(); if (vis.length && !vis.some(d => d.id === C.st.sel)) select([...vis].sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || a.n - b.n)[0].id); else { renderBar(); renderStage(); renderInspect() }
  }
  function setX (x) {
    C.st.x = Math.max(0, Math.min(100, x)); const w = $('.wipe'); if (!w) return
    w.style.setProperty('--x', C.st.x + '%'); const g = $('#grip'); if (g) { g.setAttribute('aria-valuenow', Math.round(C.st.x)); g.setAttribute('aria-valuetext', g.getAttribute('aria-valuetext').replace(/\d+%$/, Math.round(C.st.x) + '%')) }
  }

  async function mount (root, id, j, acc, ctx) {
    const D = model(j, acc, ctx)
    const first = D.defects.filter(TAB.action[1]).sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || a.n - b.n)[0] || D.defects[0]
    const prev = ST[id]
    const st = ST[id] = prev && byIdIn(D, prev.sel) ? prev : { tab: D.defects.some(TAB.action[1]) ? 'action' : 'all', q: '', sel: first.id, screen: first.screen, size: first.sizes[0] || D.sizes[0], view: savedView(id), viewByUser: !!savedView(id), pins: 'focus', zoom: false, onion: 55, onionBase: 'before', pair: 'ba', x: 50, open: {} }
    C = { root, id, D, st, ctx }
    root.innerHTML = `<div class="rs"><div class="app"><a class="skip" href="#stage">화면 비교로 건너뛰기</a><div id="rs-top"></div><section class="sumbar" id="rs-sum" aria-label="검사 전체 요약"></section>
      <div class="work" id="work">
        <aside class="queue" aria-label="결함 목록"><button class="rail" type="button" data-expand="q" aria-label="결함 목록 펼치기"></button>
          <div class="phead"><h2>결함 목록</h2><button class="pcol" type="button" data-collapse="q" aria-label="결함 목록 접기" title="접기">${Icon('chevron')}</button></div>
          <div class="qtabs" role="tablist" aria-label="판정으로 나누기" id="qtabs"></div>
          <div class="qhead"><label class="qsearch">${Icon('search')}<input id="q" type="search" placeholder="요소, 규칙, 문구로 찾기" aria-label="결함 검색" value="${esc(st.q)}"></label><p class="qnote" id="qnote"></p></div>
          <div class="qlist" id="qlist" role="tabpanel"></div></aside>
        <div class="split" id="splitQ" role="separator" aria-orientation="vertical" aria-label="결함 목록 너비" tabindex="0" aria-valuemin="240" aria-valuemax="480"></div>
        <main class="stage" id="stage" tabindex="-1">
          <div class="stbar"><div class="tabs" role="tablist" aria-label="화면" id="tabs"></div><div class="grow"></div><div class="seg" role="group" aria-label="화면 크기" id="sizes"></div><span class="vr" aria-hidden="true"></span><div class="seg" role="group" aria-label="비교 방식" id="views"></div></div>
          <div class="canvas" id="canvas"><div class="ctl" role="group" aria-label="캔버스 표시"><span class="ctl-l" id="pinsL">다른 핀</span><div class="seg" role="group" aria-labelledby="pinsL" id="pins"></div><button class="tool" id="zoom" type="button" aria-pressed="false"></button></div>
            <div class="ruler-x" id="rx"></div><div class="ruler-y" id="ry"></div><div class="boards" id="boards"></div></div>
          <div class="stfoot"><span><span class="kbd">J</span> <span class="kbd">K</span> 다음, 이전</span><span><span class="kbd">1</span> <span class="kbd">2</span> <span class="kbd">3</span> 비교 방식</span><span><span class="kbd">Z</span> 확대</span><span><span class="kbd">I</span> 의도한 차이</span><span class="r">수정 후 화면은 고친 사본을 다시 열어 잰 결과입니다</span></div>
        </main>
        <div class="split" id="splitI" role="separator" aria-orientation="vertical" aria-label="상세 패널 너비" tabindex="0" aria-valuemin="300" aria-valuemax="560"></div>
        <aside class="inspect" aria-label="선택한 결함"><button class="rail" type="button" data-expand="i" aria-label="상세 패널 펼치기"></button>
          <div class="phead"><h2>상세</h2><button class="pcol" type="button" data-collapse="i" aria-label="상세 패널 접기" title="접기">${Icon('chevron')}</button></div><div id="inspect"></div></aside>
      </div></div></div>`
    panels()
    renderTop(); renderSum(); renderTabs(); renderQueue(); renderBar(); renderStage(); renderInspect()
    wire()
    requestAnimationFrame(() => { const r = root.querySelector(`.qrow[data-id="${CSS.escape(st.sel)}"]`); if (r) r.scrollIntoView({ block: 'nearest' }) })
  }
  const byIdIn = (D, id) => D.defects.find(d => d.id === id)

  // 패널 접기와 너비(프로토타입과 같은 키 dqa-panels)
  function panels () {
    const PK = 'dqa-panels'
    const DEF = innerWidth <= 1400 ? { q: 288, i: 340 } : innerWidth >= 1800 ? { q: 340, i: 400 } : { q: 312, i: 372 }
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(PK) || '{}') } catch (e) {}
    const P = Object.assign({ ...DEF, qc: false, ic: false }, saved)
    const LIM = { q: [240, 480], i: [300, 560] }
    const apply = () => {
      const w = $('#work'); if (!w) return
      w.style.setProperty('--qw', P.qc ? '44px' : P.q + 'px'); w.style.setProperty('--iw', P.ic ? '44px' : P.i + 'px')
      w.classList.toggle('qcol', P.qc); w.classList.toggle('icol', P.ic)
      for (const [sel, k] of [['#splitQ', 'q'], ['#splitI', 'i']]) { const el = $(sel); el.setAttribute('aria-valuenow', P[k]); el.tabIndex = P[k + 'c'] ? -1 : 0; el.setAttribute('aria-hidden', String(P[k + 'c'])) }
      $$('.queue .rail').forEach(r => { r.innerHTML = Icon('chevron') + `<span>결함 목록 ${visible().length}</span>` })
      $$('.inspect .rail').forEach(r => { r.innerHTML = Icon('chevron') + '<span>상세</span>' })
      try { localStorage.setItem(PK, JSON.stringify(P)) } catch (e) {}
    }
    C.setCollapsed = (k, on) => { P[k + 'c'] = on; apply(); renderStage(); const t = $(on ? `[data-expand="${k}"]` : `[data-collapse="${k}"]`); if (t) t.focus() }
    let rt
    for (const [id, k, dir] of [['splitQ', 'q', 1], ['splitI', 'i', -1]]) {
      const el = $('#' + id)
      const set = v => { P[k] = Math.round(Math.max(LIM[k][0], Math.min(LIM[k][1], v))); apply() }
      el.addEventListener('pointerdown', e => {
        const x0 = e.clientX, v0 = P[k]; el.setPointerCapture(e.pointerId); el.classList.add('drag')
        el.onpointermove = ev => { set(v0 + (ev.clientX - x0) * dir); clearTimeout(rt); rt = setTimeout(renderStage, 60) }
        el.onpointerup = () => { el.onpointermove = null; el.classList.remove('drag'); renderStage() }
      })
      el.addEventListener('keydown', e => {
        const d = { ArrowLeft: -16 * dir, ArrowRight: 16 * dir }[e.key]
        if (d) { e.preventDefault(); e.stopPropagation(); set(P[k] + d); renderStage() }
        if (e.key === 'Home') { set(LIM[k][0]); renderStage() } if (e.key === 'End') { set(LIM[k][1]); renderStage() }
        if (e.key === 'Enter') C.setCollapsed(k, true)
      })
      el.addEventListener('dblclick', () => { set(DEF[k]); renderStage() })
    }
    apply()
  }

  function wire () {
    const root = C.root; const ctx = C.ctx
    root.onclick = async e => {
      const t = e.target
      const tab = t.closest('[data-tab]'); if (tab) return setTab(tab.dataset.tab)
      const g = t.closest('.gh'); if (g) { C.st.open[g.dataset.g] = g.getAttribute('aria-expanded') === 'false'; renderQueue(); return }
      const row = t.closest('.qrow, .ov .p'); if (row) return select(row.dataset.id, { scroll: !!t.closest('.ov') })
      const s = t.closest('[data-s]'); if (s && s.closest('#tabs')) { C.st.screen = s.dataset.s; const f = visible().find(d => d.screen === C.st.screen) || C.D.defects.find(d => d.screen === C.st.screen); if (f) return select(f.id, { scroll: true }); renderBar(); renderStage(); return }
      const z = t.closest('[data-z]'); if (z) { C.st.size = z.dataset.z; renderBar(); renderStage(); renderInspect(); return }
      const v = t.closest('[data-v]'); if (v) { chooseView(v.dataset.v); renderBar(); renderStage(); return }
      const p = t.closest('[data-p]'); if (p) { C.st.pins = p.dataset.p; renderBar(); renderStage(); return }
      if (t.closest('#zoom')) { C.st.zoom = !C.st.zoom; renderBar(); renderStage(); return }
      const ob = t.closest('[data-ob]'); if (ob && !ob.disabled) { C.st.onionBase = ob.dataset.ob; renderStage(); return }
      const pr = t.closest('[data-pair]'); if (pr && !pr.disabled) { C.st.pair = pr.dataset.pair; renderStage(); return }
      const sp = t.closest('[data-step]'); if (sp) return step(Number(sp.dataset.step))
      if (t.closest('[data-later]')) return step(1)
      if (t.closest('[data-accept]')) return acceptCur()
      if (t.closest('[data-unaccept]')) { await ctx.api('/api/unaccept', { run_id: C.id, defect_id: C.st.sel }); return ctx.reload() }
      const cp = t.closest('[data-copy]'); if (cp) return ctx.copy(cp.dataset.copy)
      if (t.closest('[data-copybrief]')) return ctx.copy(byId(C.st.sel).brief || '')
      // 모두 고치기는 규칙 수정안만(모델이 여러 결함에서 되풀이하면 10분 넘게 걸린다). 모델 수정은 결함 하나씩(data-refix)
      const fa = t.closest('[data-fixall]'); if (fa && !fa.disabled) { fa.disabled = true; try { await ctx.api('/api/fix', { run_id: C.id, llm: 'off' }); location.hash = `#/runs/${C.id}/inspect` } catch (err) { ctx.toast(err.message); fa.disabled = false } return }
      const rf = t.closest('[data-refix]'); if (rf && !rf.disabled) { rf.disabled = true; try { await ctx.api('/api/fix', { run_id: C.id, defect: C.st.sel, llm: 'auto' }); location.hash = `#/runs/${C.id}/fix` } catch (err) { ctx.toast(err.message); rf.disabled = false } return }
      const cl = t.closest('[data-collapse]'); if (cl) return C.setCollapsed(cl.dataset.collapse, true)
      const ex = t.closest('[data-expand]'); if (ex) return C.setCollapsed(ex.dataset.expand, false)
    }
    root.oninput = e => {
      if (e.target.id === 'q') { C.st.q = e.target.value; renderQueue(); renderBar(); renderStage() }
      if (e.target.id === 'onion') { C.st.onion = Number(e.target.value); $('#onv').textContent = C.st.onion + '%'; const f = $('.figlayer'); if (f) f.style.opacity = C.st.onion / 100 }
    }
    root.onpointerdown = e => {
      const w = e.target.closest('.wipe'); if (!w || e.target.closest('.ov .p')) return
      const move = ev => { const r = w.getBoundingClientRect(); setX((ev.clientX - r.left) / r.width * 100) }
      move(e); w.setPointerCapture(e.pointerId); w.onpointermove = move; w.onpointerup = () => { w.onpointermove = null }
    }
    document.onkeydown = e => {
      if (!C || !document.body.contains(C.root.querySelector('.rs'))) return
      if (e.target.id === 'grip') { const k = { ArrowLeft: -5, ArrowRight: 5, ArrowDown: -5, ArrowUp: 5, PageDown: -20, PageUp: 20 }[e.key]; if (k) { e.preventDefault(); setX(C.st.x + k) } if (e.key === 'Home') setX(0); if (e.key === 'End') setX(100); return }
      if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return
      if (!document.getElementById('lightbox').hidden) return
      const k = e.key.toLowerCase()
      if (k === 'j') step(1); if (k === 'k') step(-1)
      if (k === '1' || k === '2' || k === '3') { chooseView(['three', 'onion', 'wipe'][Number(k) - 1]); renderBar(); renderStage() }
      if (k === 'z') { C.st.zoom = !C.st.zoom; renderBar(); renderStage() }
      if (k === 'i' && !byId(C.st.sel).accepted) acceptCur()
    }
    let rt; window.onresize = () => { clearTimeout(rt); rt = setTimeout(() => { if (C && document.body.contains(C.root.querySelector('.rs'))) renderStage() }, 120) }
  }
  async function acceptCur () {
    const note = prompt('의도한 차이로 표시하는 이유(예: 의도된 디자인, 오탐). 다음 검사부터 이 결함은 접힙니다.', '의도된 디자인'); if (note === null) return
    await C.ctx.api('/api/accept', { run_id: C.id, defect_id: C.st.sel, note }); C.ctx.toast('의도한 차이로 표시했습니다'); C.ctx.reload()
  }
  return { mount, fmt, model, MARK, STEPS, VI, journeyNote, sizeLabel, isWide }
})()
