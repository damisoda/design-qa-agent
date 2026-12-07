// 변경 승인 화면. 최종 프로토타입(prototypes/ui-redesign-final/approve.html)의 세 가지 방식을 실제 수정 기록으로 그린다.
// - 묶음 전체: 함께 적용 회귀 검증(fix_bundle.verified)이 통과해야 고를 수 있다. 폴더 검사는 /api/apply, 저장소 검사는 /api/pr.
// - 하나만 적용: 폴더 검사에서만, 개별 검증된(status verified) 결함 하나. /api/apply의 defect.
// - 골라서 다시 고치기: 수정 기록을 덮어쓰는 문제가 풀릴 때까지 막는다(서버도 409로 거절).
// 적용은 확인 문구를 사람이 직접 넣어야 하고, 적용 전 /api/apply를 확인 문구 없이 불러 바뀔 파일만 미리 본다(파일은 바뀌지 않음).
window.DqaApprove = (() => {
  const R = window.DqaResults
  const VL = { verified: '수정 검증됨', combined: '함께 적용으로 해결', failed: '수정 실패', open: '수정 안 함', unmeasured: '측정 안 됨' }
  const RK = { open: 0, failed: 1, unmeasured: 2, combined: 3, verified: 4 }
  const ST = {}

  function splitPatch (patch) {
    const out = {}; let cur = null
    for (const line of String(patch || '').split('\n')) {
      const m = line.match(/^diff --git a\/(.+?) b\//)
      if (m) { cur = m[1]; out[cur] = []; continue }
      if (!cur || /^(index |--- |\+\+\+ )/.test(line)) continue
      out[cur].push(line)
    }
    return out
  }

  function mount (root, id, j, acc, ctx) {
    const { esc, file, api, toast } = ctx
    const D = R.model(j, acc, ctx)
    const m = D.m, f = j.fix, B = D.bundle
    const local = !!m.local, repo = m.targets && m.targets.head && m.targets.head.kind === 'repo'
    const vd = v => `<span class="vd ${v}">${Icon(R.VI[v])}${VL[v]}</span>`
    // 여러 화면을 묶은 작업은 수정을 대표 결함(defect_id)에만 기록한다. 묶인 화면의 결함은 target_ids로 그 수정을 찾는다
    const vfixed = (x, id) => x.verified != null && (((x.attempts || [])[x.verified] || {}).fixed || []).includes(id)
    // 공통 코드를 고친 수정이 다시 재어 함께 없앤 다른 화면의 결함은 그 수정의 attempts[verified].fixed로 찾는다(core/defect-status.js itemOf와 같은 규칙)
    const itemOf = d => (f.items || []).find(x => x.defect_id === d.id) || (f.items || []).find(x => (x.target_ids || []).includes(d.id) && x.verified != null) || (f.items || []).find(x => vfixed(x, d.id)) || null
    const bundle = D.defects.filter(d => d.verdict === 'verified' || d.verdict === 'combined')
    const single = D.defects.filter(d => d.verdict === 'verified')
    const patchByFile = splitPatch(j.fix_patch)
    const bundleFiles = [...new Set(((f.combined && f.combined.edits) || []).map(e => e.file))]
    const MODES = {
      bundle: { t: '검증된 묶음 전체', s: !B.verified ? '함께 적용 회귀 검증이 끝나지 않아 고를 수 없습니다.' : !local && !repo ? '이 검사는 적용할 위치(폴더나 저장소)를 몰라 패치 파일로만 받을 수 있습니다.' : `수정 ${bundle.length}건을 함께 적용해 다시 본 결과가 통과했습니다.`, off: !B.verified || (!local && !repo) },
      single: { t: '하나만 적용', s: !local ? '저장소로 연결한 검사는 묶음 PR로만 반영합니다. 내 컴퓨터 폴더로 연결한 검사에서 쓸 수 있습니다.' : single.length ? '개별로 다시 재어 통과한 수정 하나를 내 폴더에 적용합니다.' : '개별로 다시 재어 통과한 수정이 없습니다.', off: !local || !single.length },
      refix: { t: '골라서 다시 고치고 검증', s: '이 검사에는 이미 수정과 검증 기록이 있습니다. 다시 고치면 그 기록을 덮어쓰므로, 지금은 새로 검사한 뒤에 고칠 수 있습니다.', off: true }
    }
    const prev = ST[id]
    const st = ST[id] = prev || { mode: !MODES.bundle.off ? 'bundle' : !MODES.single.off ? 'single' : 'bundle', one: single[0] && single[0].id, open: {} }
    if (MODES[st.mode].off && !MODES.bundle.off) st.mode = 'bundle'
    let preview = { key: null, state: 'idle', plan: null, error: null }

    const crop = d => { const w = (d.widths || [])[0]; return `<span class="crop" style="width:40px;height:40px" aria-hidden="true">${w && w.crop ? `<img src="${esc(file(id, w.crop))}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block">` : ''}</span>` }
    const vals = d => {
      const w = (d.widths || [])[0]; if (!w) return ''
      const hit = f.combined && (f.combined.after || []).find(x => x.id === d.id)
      const after = d.verdict === 'verified' || (d.verdict === 'combined' && !hit) ? '통과' : ''
      return `<span class="vals"><s>${esc(R.fmt(w.metric, w.px))}</s> → <b>${after}</b></span>`
    }
    const action = d => { const it = itemOf(d); const a = it && it.verified != null && it.attempts ? it.attempts[it.verified] : null; const e = a && a.edits && a.edits[0]; return e ? `${e.file}${e.line ? ':' + e.line : ''}` : '' }
    const row = (d, input) => `<li class="fix">${input}${crop(d)}<span style="min-width:0"><span class="t">${esc(d.title)}</span><span class="m">#${d.n} ${esc(d.rule)}${action(d) ? ', ' + esc(action(d)) : ''}${input.includes('name="one"') && sharedTag(d) ? `, <b class="sharedtag">${esc(sharedTag(d))}</b>` : ''}</span></span>${d.verdict === 'verified' || d.verdict === 'combined' ? vals(d) : vd(d.verdict)}</li>`
    const diffLines = lines => `<div class="diff">${lines.map(l => `<div class="${l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}">${esc(l)}</div>`).join('')}</div>`
    const diffOf = (key, lines) => `<details class="more" data-d="${esc(key)}"${st.open[key] ? ' open' : ''}><summary>${Icon('chevron')}이 파일에서 바뀌는 코드</summary><div>${lines && lines.length ? diffLines(lines) : '<p class="hint">바뀌는 코드를 찾지 못했습니다.</p>'}</div></details>`
    const filesOf = list => [...new Set(list.map(action).filter(Boolean).map(s => s.replace(/:\d+$/, '')))]
    const scrTitle = sid => (D.screens.find(x => x.id === sid) || { title: sid }).title
    const nSizes = (m.sizes || []).length, nScreens = (m.recipes || []).length
    // 하나만 적용의 실제 영향 범위. 고른 결함 수와 다르다: 공통 코드를 고친 수정은 다른 화면의 결함까지 함께 바꾼다.
    // 근거는 그 수정만 넣은 사본을 등록 화면 전체에서 다시 잰 기록(attempts[verified]의 fixed, regress, edits, journeys)
    function impactOf (d) {
      const it = itemOf(d); const a = it && it.verified != null && it.attempts ? it.attempts[it.verified] : null
      if (!a) return null
      const files = new Map()
      for (const e of a.edits || []) files.set(e.file, (files.get(e.file) || 0) + 1)
      const fixed = [...new Set([d.id, ...(a.fixed || [])])].map(fid => D.defects.find(x => x.id === fid) || { id: fid, title: fid, screen: null, missing: true })
      const screens = [...new Set([...fixed.map(x => x.screen).filter(Boolean), ...(it.affected_screens || [])])]
      const beforeJ = (D.cmp && D.cmp.before_journeys) || []
      const jk = r => `${r.screen}|${r.id}|${r.size}`
      const unchecked = (a.journeys || []).filter(r => !r.ok && beforeJ.some(b => !b.ok && jk(b) === jk(r)))
      return { it, a, files: [...files], fixed, others: fixed.filter(x => x.id !== d.id), screens, regress: (a.regress || []).length, unchecked, shared: fixed.length > 1 || screens.length > 1 || it.defect_id !== d.id }
    }
    const sharedTag = d => { const x = impactOf(d); return x && x.shared ? `화면 ${x.screens.length}곳 공통 수정` : '' }
    function impactHtml (d, x) {
      if (!x) return '<p class="hint">이 결함의 수정 기록을 찾지 못했습니다.</p>'
      const warn = x.shared ? `<div class="impact-warn" role="note">${Icon('layers')}<p><b>고른 결함은 1건이지만, 이 수정을 적용하면 화면 ${x.screens.length}곳의 결함 ${x.fixed.length}건이 함께 바뀝니다.</b> 여러 화면이 함께 쓰는 코드를 고치기 때문입니다.</p></div>` : ''
      return `<section class="impact" aria-labelledby="imp-h"><h3 id="imp-h">이 수정을 적용하면 바뀌는 범위</h3>${warn}
        <dl class="impact-grid">
          <div><dt>바뀌는 파일 ${x.files.length}개</dt><dd><ul>${x.files.map(([fl, n]) => `<li><span class="mono">${esc(fl)}</span> <span class="m">${n}곳 수정</span></li>`).join('')}</ul></dd></div>
          <div><dt>함께 사라지는 결함 ${x.fixed.length}건</dt><dd><ul>${x.fixed.map(y => `<li>${y.missing ? esc(y.id) : `#${y.n} ${esc(y.title)}`}${y.screen ? ` <span class="m">${esc(scrTitle(y.screen))}</span>` : ''}${y.id === d.id ? ' <span class="m">(고른 결함)</span>' : ''}</li>`).join('')}</ul></dd></div>
          <div><dt>영향받는 화면 ${x.screens.length}곳</dt><dd><ul>${x.screens.map(sid => `<li>${esc(scrTitle(sid))}</li>`).join('')}</ul></dd></div>
          <div><dt>다시 잰 범위</dt><dd>이 수정만 넣은 사본으로 등록 화면 ${nScreens}곳, 크기 ${nSizes}개를 다시 재었습니다. 새로 생긴 결함 ${x.regress}건.${x.unchecked.length ? ` 수정 전부터 실패하던 사용자 흐름 ${x.unchecked.length}개(${x.unchecked.slice(0, 3).map(r => esc(`${r.id} ${R.sizeLabel(r.size)}`)).join(', ')})는 이 검증으로 확인하지 못했습니다.` : ''}</dd></div>
        </dl></section>`
    }

    function top () {
      const steps = R.STEPS.map((label, i) => { const n = i + 1; const inner = `<span class="sn">${n < 5 ? Icon('check') : n}</span>${label}`; return n === 5 ? `<li class="now" aria-current="step">${inner}</li>` : n === 4 ? `<li class="done"><a href="#/runs/${esc(id)}">${inner}</a></li>` : n === 3 ? `<li class="done"><a href="#/runs/${esc(id)}/inspect">${inner}</a></li>` : `<li class="done">${inner}</li>` }).join('<li class="sep" aria-hidden="true"></li>')
      const where = (m.local && m.local.project) || (m.targets && m.targets.head && (m.targets.head.ref || m.targets.head.url)) || ''
      const title = String(m.title || '').replace(/\s*·\s*[^·]+\(작업 중\)$/, '')
      return `<header class="top"><a class="mark" href="#/" aria-label="DQA 처음 화면">${R.MARK}dqa</a>
        <div class="crumbs" title="${esc(title)}">${Icon('phone')}<span>${esc(String(where).replace(/^\/Users\/[^/]+/, '~'))}</span><span aria-hidden="true">/</span><b>${esc(title)}</b></div>
        <ol class="steps" aria-label="검사 단계">${steps}</ol>
        <div class="actions"><a class="btn ghost" href="/reports/${esc(id)}">최종 보고서</a></div></header>`
    }

    // 적용 기록이 있으면 되돌리기를 먼저 보여 준다
    function appliedBox () {
      const ap = j.apply
      if (!ap) return ''
      if (ap.undone) return `<div class="banner" role="status">이전 적용(${esc(ap.label)})은 ${esc(new Date(ap.undone).toLocaleString('ko-KR'))}에 되돌렸습니다.</div>`
      return `<section class="panel applied" aria-labelledby="ap-h"><div class="donebox" role="status">${Icon('check')}<h2 id="ap-h" tabindex="-1">${esc(ap.label)}을 적용했습니다</h2>
        <p>${esc(new Date(ap.at).toLocaleString('ko-KR'))}, 파일 ${(ap.files || []).length}개: ${(ap.files || []).map(x => esc(x.file)).join(', ')}. 작업 폴더에서 <code>git diff</code>로 확인하고, 다시 검사하면 결함이 사라졌는지 볼 수 있습니다.</p>
        <div class="row confirmrow"><label class="field"><span>되돌리려면 확인 문구 <b>되돌리기</b>를 입력하세요</span><input id="undotxt" type="text" placeholder="되돌리기" autocomplete="off"></label><button class="btn" id="undo" type="button" disabled>${Icon('arrow')}적용 되돌리기</button></div>
        <p class="hint">적용한 뒤에 그 파일을 다시 고쳤으면 되돌리지 않습니다.</p></div></section>`
    }

    function render () {
      const applied = j.apply && !j.apply.undone
      let chosen = [], ftxt = '', fsub = '', listHtml = '', impact = null
      if (st.mode === 'bundle') {
        chosen = MODES.bundle.off ? [] : bundle
        ftxt = `묶음에 든 수정 ${bundle.length}건, 파일 ${bundleFiles.length}개`; fsub = '하나씩 빼면 다시 검증해야 합니다'
        listHtml = `<ul class="files">${bundleFiles.map(fl => { const l = bundle.filter(d => action(d).replace(/:\d+$/, '') === fl); return `<li><div class="fhead nochk"><span class="fname">${esc(fl)}</span><span class="n">${l.length}건</span></div><ul class="fixes">${l.map(d => row(d, '<span></span>')).join('')}</ul>${diffOf('b:' + fl, patchByFile[fl])}</li>` }).join('')}</ul>${bundle.some(d => !bundleFiles.includes(action(d).replace(/:\d+$/, ''))) ? `<ul class="fixes flat">${bundle.filter(d => !bundleFiles.includes(action(d).replace(/:\d+$/, ''))).map(d => row(d, '<span></span>')).join('')}</ul>` : ''}`
      } else if (st.mode === 'single') {
        const d = single.find(x => x.id === st.one); chosen = d ? [d] : []
        impact = d ? impactOf(d) : null
        ftxt = `개별 검증된 수정 ${single.length}건 중 하나`; fsub = '함께 적용으로만 해결된 것은 고를 수 없습니다'
        listHtml = `<ul class="fixes flat" role="radiogroup" aria-label="적용할 수정 하나">${single.map(x => row(x, `<input type="radio" name="one" value="${esc(x.id)}" ${x.id === st.one ? 'checked' : ''} aria-label="${esc(x.title)}">`)).join('')}</ul>${d ? impactHtml(d, impact) + `<div class="files" id="onediff">${diffOf('s:' + d.id, null)}</div>` : ''}`
      } else {
        ftxt = '다시 고칠 결함 고르기'; fsub = '지금은 고를 수 없습니다'
        listHtml = `<p class="refix-note">${esc(MODES.refix.s)}</p>`
      }
      const alsoIds = new Set(impact ? impact.others.map(x => x.id) : [])
      const na = D.defects.filter(d => !chosen.includes(d) && !alsoIds.has(d.id)).sort((a, b) => RK[a.verdict] - RK[b.verdict] || a.n - b.n)
      const why = d => d.accepted ? '의도한 차이로 표시함' : d.verdict === 'open' ? (d.status_reason || '수정안을 만들지 않음') : d.verdict === 'unmeasured' ? '재지 못해 판정하지 않음' : d.verdict === 'failed' ? '다시 잰 값이 기준 미달' : d.verdict === 'combined' ? '함께 적용으로만 해결, 따로 적용 불가' : '이번에 고르지 않음'
      const JN = R.journeyNote(B, esc, scrTitle)
      const envBox = JN ? `<div class="proofbox partial">${Icon('dash')}<div><b>${esc(JN.short)}</b><span>${esc(JN.text)}</span><ul class="envlist">${JN.list.map(x => `<li>${x}</li>`).join('')}</ul></div></div>` : ''
      const proof = st.mode === 'bundle'
        ? (B.verified ? `<div class="proofbox ok">${Icon('shield')}<div><b>${JN ? '회귀 실패 없음' : '함께 적용 회귀 검증 통과'}</b><span>검증된 수정 ${(f.combined && f.combined.fixed_count) || 0}건을 함께 적용한 사본을 다시 봄, 새로 생긴 결함 ${((f.combined && f.combined.regress) || []).length}건</span></div></div>${envBox}`
          : `<div class="proofbox">${Icon('dash')}<div><b>함께 적용 회귀 검증이 끝나지 않았습니다</b><span>${esc(B.reason || '묶음 결과가 없습니다')}</span></div></div>${envBox}`)
        : st.mode === 'single'
          ? `<div class="proofbox">${Icon('ruler')}<div><b>이 수정의 개별 검증만 있습니다</b><span>${impact ? `이 수정만 넣은 사본으로 등록 화면 ${nScreens}곳, 크기 ${nSizes}개를 다시 재어 새로 생긴 결함 ${impact.regress}건이었습니다. ` : ''}다른 수정과 함께 적용했을 때의 회귀 검증은 아닙니다.</span></div></div>`
          : `<div class="proofbox">${Icon('sparkle')}<div><b>다시 고치기는 아직 열려 있지 않습니다</b><span>수정 기록을 시도마다 보관하는 기능이 생기면 고를 수 있습니다.</span></div></div>`
      const pv = preview.key === pkey() ? preview : { state: 'idle' }
      const pvHtml = !(st.mode === 'bundle' || st.mode === 'single') || !local || !chosen.length ? ''
        : pv.state === 'busy' || pv.state === 'idle' ? '<p class="hint" id="pv" role="status">바뀔 파일을 확인하는 중</p>'
          : pv.state === 'error' ? `<p class="err" id="pv" role="alert">${esc(pv.error)}</p>`
            : pv.state === 'ok' ? `<p class="hint" id="pv">바뀔 파일 ${pv.plan.length}개: ${pv.plan.map(x => esc(x.file)).join(', ')}</p>` : ''
      const pr = j.pr
      let foot = ''
      if (applied) foot = '<p class="hint">위의 적용을 되돌린 뒤에 다른 방식으로 적용할 수 있습니다.</p>'
      else if (st.mode === 'refix' || !chosen.length) foot = `<button class="btn primary lg" id="go" type="button" disabled>${st.mode === 'refix' ? Icon('sparkle') + '다시 고치기 시작' : Icon('check') + '승인'}</button><p class="hint">${st.mode === 'refix' ? '새로 검사한 뒤에 고칠 수 있습니다.' : MODES[st.mode].off ? esc(MODES[st.mode].s) : '적용할 수정을 고르세요.'}</p>`
      else if (local) foot = `<label class="field"><span>확인 문구 <b>적용</b>을 입력하세요</span><input id="applytxt" type="text" placeholder="적용" autocomplete="off"></label><button class="btn primary lg" id="go" type="button" disabled>${Icon('check')}${st.mode === 'single' ? '이 수정만 내 폴더에 적용' : '승인하고 내 폴더에 적용'}</button>${pvHtml}<p class="hint">적용한 뒤 되돌릴 수 있습니다. 검사한 뒤에 바뀐 파일이 있으면 적용하지 않습니다.</p>`
      else if (repo && !(pr && pr.commit)) foot = `<label class="field"><span>PR이 향할 브랜치</span><input id="onto" type="text" value="${esc((pr && pr.base) || (m.build && m.build.ref_name) || '')}" placeholder="예: develop"></label><button class="btn primary lg" id="prep" type="button">${Icon('check')}승인하고 PR 준비</button><p class="hint">내 컴퓨터에서 수정 브랜치와 커밋을 만들고 프로젝트 검사를 돌립니다. 아직 올리지 않습니다.</p>`
      else if (repo && pr.pushed) foot = `<div class="proofbox ok">${Icon('check')}<div><b>초안 PR을 올렸습니다</b><span>${esc(pr.branch)} → ${esc(pr.base)}${pr.url ? `, <a href="${esc(pr.url)}" target="_blank" rel="noopener">PR 열기</a>` : ''}. 병합은 직접 합니다.</span></div></div>`
      else if (repo) {
        const ok = (pr.checks || []).every(k => k.ok)
        foot = `<ol class="checklist">${[['수정 브랜치', pr.branch, true], ['커밋', pr.commit, true], ...(pr.checks || []).map(k => [k.name, k.ok ? '통과' : k.note, k.ok])].map(([l, n, o]) => `<li class="${o ? 'ok' : 'bad'}">${Icon(o ? 'check' : 'x')}<span><b>${esc(l)}</b> <span class="m">${esc(n || '')}</span></span></li>`).join('')}</ol>
          ${j.pr_body ? `<details class="more"><summary>${Icon('chevron')}PR 본문 미리 보기</summary><div><textarea class="copy" readonly aria-label="PR 본문">${esc(j.pr_body)}</textarea></div></details>` : ''}
          <input id="onto" type="hidden" value="${esc(pr.base || '')}"><label class="field"><span>확인 문구 <b>PR 올리기</b>를 입력하세요</span><input id="confirmtxt" type="text" placeholder="PR 올리기" autocomplete="off" ${ok ? '' : 'disabled'}></label>
          <button class="btn primary lg" id="push" type="button" disabled>${Icon('check')}초안 PR 올리기</button><p class="hint">${ok ? `${esc(pr.base)} 위에 새 브랜치를 올리고 초안 PR을 엽니다. 병합은 직접 합니다.` : '프로젝트 검사가 실패해 올릴 수 없습니다.'}</p>`
      }
      if (!applied && !local && !repo && j.fix_patch) foot += `<a class="btn" href="${esc(file(id, 'fix/fix_all.patch'))}" download>패치 파일 받기</a>`
      root.innerHTML = `<div class="rs"><div class="page"><div>${top()}</div><main class="body" id="main">
        <div class="ph"><div><h1>변경사항 승인</h1><p>다시 재기를 통과한 수정만 적용할 수 있습니다. 어떻게 반영할지 고르세요. 승인하기 전에는 내 코드가 바뀌지 않습니다.</p></div></div>
        ${j.task_error && j.task_error.kind === 'fix' ? `<div class="banner" role="alert">최근 수정 실행이 실패했습니다: ${esc(j.task_error.error)}</div>` : ''}
        ${appliedBox()}
        <div class="agrid" id="agrid"><div class="left">
          <fieldset class="modes" id="modes"><legend>무엇을 반영할까요</legend>${Object.entries(MODES).map(([k, x]) => `<label class="opt mode${x.off ? ' off' : ''}"><input type="radio" name="mode" value="${k}" ${st.mode === k ? 'checked' : ''} ${x.off || applied ? 'disabled' : ''} aria-describedby="md-${k}"><div><b>${x.t}</b><span id="md-${k}">${esc(x.s)}</span></div></label>`).join('')}</fieldset>
          <section class="panel" aria-labelledby="ft"><header><h2 id="ft">${esc(ftxt)}</h2><span id="fsub">${esc(fsub)}</span></header><div id="list">${listHtml}</div></section>
          <section class="panel" aria-labelledby="nt"><header><h2 id="nt">적용하지 않는 항목 ${na.length}건</h2><span>이번에 적용하지 않습니다</span></header><ul class="notapplied" id="na">${na.map(d => `<li><span>${esc(d.title)}<span class="m">#${d.n} ${esc(d.rule)}, ${esc(why(d))}</span></span>${vd(d.verdict)}</li>`).join('')}</ul></section>
        </div>
        <aside class="panel sum" aria-labelledby="st"><header><h2 id="st">반영 요약</h2></header>
          ${st.mode === 'single' && impact
            ? `<div class="big"><b id="selN">1</b><span id="selT">개 수정 적용</span></div><p class="scope" id="selScope">고른 결함 1건, 실제로 바뀌는 결함 ${impact.fixed.length}건, 화면 ${impact.screens.length}곳, 파일 ${impact.files.length}개</p>`
            : `<div class="big"><b id="selN">${chosen.length}</b><span id="selT">${st.mode === 'refix' ? '건 다시 고치기' : `건 적용, 파일 ${st.mode === 'bundle' ? (chosen.length ? bundleFiles.length : 0) : filesOf(chosen).length}개`}</span></div>`}
          <div id="proof">${proof}</div>
          <div class="foot">${foot}<a class="btn ghost" id="back" href="#/runs/${esc(id)}">결과로 돌아가기</a></div>
        </aside></div></main></div></div>`
      wire(chosen)
      if (st.mode === 'single' && chosen[0]) loadOneDiff(chosen[0])
      if (local && !applied && chosen.length && (st.mode === 'bundle' || st.mode === 'single') && preview.key !== pkey()) loadPreview()
    }
    const pkey = () => st.mode === 'single' ? 'single:' + st.one : st.mode
    async function loadPreview () {
      const key = pkey(); preview = { key, state: 'busy' }
      const el = root.querySelector('#pv'); if (el) el.textContent = '바뀔 파일을 확인하는 중'
      try {
        const r = await api('/api/apply', { run_id: id, ...(st.mode === 'single' ? { defect: st.one } : {}) })
        preview = { key, state: 'ok', plan: r.plan || [] }
      } catch (e) { preview = { key, state: 'error', error: e.message } }
      if (pkey() !== key) return
      const pv = root.querySelector('#pv'); if (!pv) return
      pv.className = preview.state === 'error' ? 'err' : 'hint'; pv.setAttribute('role', preview.state === 'error' ? 'alert' : 'status')
      pv.textContent = preview.state === 'error' ? preview.error : `바뀔 파일 ${preview.plan.length}개: ${preview.plan.map(x => x.file).join(', ')}`
      const at = root.querySelector('#applytxt'); if (at) at.oninput()
    }
    const diffCache = {}
    async function loadOneDiff (d) {
      const box = root.querySelector('#onediff .diff, #onediff details > div'); if (!box) return
      if (!(d.id in diffCache)) diffCache[d.id] = fetch(file(id, `fix/${(itemOf(d) || { defect_id: d.id }).defect_id}.patch`)).then(r => r.ok ? r.text() : '').catch(() => '')
      const text = await diffCache[d.id]
      const lines = Object.values(splitPatch(text)).flat()
      const target = root.querySelector('#onediff details > div'); if (target && st.one === d.id) target.innerHTML = lines.length ? diffLines(lines) : '<p class="hint">바뀌는 코드를 찾지 못했습니다.</p>'
    }

    function wire (chosen) {
      root.querySelectorAll('input[name=mode]').forEach(r => { r.onchange = () => { st.mode = r.value; render(); const x = root.querySelector(`input[name=mode][value="${st.mode}"]`); if (x) x.focus() } })
      root.querySelectorAll('input[name=one]').forEach(r => { r.onchange = () => { st.one = r.value; render(); const x = root.querySelector(`input[name=one][value="${CSS.escape(st.one)}"]`); if (x) x.focus() } })
      root.querySelectorAll('details[data-d]').forEach(dt => dt.addEventListener('toggle', () => { st.open[dt.dataset.d] = dt.open }))
      const at = root.querySelector('#applytxt'), go = root.querySelector('#go')
      if (at && go) {
        const ready = () => preview.key === pkey() && preview.state === 'ok'
        at.oninput = () => { go.disabled = at.value.trim() !== '적용' || !ready() }
        go.onclick = async () => {
          go.disabled = true
          try {
            const r = await api('/api/apply', { run_id: id, confirm: at.value.trim(), ...(st.mode === 'single' ? { defect: st.one } : {}) })
            toast(r.applied ? `적용했습니다: 파일 ${(r.files || []).length}개` : '적용하지 않았습니다'); preview = { key: null, state: 'idle' }; ctx.reload()
          } catch (e) { toast(e.message); go.disabled = false }
        }
      }
      const ut = root.querySelector('#undotxt'), ub = root.querySelector('#undo')
      if (ut && ub) {
        ut.oninput = () => { ub.disabled = ut.value.trim() !== '되돌리기' }
        ub.onclick = async () => { ub.disabled = true; try { await api('/api/apply', { run_id: id, undo: true, confirm: ut.value.trim() }); toast('적용 전 파일로 되돌렸습니다'); ctx.reload() } catch (e) { toast(e.message); ub.disabled = false } }
      }
      const prep = root.querySelector('#prep')
      if (prep) prep.onclick = async () => { prep.disabled = true; try { await api('/api/pr', { run_id: id, onto: root.querySelector('#onto').value.trim() || undefined }); ctx.reload() } catch (e) { toast(e.message); prep.disabled = false } }
      const ct = root.querySelector('#confirmtxt'), pb = root.querySelector('#push')
      if (ct && pb) {
        ct.oninput = () => { pb.disabled = ct.value.trim() !== 'PR 올리기' }
        pb.onclick = async () => { pb.disabled = true; try { await api('/api/pr', { run_id: id, onto: root.querySelector('#onto').value.trim() || undefined, push: true, confirm: ct.value.trim() }); ctx.reload() } catch (e) { toast(e.message); pb.disabled = false } }
      }
    }
    render()
  }
  return { mount, splitPatch }
})()
