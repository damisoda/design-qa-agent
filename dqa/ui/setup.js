// 환경 진단 화면. 서버의 사용자용 진단(GET /api/doctor?profile=user)만 그린다. 결과를 지어내지 않는다.
// 행 모양: { id, group, name, ok, detail, fix, optional, blocked_by }
window.DqaSetup = (() => {
  // 홈의 준비 표시가 쓰는 '검사를 막는 항목'. 개발용 진단 행(이름 기준)과 사용자 진단 행(optional 기준) 모두 받는다
  const DEV_REQUIRED = ['Node', '크롬', 'playwright-core']
  const blocking = (rows) => (rows || []).filter(r => !r.ok && (r.id ? !r.optional : DEV_REQUIRED.some(k => r.name.startsWith(k))))
  const MARK = () => (window.DqaResults && window.DqaResults.MARK) || ''
  // 최종 프로토타입 setup.html 구조. 위쪽 막대는 결과 화면과 같은 .rs 막대를 쓴다
  const html = () => `<div class="rs"><div class="page"><header class="top"><a class="mark" href="#/" aria-label="DQA 처음 화면">${MARK()}dqa</a>
    <div class="crumbs"><span>설정</span><span aria-hidden="true">/</span><b>검사 환경 진단</b></div>
    <div class="actions" style="margin-left:auto"><a class="btn" href="#/">${Icon('home')}처음 화면으로</a></div></header>
    <main class="diag" aria-labelledby="diag-title">
    <header class="diag-head"><div><h1 id="diag-title">검사 환경 진단</h1><p id="diag-lead">이 컴퓨터에서 검사에 필요한 것을 확인하고 있습니다. 바꾸는 것은 없습니다.</p></div><button class="btn" type="button" id="diag-retry">${Icon('run')}다시 진단</button></header>
    <div id="diag-verdict" role="status" aria-live="polite"><div class="dv busy"><i class="spin" aria-hidden="true"></i><span>확인하는 중입니다.</span></div></div>
    <section class="dfail" id="diag-fixes" aria-label="준비되지 않은 항목"></section>
    <details class="dok" id="diag-oks" hidden><summary id="diag-ok-sum"></summary><ul id="diag-ok-list"></ul></details>
    <section class="privacy" aria-labelledby="pv"><h2 id="pv">데이터는 어디로 가나요</h2><ul>
      <li><b>화면 측정과 원인 찾기</b>는 이 컴퓨터에서 합니다.</li>
      <li><b>Figma 가져오기</b>는 Figma와, <b>저장소 연결과 초안 PR</b>은 GitHub와 데이터를 주고받습니다.</li>
      <li><b>문제 설명과 코드 수정 모델</b>은 설정한 Ollama 주소로 요청을 보냅니다. 그 주소가 이 컴퓨터 밖이면 위 진단에 원격 주소로 표시합니다.</li>
    </ul></section></main></div></div>`
  const cmd = c => `<div class="cmd"><code>${esc(c)}</code><button type="button" data-copy="${esc(c)}" aria-label="${esc(c)} 복사">${Icon('file')}복사</button></div>`
  const render = (rows) => {
    const bad = rows.filter(r => !r.ok && !r.blocked_by)
    const waiting = rows.filter(r => !r.ok && r.blocked_by)
    const ok = rows.filter(r => r.ok)
    const must = bad.filter(r => !r.optional)
    const byId = Object.fromEntries(rows.map(r => [r.id, r]))
    const lead = document.getElementById('diag-lead')
    if (lead) lead.textContent = must.length ? '준비되지 않은 항목만 고치면 됩니다. 고친 뒤 다시 진단하세요.' : bad.length ? '검사할 준비가 됐습니다. 필요할 때만 쓰는 항목이 남았습니다.' : '검사에 필요한 것이 모두 준비됐습니다.'
    document.getElementById('diag-verdict').innerHTML = must.length
      ? `<div class="dv bad">${Icon('x')}<span><b>검사를 시작할 수 없습니다.</b> 아래 ${must.length}개 항목을 먼저 해결하세요.</span></div>`
      : bad.length
        ? `<div class="dv warn">${Icon('decide')}<span><b>검사는 할 수 있습니다.</b> 표시한 항목은 해당 기능을 쓸 때만 필요합니다. <a href="#/">새 검사로</a></span></div>`
        : `<div class="dv ok">${Icon('check')}<span><b>준비됐습니다.</b> <a href="#/">새 검사로</a></span></div>`
    document.getElementById('diag-fixes').innerHTML = [...bad, ...waiting].map(r => r.blocked_by
      ? `<article class="fitem wait"><header><span class="st">${Icon('dash')}</span><h2>${esc(r.name)}</h2><span class="g">${esc(r.group)}</span></header><p class="sub">${esc(byId[r.blocked_by]?.name || '앞 항목')}이 준비되면 확인합니다.</p></article>`
      : `<article class="fitem${r.optional ? ' opt' : ''}"><header><span class="st">${Icon(r.optional ? 'decide' : 'x')}</span><h2>${esc(r.name)}</h2><span class="g">${esc(r.group)}${r.optional ? ', 필요할 때만' : ''}</span></header><p class="sub">${esc(r.detail)}</p>
        ${r.fix || (r.commands || []).length ? `<div class="howto">${r.fix ? `<p>${esc(r.fix)}</p>` : ''}${(r.commands || []).map(cmd).join('')}${r.verify ? `<span class="flabel">확인 방법</span>${cmd(r.verify[0])}<p class="expect">${esc(r.verify[1])}</p>` : ''}</div>` : ''}</article>`).join('')
    const oks = document.getElementById('diag-oks')
    oks.hidden = !ok.length
    document.getElementById('diag-ok-sum').innerHTML = `${Icon('check')}준비된 항목 ${ok.length}개`
    document.getElementById('diag-ok-list').innerHTML = ok.map(r => `<li>${Icon('check')}<span>${esc(r.name)}</span><span class="d">${esc(r.detail)}</span></li>`).join('')
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const mount = async (api, onRows) => {
    const run = async () => {
      const b = document.getElementById('diag-retry'); if (b) b.disabled = true
      document.getElementById('diag-verdict').innerHTML = '<div class="dv busy"><i class="spin" aria-hidden="true"></i><span>확인하는 중입니다.</span></div>'
      try { const rows = await api('/api/doctor?profile=user'); if (!document.getElementById('diag-verdict')) return; render(rows); if (onRows) onRows(rows) }
      catch (e) { if (document.getElementById('diag-verdict')) document.getElementById('diag-verdict').innerHTML = `<div class="dv bad">${Icon('x')}<span><b>진단을 받지 못했습니다.</b> ${esc(e.message)}</span></div>` }
      finally { const b2 = document.getElementById('diag-retry'); if (b2) b2.disabled = false }
    }
    document.getElementById('diag-retry').onclick = run
    document.getElementById('diag-fixes').onclick = async e => {
      const b = e.target.closest('[data-copy]'); if (!b) return
      try { await navigator.clipboard.writeText(b.dataset.copy); b.innerHTML = Icon('check') + '복사함' } catch (err) { const r = document.createRange(); r.selectNodeContents(b.previousElementSibling); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = '선택함, ⌘C' }
      setTimeout(() => { b.innerHTML = Icon('file') + '복사' }, 1600)
    }
    await run()
  }
  return { blocking, html, render, mount }
})()
