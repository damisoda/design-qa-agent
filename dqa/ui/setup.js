// 환경 진단 화면. 서버의 사용자용 진단(GET /api/doctor?profile=user)만 그린다. 결과를 지어내지 않는다.
// 행 모양: { id, group, name, ok, detail, fix, optional, blocked_by }
window.DqaSetup = (() => {
  // 홈의 준비 표시가 쓰는 '검사를 막는 항목'. 개발용 진단 행(이름 기준)과 사용자 진단 행(optional 기준) 모두 받는다
  const DEV_REQUIRED = ['Node', '크롬', 'playwright-core']
  const blocking = (rows) => (rows || []).filter(r => !r.ok && (r.id ? !r.optional : DEV_REQUIRED.some(k => r.name.startsWith(k))))
  const html = () => `<main class="diag" aria-labelledby="diag-title">
    <header class="diag-head"><div><h1 id="diag-title">검사 환경 확인</h1><p>검사에 필요한 도구를 이 컴퓨터에서 확인합니다. 바꾸는 것은 없습니다.</p></div><button class="btn" type="button" id="diag-retry">${Icon('history')}다시 확인</button></header>
    <div id="diag-verdict" role="status" aria-live="polite"><div class="dv busy"><i class="spin" aria-hidden="true"></i><span>확인하는 중입니다.</span></div></div>
    <div class="fixes" id="diag-fixes"></div>
    <details class="dok" id="diag-oks" hidden><summary id="diag-ok-sum"></summary><ul id="diag-ok-list"></ul></details>
    <section class="privacy" aria-labelledby="pv"><h2 id="pv">어디로 데이터가 가나요?</h2><ul>
      <li>화면 측정과 원인 찾기는 이 컴퓨터에서 합니다.</li>
      <li>Figma 시안을 가져오면 Figma와, 저장소를 연결하거나 PR을 만들면 GitHub와 데이터를 주고받습니다.</li>
      <li>문제 설명 모델은 설정한 Ollama 주소로 요청을 보냅니다. 그 주소가 이 컴퓨터 밖이면 아래에 원격 주소로 표시합니다.</li>
    </ul></section></main>`
  const render = (rows) => {
    const bad = rows.filter(r => !r.ok && !r.blocked_by)
    const waiting = rows.filter(r => !r.ok && r.blocked_by)
    const ok = rows.filter(r => r.ok)
    const must = bad.filter(r => !r.optional)
    const byId = Object.fromEntries(rows.map(r => [r.id, r]))
    document.getElementById('diag-verdict').innerHTML = must.length
      ? `<div class="dv bad">${Icon('x')}<span><b>검사를 시작할 수 없습니다.</b> 아래 ${must.length}개 항목을 먼저 해결하세요.</span></div>`
      : bad.length
        ? `<div class="dv warn">${Icon('decide')}<span><b>검사는 할 수 있습니다.</b> 표시한 항목은 해당 기능을 쓸 때만 필요합니다.</span></div>`
        : `<div class="dv ok">${Icon('check')}<span><b>준비됐습니다.</b> <a href="#/">검사할 대상 고르기</a></span></div>`
    document.getElementById('diag-fixes').innerHTML = [...bad, ...waiting].map(r => r.blocked_by
      ? `<article class="fitem wait"><header><span class="st">${Icon('dash')}</span><h2>${esc(r.name)}</h2><span class="g">${esc(r.group)}</span></header><p class="sub">${esc(byId[r.blocked_by]?.name || '앞 항목')}을 해결하면 확인합니다.</p></article>`
      : `<article class="fitem${r.optional ? ' opt' : ''}"><header><span class="st">${Icon(r.optional ? 'decide' : 'x')}</span><h2>${esc(r.name)}</h2><span class="g">${esc(r.group)}${r.optional ? ', 필요할 때만' : ''}</span></header><p class="sub">${esc(r.detail)}</p>${r.fix ? `<p class="sub how">${esc(r.fix)}</p>` : ''}</article>`).join('')
    const oks = document.getElementById('diag-oks')
    oks.hidden = !ok.length
    document.getElementById('diag-ok-sum').innerHTML = `${Icon('check')}통과 ${ok.length}개`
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
    await run()
  }
  return { blocking, html, render, mount }
})()
