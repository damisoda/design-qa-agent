// 새 검사 1단계(프로젝트 연결, #/)와 2단계(화면 확인, #/new/screens). 최종 프로토타입 home.html, screens.html 구조를 따른다.
// 쓰는 API: /api/figma/open, /api/figma/watch, /api/figma/import, /api/designs, /api/designs/artifact,
// /api/local/inspect, /api/local/connect, /api/check, /api/linked-review/figma, /api/linked-review/github, /api/runs?view=history
const DqaStart = (() => {
  const KEY = 'dqa.start'
  const KINDS = {
    mobile: { label: '모바일 앱', icon: 'phone', sizes: ['390x844', '375x667'], extra: '430x932' },
    web: { label: '데스크톱 웹', icon: 'monitor', sizes: ['1440x900', '1280x800'], extra: '1920x1080' }
  }
  const HOW = {
    folder: ['폴더 경로', '/Users/me/work/my-app', '폴더를 복사해 검사합니다. 원래 폴더는 승인 전까지 바뀌지 않습니다.'],
    repo: ['저장소', 'https://github.com/owner/repo 또는 PR 링크', 'PR 링크를 넣으면 그 PR에서 바뀐 화면만 검사합니다. 내 브랜치는 바뀌지 않습니다.'],
    url: ['주소', 'http://localhost:3000', '이미 실행 중인 화면을 잽니다. 코드를 고치려면 폴더를 연결하세요.']
  }
  const sz = s => String(s).replace('x', '×')
  const tilde = p => String(p || '').replace(/^\/Users\/[^/]+/, '~')
  const base = p => String(p || '').split('/').filter(Boolean).pop() || ''
  const MARK = () => (window.DqaResults && DqaResults.MARK) || ''

  let S = load()
  function load () { try { return { ...fresh(), ...(JSON.parse(sessionStorage.getItem(KEY)) || {}) } } catch (e) { return fresh() } }
  function fresh () {
    let last = ''; try { last = localStorage.getItem('dqa.local') || '' } catch (e) {}
    return { figma: null, how: 'folder', implValue: last, impl: null, kind: null, sizes: {}, fix: true, adv: false, rows: {}, url: '' }
  }
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(S)) } catch (e) {} }

  // 화면 단위 상태(저장하지 않음)
  let L = { designs: null, err: {}, figmaBusy: false, picker: '', files: [], session: null, launch: null, lastReady: '', all: false }
  let timer = null; let poll = null; let gen = 0
  function close () { gen++; clearInterval(timer); timer = null; clearTimeout(poll); poll = null }

  const designsOf = () => (S.figma ? (L.designs || []).filter(d => S.figma.designs.includes(d.name)).sort((a, b) => String(a.frame).localeCompare(String(b.frame), 'ko', { numeric: true })) : [])
  const designBaseW = d => Number(String(d.base || '').split('x')[0]) || 0
  function autoKind () {
    if (S.kind) return S.kind
    const ds = designsOf()
    return ds.length && ds.some(d => designBaseW(d) > 1000) ? 'web' : 'mobile'
  }
  function sizesOf (kind) {
    if (!S.sizes[kind]) {
      const own = [...new Set(designsOf().map(d => d.base).filter(b => /^\d+x\d+$/.test(b || '')))]
      S.sizes[kind] = Object.fromEntries([...new Set([...KINDS[kind].sizes, ...own.filter(b => (designBaseW({ base: b }) > 1000) === (kind === 'web'))])].map(s => [s, true]))
    }
    return S.sizes[kind]
  }
  const onSizes = kind => Object.entries(sizesOf(kind)).filter(([, v]) => v).map(([k]) => k)
  const canFix = () => S.how !== 'url'

  // ── 1단계 ─────────────────────────────────────────────
  function home (root, ctx) {
    close(); const my = gen
    const { api, esc, readyLink } = ctx
    S = load()
    if (!L.designs) api('/api/designs').then(j => { L.designs = j.designs || []; if (my === gen) render() }).catch(() => { L.designs = [] })
    root.innerHTML = `<div class="rs"><div class="page hm2-body"><a class="skip" href="#figma">Figma 주소 입력으로 건너뛰기</a>
      <header class="top"><a class="mark" href="#/" aria-label="DQA 처음 화면">${MARK()}dqa</a><div class="actions">${readyLink()}<a class="ready" href="#/recipes">화면 레시피</a></div></header>
      <main class="hm2">
        <header class="hm2-head"><h1>어떤 디자인을 검사할까요?</h1><p>디자인과 코드를 연결하면 DQA가 차이를 찾아 드립니다.</p></header>
        <section class="connect" aria-label="검사 연결">
          <div class="crow" id="srcF"><span class="cic">${Icon('frame')}</span><div class="cbody" id="bodyF"></div></div>
          <div class="crow" id="srcI"><span class="cic">${Icon('code')}</span><div class="cbody" id="bodyI"></div></div>
          <div class="adv" id="adv" hidden></div>
          <footer class="cfoot">
            <button class="linkbtn subtle" id="advBtn" type="button" aria-expanded="false" aria-controls="adv"></button>
            <span class="grow"></span>
            <p class="hint" id="goHint" aria-live="polite"></p>
            <a class="btn primary lg" id="next" href="#" aria-disabled="true">프로젝트 연결${Icon('arrow')}</a>
          </footer>
        </section>
        <section class="recent2" aria-labelledby="rt"><h2 id="rt">최근 검사</h2><ul id="runs"><li class="hint">기록을 읽는 중</li></ul><button class="linkbtn" id="allRuns" type="button" aria-expanded="false" hidden></button></section>
      </main></div></div>`
    const $ = s => root.querySelector(s)

    function err (k, msg) { L.err[k] = msg || '' }
    function renderFigma () {
      const b = $('#bodyF'); if (!b) return
      $('#srcF').classList.toggle('done', !!S.figma)
      if (S.figma) {
        const n = S.figma.source === 'link' ? S.figma.frames : S.figma.designs.length
        b.innerHTML = `<span class="ct">Figma 디자인</span><div class="got"><span class="ok">${Icon('check')}</span><b>${esc(S.figma.label)}</b><span class="m">화면 프레임 ${n}개</span><button class="linkbtn subtle" type="button" data-undo="figma">바꾸기</button></div>`
        return
      }
      const repo = S.how === 'repo'
      const files = L.files || []
      const live = !repo && (L.figmaBusy || L.session) ? `<div class="figlive" role="status" aria-live="polite"><p class="hint">${esc(DqaFigma.connectionMessage(L.fs || {}, files, false))}</p>${DqaFigma.guide(L.fs || {}, files)}
        ${files.map(f => `<div class="figfile"><b>${esc(f.file)}</b><span class="hint">${esc(f.page)}, ${f.frames.length ? `프레임 ${f.frames.length}개 선택됨` : 'Figma에서 프레임을 선택하세요'}</span>
          ${f.frames.length ? `<span class="hint mono">${f.frames.slice(0, 6).map(x => esc(x.name)).join(', ')}${f.frames.length > 6 ? ` 외 ${f.frames.length - 6}개` : ''}</span>` : ''}
          <button class="btn sm" type="button" data-import="${esc(f.id)}" ${!f.frames.length || (L.session && L.session.state === 'exporting') ? 'disabled' : ''}>${f.frames.length ? `${f.frames.length}개 가져오기` : '가져오기'}</button></div>`).join('')}</div>` : ''
      const picker = L.picker === 'recent' ? recentPicker() : L.picker === 'artifact' ? `<div class="field"><label class="flabel" for="artDir">Claude 아티팩트 화면 폴더</label><div class="irow2"><input class="input" id="artDir" autocomplete="off" placeholder="/Users/me/Downloads/my-artifact" value="${esc(L.artDir || '')}"><button class="btn" type="button" id="artGo">가져오기</button></div><p class="hint">화면 HTML(*.dc.html)이 있는 폴더입니다. claude.ai에 직접 접속하지 않습니다.</p></div>` : ''
      b.innerHTML = `<label class="ct" for="figma">Figma 디자인</label>
        <div class="field"><div class="irow2"><input class="input" id="figma" type="url" inputmode="url" autocomplete="off" placeholder="Figma 파일 또는 프레임 링크를 붙여 넣으세요" aria-describedby="figErr figHint" value="${esc(S.url || '')}" ${L.err.figma ? 'aria-invalid="true"' : ''}><button class="btn" id="figGo" type="button" ${L.figmaBusy ? 'disabled' : ''}>${L.figmaBusy ? '연결 중' : '불러오기'}</button></div>
          <p class="err" id="figErr" ${L.err.figma ? '' : 'hidden'}>${L.err.figma ? Icon('x') + esc(L.err.figma) : ''}</p>
          <p class="hint" id="figHint">${repo ? '저장소 검사는 이 링크의 화면 프레임을 모두 찾습니다.' : 'Figma 앱의 dqa 플러그인에서 선택한 프레임을 가져옵니다.'}${` <button class="linkbtn" id="recentBtn" type="button" aria-expanded="${L.picker === 'recent'}">이미 가져온 시안 쓰기</button> <button class="linkbtn" id="artBtn" type="button" aria-expanded="${L.picker === 'artifact'}">Claude 아티팩트에서 가져오기</button>`}</p>
        </div>${live}${picker}`
    }
    function recentPicker () {
      if (!L.designs) return '<p class="hint">시안 목록을 읽는 중</p>'
      if (!L.designs.length) return '<p class="hint">아직 가져온 시안이 없습니다. Figma 링크를 넣고 불러오기를 누르세요.</p>'
      const groups = {}
      for (const d of L.designs) { const k = d.group || d.file || 'Figma 내보내기'; (groups[k] = groups[k] || []).push(d) }
      return `<ul class="recentdesigns">${Object.entries(groups).map(([k, ds]) => {
        const at = ds.map(d => d.saved_at).filter(Boolean).sort().pop()
        return `<li><span><b>${esc(k === 'artifact' ? 'Claude 아티팩트' : k)}</b><span class="hint">프레임 ${ds.length}개${at ? `, ${esc(ctx.when(at))} 가져옴` : ''}</span></span><button class="btn sm" type="button" data-group="${esc(k)}">이 시안 쓰기</button></li>`
      }).join('')}</ul>`
    }
    function renderImpl () {
      const b = $('#bodyI'); if (!b) return
      $('#srcI').classList.toggle('done', !!S.impl)
      if (S.impl) {
        const i = S.impl
        const m = i.how === 'folder' ? `화면 후보 ${i.info.screens.length}개${i.info.kind && i.info.kind !== 'unknown' ? `, ${esc(i.info.kind)} 프로젝트` : ''}`
          : i.how === 'repo' ? (i.repo.pull ? `PR #${esc(i.repo.pull.number)}, 바뀐 파일 ${esc(i.repo.pull.files.length)}개` : `${esc(i.repo.branch || '')}${i.repo.can_publish ? ', 초안 PR 가능' : ''}`) : '등록된 화면 레시피로 잽니다, 코드는 고치지 않음'
        b.innerHTML = `<span class="ct">구현 프로젝트</span><div class="got"><span class="ok">${Icon('check')}</span><b class="mono" title="${esc(i.how === 'folder' ? i.info.local : i.value)}">${esc(i.how === 'folder' ? tilde(i.info.local) : i.how === 'repo' ? i.repo.repo + (i.repo.pull ? ' #' + i.repo.pull.number : '') : i.value)}</b><span class="m">${m}</span><button class="linkbtn subtle" type="button" data-undo="impl">바꾸기</button></div>`
        return
      }
      const [l, ph, hint] = HOW[S.how]
      b.innerHTML = `<div class="ct-row"><label class="ct" for="impl">구현 프로젝트</label>
        <span class="seg sm" role="group" aria-label="가져올 곳" id="how">${[['folder', '내 컴퓨터 폴더'], ['repo', 'GitHub 저장소'], ['url', '실행 중인 주소']].map(([k, t]) => `<button type="button" data-h="${k}" aria-pressed="${S.how === k}">${t}</button>`).join('')}</span></div>
        <div class="field"><div class="irow2"><input class="input" id="impl" type="text" autocomplete="off" aria-label="구현 프로젝트 ${l}" placeholder="${ph}" value="${esc(S.implValue || '')}" aria-describedby="implErr implHint" ${L.err.impl ? 'aria-invalid="true"' : ''}><button class="btn" id="implGo" type="button" ${L.implBusy ? 'disabled' : ''}>${L.implBusy ? '확인 중' : '연결'}</button></div>
          <p class="err" id="implErr" ${L.err.impl ? '' : 'hidden'}>${L.err.impl ? Icon('x') + esc(L.err.impl) : ''}</p>
          <p class="hint" id="implHint">${hint}</p></div>`
    }
    function renderAdv () {
      const kind = autoKind(); const K = KINDS[kind]; const Z = sizesOf(kind)
      const on = onSizes(kind)
      $('#adv').hidden = !S.adv; $('#advBtn').setAttribute('aria-expanded', S.adv)
      $('#advBtn').innerHTML = `${Icon('chevron')}고급 검사 설정<span class="adv-sum">${S.how === 'repo' ? '시안 크기로 잼, 다음 화면에서 정함' : `${K.label}, ${on.length ? on.map(sz).join(', ') : '크기 없음'}${S.fix && canFix() ? '' : ', 고치지 않음'}`}</span>`
      if (S.how === 'repo') { $('#adv').innerHTML = '<p class="hint">저장소 검사는 다음 화면에서 크기와 초안 PR 여부를 정합니다.</p>'; return }
      $('#adv').innerHTML = `<div class="adv-row"><span class="flabel" id="kl">검사할 화면</span>
          <span class="seg" role="group" aria-labelledby="kl" id="kind">${Object.entries(KINDS).map(([k, v]) => `<button type="button" data-k="${k}" aria-pressed="${k === kind}">${Icon(v.icon)}${v.label}</button>`).join('')}</span>
          <span class="hint">${S.kind ? '직접 골랐습니다.' : '시안 프레임 폭으로 자동으로 고릅니다.'}</span></div>
        <div class="adv-row"><span class="flabel" id="sl">화면 크기</span>
          <span class="chips" role="group" aria-labelledby="sl" id="sizes">${Object.keys(Z).map(s => `<button type="button" class="chip" data-s="${s}" aria-pressed="${Z[s]}" aria-label="${sz(s)} ${Z[s] ? '검사함' : '빼기로 함'}">${sz(s)}</button>`).join('')}${Z[K.extra] === undefined ? `<button type="button" class="chip add" id="addSize">${sz(K.extra)} 더하기</button>` : ''}</span>
          <span class="hint">다음 단계에서도 바꿀 수 있습니다.</span></div>
        <div class="adv-row"><label class="chk"><input type="checkbox" id="fix" ${S.fix && canFix() ? 'checked' : ''} ${canFix() ? '' : 'disabled'}>차이를 찾으면 코드를 사본에서 고치고 다시 재기</label>${canFix() ? '' : '<span class="hint">실행 중인 주소는 코드를 고치지 않습니다.</span>'}</div>`
    }
    function renderGo () {
      const ready = !!(S.figma && S.impl && (S.how === 'repo' || onSizes(autoKind()).length))
      const n = $('#next'); n.setAttribute('aria-disabled', !ready); n.href = ready ? (S.how === 'repo' ? '#/connect' : '#/new/screens') : '#'
      $('#goHint').textContent = ready || (!S.figma && !S.impl) ? '' : !S.figma ? 'Figma 디자인이나 저장한 시안을 고르세요.' : !S.impl ? '구현 프로젝트를 연결하세요.' : '고급 검사 설정에서 크기를 하나 이상 고르세요.'
    }
    function render () { if (my !== gen) return; renderFigma(); renderImpl(); renderAdv(); renderGo(); save() }

    // Figma 플러그인 연결: 열기 요청 뒤 선택을 따라가다 가져오기가 끝나면 그 프레임들을 시안으로 쓴다
    async function tick () {
      if (my !== gen) return
      try {
        const j = await api('/api/figma/watch', {})
        if (my !== gen) return
        const session = L.session && j.session && j.session.id === L.session.id ? j.session : (j.session || L.session)
        L.session = session; L.files = j.files || []
        if (session && session.launch) L.fs = { ...(L.fs || {}), figmaLaunch: session.launch, figmaSelecting: true }
        if (session && session.state === 'error') err('figma', session.error || 'Figma에서 프레임을 가져오지 못했습니다.')
        if (session && session.state === 'ready' && (session.saved || []).length && session.request_id !== L.lastReady && L.importing) {
          L.lastReady = session.request_id; L.importing = false
          L.designs = (await api('/api/designs')).designs || []
          const names = session.saved.map(x => x.name)
          const first = L.designs.find(d => d.name === names[0])
          S.figma = { source: 'figma', label: (first && first.file) || (L.files[0] && L.files[0].file) || 'Figma 프레임', designs: names, url: S.url || '' }
          S.kind = null; S.sizes = {}; S.rows = {}
          stopFigma(); ctx.toast(`Figma 프레임 ${names.length}개를 가져왔습니다`)
        }
      } catch (e) { L.fs = { ...(L.fs || {}), figmaError: '' } }
      render()
    }
    function stopFigma () { clearInterval(timer); timer = null; L.figmaBusy = false; L.session = null; L.files = []; L.fs = null }

    async function figmaGo () {
      const v = (($('#figma') || {}).value || '').trim(); S.url = v
      if (v && !/^https:\/\/(www\.)?figma\.com\/(design|file|proto)\//.test(v)) { err('figma', 'Figma 파일 주소가 아닙니다. https://www.figma.com/design/ 으로 시작하는 링크를 붙여 넣으세요.'); return render() }
      err('figma', '')
      if (S.how === 'repo') {
        if (!v) { err('figma', 'Figma 링크를 붙여 넣으세요.'); return render() }
        L.figmaBusy = true; render()
        try { const j = await api('/api/linked-review/figma', { url: v }); S.figma = { source: 'link', label: `Figma 파일 ${j.files}개`, frames: j.frames, designs: [], url: j.url || v, raw: j } } catch (e) { err('figma', e.message) }
        L.figmaBusy = false; return render()
      }
      L.figmaBusy = true; L.picker = ''; L.fs = { figmaOpening: true, figmaSelecting: true }; render()
      try {
        const j = await api('/api/figma/open', { url: v, launch_plugin: true })
        L.session = j.session; L.files = j.files || []; L.fs = { figmaSelecting: true, figmaLaunch: j.session && j.session.launch, figmaOpenRequested: true }
      } catch (e) { err('figma', e.message); L.figmaBusy = false; L.fs = null; return render() }
      L.figmaBusy = false; clearInterval(timer); timer = setInterval(tick, 1000); tick()
    }
    async function figmaImport (clientId, btn) {
      btn.disabled = true
      try {
        const j = await api('/api/figma/import', { session_id: L.session && L.session.id, client_id: clientId })
        L.session = j.session; L.importing = true; L.lastReady = ''; L.fs = { ...(L.fs || {}), figmaImporting: true }
        if (!timer) timer = setInterval(tick, 1000)
      } catch (e) { err('figma', e.message); render() }
    }
    async function artifactGo () {
      const dir = (($('#artDir') || {}).value || '').trim(); L.artDir = dir
      if (!dir.startsWith('/')) { err('figma', '아티팩트 폴더의 전체 경로를 넣어 주세요.'); return render() }
      L.figmaBusy = true; err('figma', ''); render()
      try {
        const r = await api('/api/designs/artifact', { dir })
        L.designs = (await api('/api/designs')).designs || []
        S.figma = { source: 'artifact', label: `${base(dir)} 아티팩트`, designs: (r.designs || []).map(d => d.name) }
        S.kind = null; S.sizes = {}; S.rows = {}; L.picker = ''
      } catch (e) { err('figma', e.message) }
      L.figmaBusy = false; render()
    }
    async function implGo () {
      const v = (($('#impl') || {}).value || '').trim(); S.implValue = v
      if (!v) { err('impl', HOW[S.how][0] + '를 입력하세요.'); return render() }
      if (S.how === 'url') {
        let u = null; try { u = new URL(v) } catch (e) {}
        if (!u || !/^https?:$/.test(u.protocol) || !['localhost', '127.0.0.1'].includes(u.hostname)) { err('impl', '이 컴퓨터의 주소(http://localhost 또는 http://127.0.0.1)만 검사할 수 있습니다.'); return render() }
        err('impl', ''); S.impl = { how: 'url', value: u.href }; S.fix = false; S.rows = {}; return render()
      }
      if (S.how === 'folder' && !v.startsWith('/')) { err('impl', '폴더의 전체 경로는 /로 시작해야 합니다.'); return render() }
      if (S.how === 'repo' && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\/pull\/\d+(\/(files|commits|checks)?)?)?\/?$/.test(v)) { err('impl', 'https://github.com/owner/repo 또는 PR 링크 모양으로 입력하세요.'); return render() }
      L.implBusy = true; err('impl', ''); render()
      try {
        if (S.how === 'folder') {
          const info = await api('/api/local/inspect', { local: v })
          if (info.build_error) throw new Error(info.build_error)
          if (!info.screens.length) throw new Error('이 폴더에서 화면 주소를 찾지 못했습니다. 다른 폴더를 넣거나 .dqa.json에 화면을 등록하세요.')
          S.impl = { how: 'folder', value: v, info }; S.rows = {}
          try { localStorage.setItem('dqa.local', v) } catch (e) {}
        } else {
          const repo = await api('/api/linked-review/github', { url: v })
          S.impl = { how: 'repo', value: v, repo }
        }
      } catch (e) { err('impl', e.message) }
      L.implBusy = false; render()
    }

    root.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return
      if (e.target.id === 'figma') { e.preventDefault(); figmaGo() }
      if (e.target.id === 'impl') { e.preventDefault(); implGo() }
      if (e.target.id === 'artDir') { e.preventDefault(); artifactGo() }
    })
    root.addEventListener('input', e => { if (e.target.id === 'figma') S.url = e.target.value; if (e.target.id === 'impl') S.implValue = e.target.value; if (e.target.id === 'artDir') L.artDir = e.target.value })
    root.addEventListener('change', e => { if (e.target.id === 'fix') { S.fix = e.target.checked; render() } })
    root.addEventListener('click', e => {
      const t = e.target
      if (t.closest('#figGo')) return figmaGo()
      if (t.closest('#implGo')) return implGo()
      if (t.closest('#artGo')) return artifactGo()
      if (t.closest('#recentBtn')) { L.picker = L.picker === 'recent' ? '' : 'recent'; stopFigma(); return render() }
      if (t.closest('#artBtn')) { L.picker = L.picker === 'artifact' ? '' : 'artifact'; stopFigma(); render(); return $('#artDir') && $('#artDir').focus() }
      const imp = t.closest('[data-import]'); if (imp) return figmaImport(imp.dataset.import, imp)
      const g = t.closest('[data-group]'); if (g) {
        const ds = L.designs.filter(d => (d.group || d.file || 'Figma 내보내기') === g.dataset.group)
        S.figma = { source: 'recent', label: g.dataset.group === 'artifact' ? 'Claude 아티팩트' : g.dataset.group, designs: ds.map(d => d.name) }
        S.kind = null; S.sizes = {}; S.rows = {}; L.picker = ''; return render()
      }
      const u = t.closest('[data-undo]'); if (u) {
        if (u.dataset.undo === 'figma') { S.figma = null; S.kind = null; S.sizes = {} } else S.impl = null
        S.rows = {}; render(); const f = $(u.dataset.undo === 'figma' ? '#figma' : '#impl'); return f && f.focus()
      }
      const h = t.closest('#how button'); if (h) {
        S.how = h.dataset.h; S.implValue = S.how === 'folder' ? (localStorage.getItem('dqa.local') || '') : ''; err('impl', '')
        if (S.how === 'url') S.fix = false; else S.fix = true
        // Figma 링크로 연결한 것은 흐름마다 받는 모양이 달라 다시 연결한다. 저장한 시안과 아티팩트는 어느 흐름에서나 쓴다
        if (S.figma && ((S.figma.source === 'link' && S.how !== 'repo') || (S.figma.source === 'figma' && S.how === 'repo'))) S.figma = null
        stopFigma(); render(); return $('#impl') && $('#impl').focus()
      }
      if (t.closest('#advBtn')) { S.adv = !S.adv; return render() }
      const k = t.closest('#kind button'); if (k) { S.kind = k.dataset.k; return render() }
      const c = t.closest('#sizes .chip[data-s]'); if (c) { const Z = sizesOf(autoKind()); Z[c.dataset.s] = !Z[c.dataset.s]; render(); const n = $(`#sizes [data-s="${c.dataset.s}"]`); return n && n.focus() }
      if (t.closest('#addSize')) { sizesOf(autoKind())[KINDS[autoKind()].extra] = true; return render() }
      const nx = t.closest('#next'); if (nx) {
        if (nx.getAttribute('aria-disabled') === 'true') { e.preventDefault(); return ctx.toast($('#goHint').textContent || 'Figma 디자인과 구현 프로젝트를 모두 연결하세요.') }
        if (S.how === 'repo') {
          e.preventDefault()
          const lr = S.figma.source === 'link' ? { figma: S.figma.raw } : { design: { label: S.figma.label, designs: S.figma.designs } }
          try { sessionStorage.setItem('dqa.linked-review', JSON.stringify({ ...lr, github: S.impl.repo, publish: false })) } catch (er) {}
          location.hash = '#/connect'
        }
      }
      if (t.closest('#allRuns')) { L.all = !L.all; return runs() }
    })

    // 최근 검사: 상태 문구는 서버 보고서 판정(row.label)을 그대로 쓴다
    let rowsCache = null
    async function runs () {
      if (!rowsCache) { try { rowsCache = (await api('/api/runs?view=history')).runs || [] } catch (e) { rowsCache = [] } }
      if (my !== gen) return
      const H = L.all ? rowsCache : rowsCache.slice(0, 3)
      const tone = r => ['attention', 'mapping'].includes(r.state) ? `<span class="act">${esc(r.label)}</span>`
        : ['verified', 'published', 'inspected'].includes(r.state) ? `<span class="clean">${Icon('check')}${esc(r.label)}</span>` : `<span class="muted">${esc(r.label)}</span>`
      $('#runs').innerHTML = H.length ? H.map(r => `<li><a href="${esc(r.report_url)}"><span class="ki">${Icon(r.pr ? 'branch' : 'file')}</span><span class="t">${esc(r.title)}</span><span class="w">${esc(ctx.when(r.started))}</span><span class="s">${tone(r)}</span>${Icon('chevron')}</a></li>`).join('')
        : '<li class="hint">아직 검사 기록이 없습니다. 위에서 디자인과 구현을 연결하면 결과가 여기에 쌓입니다.</li>'
      const all = $('#allRuns'); all.hidden = rowsCache.length <= 3
      all.textContent = L.all ? '접기' : `전체 기록 보기 (${rowsCache.length}건)`; all.setAttribute('aria-expanded', L.all)
      clearTimeout(poll)
      if (rowsCache.some(r => r.state === 'running')) poll = setTimeout(() => { rowsCache = null; runs() }, 4000)
    }
    render(); runs()
  }

  // ── 2단계 ─────────────────────────────────────────────
  // 짝짓기 순서: 저장된 연결, 시안을 만든 파일과 같은 이름의 화면, 이름 유사도(DqaTarget.matchScore). 화면 하나는 한 프레임에만
  function pair (ds, screens, bindings) {
    const used = new Set(); const out = {}
    const T = typeof DqaTarget !== 'undefined' ? DqaTarget : require('./target')
    const skipS = T.common(screens.map(s => s.title)); const skipD = T.common(ds.map(d => d.frame))
    for (const d of ds) {
      const b = (bindings || []).find(x => x.design === d.name && screens.some(s => s.id === x.id) && !used.has(x.id))
      if (b) { used.add(b.id); out[d.name] = { screen: b.id, path: b.path, how: 'saved' } }
    }
    for (const d of ds) {
      if (out[d.name] || !d.file) continue
      const s = screens.find(x => !used.has(x.id) && base(x.path) === base(d.file))
      if (s) { used.add(s.id); out[d.name] = { screen: s.id, how: 'file' } }
    }
    for (const d of ds) {
      if (out[d.name]) continue
      const best = screens.filter(s => !used.has(s.id)).map(s => ({ s, v: T.matchScore(s.title, d.frame, skipS, skipD) })).sort((a, b) => b.v - a.v)[0]
      if (best && best.v >= 0.5) { used.add(best.s.id); out[d.name] = { screen: best.s.id, how: 'name' } } else out[d.name] = { screen: '', how: 'none' }
    }
    return out
  }
  const dynParts = p => { const m = String(p).match(/^(.*?)(:[\w-]+|\[[^\]]+\])(.*)$/); return m ? { pre: m[1], param: m[2].replace(/^:|^\[|\]$/g, ''), rest: m[3] } : null }

  async function screens (root, ctx) {
    close(); const my = gen
    const { api, esc, OPT } = ctx
    S = load()
    if (!S.figma || !S.impl || S.how === 'repo') { location.replace('#/'); return }
    root.innerHTML = `<div class="rs"><div class="page"><div id="sc-top"></div><main class="body"><p class="hint">화면 목록과 시안을 읽는 중</p></main></div></div>`
    let screensList = []; let bindings = []; let loadErr = ''
    try {
      const [dj, info] = await Promise.all([api('/api/designs'), S.how === 'folder' ? api('/api/local/inspect', { local: S.impl.info.local }) : Promise.resolve(null)])
      L.designs = dj.designs || []
      if (info) { S.impl.info = info; screensList = info.screens; bindings = info.bindings || [] } else screensList = (OPT.recipes || []).map(r => ({ id: r.id, title: r.title, path: r.id, registered: true, recipe: true }))
    } catch (e) { loadErr = e.message }
    if (my !== gen) return
    const ds = designsOf()
    const kind = autoKind(); const K = KINDS[kind]; const Z = sizesOf(kind)
    // 처음 들어오면 자동으로 짝짓는다. 사용자가 바꾼 값(S.rows)은 그대로 둔다
    const auto = pair(ds, screensList, bindings)
    for (const d of ds) if (!S.rows[d.name]) S.rows[d.name] = { on: true, screen: auto[d.name].screen, how: auto[d.name].how, path: auto[d.name].path || '', value: '' }
    save()
    const TS = kind === 'web' ? 0.07 : 0.115
    const $ = s => root.querySelector(s)
    const scr = id => screensList.find(s => s.id === id)
    const project = S.how === 'folder' ? (S.impl.info.name || base(S.impl.info.local)) : S.impl.value
    const stepsTop = () => {
      const labels = ['프로젝트 연결', '화면 확인', '검사 진행', '결과 확인', '변경 승인']
      const steps = labels.map((label, i) => { const n = i + 1; const inner = `<span class="sn">${n < 2 ? Icon('check') : n}</span>${label}`; return n === 2 ? `<li class="now" aria-current="step">${inner}</li>` : n === 1 ? `<li class="done"><a href="#/">${inner}</a></li>` : `<li>${inner}</li>` }).join('<li class="sep" aria-hidden="true"></li>')
      return `<header class="top"><a class="mark" href="#/" aria-label="DQA 처음 화면">${MARK()}dqa</a>
        <div class="crumbs" title="${esc(project)}">${Icon(K.icon)}<span>${esc(project)}</span><span aria-hidden="true">/</span><b>${esc(S.figma.label)}</b></div>
        <ol class="steps" aria-label="검사 단계">${steps}</ol><div class="actions"></div></header>`
    }
    function pathOf (r) {
      const s = scr(r.screen); if (!s) return ''
      if (s.recipe) return s.path
      const dp = dynParts(s.path)
      if (dp) return r.value.trim() ? dp.pre + r.value.trim() + dp.rest : ''
      return (r.path || s.path).trim()
    }
    function status (d) {
      const r = S.rows[d.name]
      if (r.on === false) return ['off', 'dash', '검사에서 뺌']
      const s = scr(r.screen)
      if (!s) return ['need', 'decide', '짝을 찾지 못함']
      if (!s.recipe && dynParts(s.path) && !r.value.trim()) return ['need', 'decide', '값이 필요함']
      if (!s.recipe && !dynParts(s.path) && !/^\/[^\s\\]*$/.test(pathOf(r))) return ['need', 'decide', '주소를 확인하세요']
      return ['ok', 'check', r.how === 'saved' ? '저장된 연결' : r.how === 'file' ? '같은 파일에서 만든 시안' : r.how === 'name' ? '이름으로 짝지음' : '직접 지정함']
    }
    function rowHtml (d, i) {
      const r = S.rows[d.name]; const [cls, ic, label] = status(d); const s = scr(r.screen)
      const [w, h] = String(d.base || '390x844').split('x').map(Number)
      const thumb = d.png ? `<div class="fr" style="width:${Math.round(w * TS)}px;height:${Math.round(h * TS)}px"><img src="/api/designs/${encodeURIComponent(d.name)}/design.png?v=${encodeURIComponent(d.saved_at || '')}" alt="" width="${Math.round(w * TS)}" height="${Math.round(h * TS)}" loading="lazy"></div>`
        : `<div class="fr nothumb" style="width:${Math.round(w * TS)}px;height:${Math.round(h * TS)}px">미리 보기 없음</div>`
      const taken = new Set(Object.entries(S.rows).filter(([k, v]) => k !== d.name && v.on !== false && v.screen && ds.some(x => x.name === k)).map(([, v]) => v.screen))
      const options = `<option value="">화면 주소 고르기</option>${screensList.map(x => `<option value="${esc(x.id)}" ${x.id === r.screen ? 'selected' : ''} ${taken.has(x.id) ? 'disabled' : ''}>${esc(x.recipe ? `${x.title} (${x.id})` : `${x.path}  ${x.title !== x.path ? x.title : ''}`)}${taken.has(x.id) ? ' (다른 프레임에 연결됨)' : ''}</option>`).join('')}`
      let route
      if (r.on === false) route = `<p class="hint">이 프레임은 재지 않습니다.</p><div class="acts"><button type="button" class="linkbtn" data-undo="${i}">다시 넣기</button></div>`
      else if (!s) route = `<label class="flabel" for="sel${i}">${screensList.length ? '이름이 비슷한 화면을 찾지 못했습니다' : '고를 화면이 없습니다'}</label><select class="input" id="sel${i}" data-sel="${i}">${options}</select><div class="acts"><button type="button" class="btn" data-ex="${i}">검사에서 빼기</button></div>`
      else {
        const dp = !s.recipe && dynParts(s.path)
        const field = dp ? `<div class="path"><span class="pre">${esc(dp.pre)}</span><input class="input" id="pv${i}" data-val="${i}" value="${esc(r.value)}" placeholder="${esc(dp.param)} 값" aria-label="${esc(d.frame)} 화면 주소의 ${esc(dp.param)} 값">${dp.rest ? `<span class="pre post">${esc(dp.rest)}</span>` : ''}</div><p class="hint">실제로 있는 ${esc(dp.param)}여야 화면이 열립니다.</p>`
          : `<div class="path whole"><input class="input" id="pp${i}" data-path="${i}" value="${esc(s.recipe ? s.title : (r.path || s.path))}" aria-label="${esc(d.frame)}에 짝지은 화면 주소" ${s.registered ? 'readonly' : ''}></div>`
        route = `${field}<div class="acts"><select class="input sm" data-sel="${i}" aria-label="${esc(d.frame)}에 짝지을 다른 화면">${options}</select><button type="button" class="linkbtn" data-ex="${i}">검사에서 빼기</button></div>`
      }
      return `<li class="${cls === 'off' ? 'excluded' : cls === 'need' ? 'need' : ''}"><div class="th">${thumb}</div>
        <div class="fn"><b>${esc(d.frame)}</b><span>${esc(sz(d.base || ''))}</span></div>
        <div class="ar">${Icon('arrow')}</div><div class="route">${route}</div>
        <span class="state ${cls}">${Icon(ic)}${label}</span></li>`
    }
    function render () {
      if (my !== gen) return
      const on = Object.keys(Z).filter(z => Z[z])
      const included = ds.filter(d => status(d)[0] === 'ok'); const need = ds.filter(d => status(d)[0] === 'need')
      const combos = included.length * on.length
      $('#pairs').innerHTML = ds.length ? ds.map(rowHtml).join('') : '<li class="hint">고른 시안을 찾지 못했습니다. 1단계에서 Figma 디자인을 다시 불러오세요.</li>'
      $('#ptitle').textContent = `프레임 ${ds.length}개`
      $('#pmeta').textContent = `${S.figma.label} → ${project}`
      $('#combo').textContent = combos; $('#comboT').textContent = `화면 ${included.length}개 × 크기 ${on.length}개`
      $('#sizes').innerHTML = Object.keys(Z).map(z => `<button type="button" class="chip" data-sz="${z}" aria-pressed="${Z[z]}" aria-label="${sz(z)} ${Z[z] ? '검사함' : '빼기로 함'}">${sz(z)}</button>`).join('') + (Z[K.extra] === undefined ? `<button type="button" class="chip add" data-addsz>${sz(K.extra)} 더하기</button>` : '')
      const fix = S.fix && canFix()
      $('#facts').innerHTML = `<dt>검사 대상</dt><dd>${K.label}</dd><dt>시안과 비교</dt><dd>${esc(S.figma.label)}</dd>
        <dt>차이를 찾으면</dt><dd>${fix ? '사본에서 고치고 다시 잼' : '검사만'}</dd>${fix && OPT.model ? `<dt>고치는 모델</dt><dd class="mono">${esc(OPT.model)} <a href="#/setup">설정</a></dd>` : ''}
        <dt>내 코드</dt><dd>${S.how === 'url' ? '고치지 않음' : '승인 전까지 바뀌지 않음'}</dd>`
      const ready = !loadErr && need.length === 0 && combos > 0 && on.length <= 8 && !L.starting
      const st = $('#start'); st.innerHTML = Icon('play') + (L.starting ? '검사 시작 중' : '검사 시작'); st.setAttribute('aria-disabled', !ready)
      $('#startHint').textContent = L.startErr || loadErr || (L.starting ? '연결을 저장하고 검사를 시작하고 있습니다.' : ready ? '검사 중에도 멈출 수 있습니다.' : need.length ? `확인이 필요한 프레임 ${need.length}개가 남았습니다.` : !on.length ? '화면 크기를 하나 이상 고르세요.' : on.length > 8 ? '화면 크기는 8개까지 고를 수 있습니다.' : '검사할 화면이 없습니다.')
      save()
    }
    root.innerHTML = `<div class="rs"><div class="page"><div>${stepsTop()}</div><main class="body">
      <div class="ph"><div><h1>검사할 화면 확인</h1><p>프레임 이름과 화면 주소가 비슷한 것끼리 짝지어 두었습니다. 짝이 맞는지 보고, 값이 필요한 곳을 채우세요.</p></div></div>
      <div class="cgrid">
        <section class="panel" aria-label="시안 프레임과 화면 주소"><header><h2 id="ptitle"></h2><span id="pmeta"></span></header><ul class="pairs" id="pairs"></ul></section>
        <aside class="panel sum" aria-labelledby="sumt"><header><h2 id="sumt">검사할 조합</h2></header>
          <div class="big"><b id="combo">0</b><span id="comboT"></span></div>
          <div class="szbox"><span class="flabel" id="szl">화면 크기</span><span class="chips" role="group" aria-labelledby="szl" id="sizes"></span></div>
          <dl id="facts"></dl>
          <div class="foot"><a class="btn primary lg" id="start" href="#" aria-disabled="true">검사 시작</a><p class="hint" id="startHint" aria-live="polite"></p><a class="btn ghost" href="#/">연결로 돌아가기</a></div>
        </aside></div></main></div></div>`
    root.addEventListener('input', e => {
      const t = e.target; const i = t.dataset.val ?? t.dataset.path; if (i == null) return
      const r = S.rows[ds[i].name]
      if (t.dataset.val != null) r.value = t.value; else { r.path = t.value; if (r.how !== 'saved') r.how = 'user' }
      const pos = t.selectionStart; const id = '#' + t.id; render()
      const n = $(id); if (n) { n.focus(); n.setSelectionRange(pos, pos) }
    })
    root.addEventListener('change', e => {
      const i = e.target.dataset.sel; if (i == null) return
      const r = S.rows[ds[i].name]; r.screen = e.target.value; r.how = 'user'; r.path = ''; r.value = ''; render()
      const n = $(`#pp${i}`) || $(`#pv${i}`) || $(`#sel${i}`); if (n) n.focus()
    })
    root.addEventListener('click', e => {
      const t = e.target
      const z = t.closest('[data-sz]'); if (z) { Z[z.dataset.sz] = !Z[z.dataset.sz]; render(); const n = $(`[data-sz="${z.dataset.sz}"]`); return n && n.focus() }
      if (t.closest('[data-addsz]')) { Z[K.extra] = true; return render() }
      const x = t.closest('[data-ex]'); if (x) { const r = S.rows[ds[x.dataset.ex].name]; r.on = false; render(); return ctx.toast(`${ds[x.dataset.ex].frame} 프레임을 검사에서 뺐습니다`) }
      const u = t.closest('[data-undo]'); if (u) { const r = S.rows[ds[u.dataset.undo].name]; r.on = true; if (r.screen && Object.entries(S.rows).some(([k, v]) => k !== ds[u.dataset.undo].name && v.on !== false && v.screen === r.screen)) r.screen = ''; return render() }
      if (t.closest('#start')) { e.preventDefault(); return start() }
    })
    async function start () {
      if ($('#start').getAttribute('aria-disabled') === 'true') { ctx.toast($('#startHint').textContent); const n = root.querySelector('.pairs li.need input, .pairs li.need select'); return n && n.focus() }
      const rows = ds.filter(d => status(d)[0] === 'ok').map(d => ({ d, r: S.rows[d.name], s: scr(S.rows[d.name].screen) }))
      const widths = Object.keys(Z).filter(z => Z[z]).join(',')
      const fix = S.fix && canFix()
      L.starting = true; L.startErr = ''; render()
      try {
        let body
        if (S.how === 'folder') {
          const c = await api('/api/local/connect', { local: S.impl.info.local, screens: rows.map(({ d, r, s }) => ({ id: s.id, path: pathOf(r), design: d.name, manual: !!s.manual })) })
          body = { kind: 'local', local: c.local, recipes: c.recipes, design: c.design, base: 'none' }
        } else body = { kind: 'url', url: S.impl.value, recipes: rows.map(x => x.s.id), design: Object.fromEntries(rows.map(x => [x.s.id, x.d.name])) }
        Object.assign(body, { widths, llm: 'off', interact: true, autofix: fix })
        if (fix) Object.assign(body, { repair_mode: 'model-only', repair_llm: 'auto' })
        const r = await api('/api/check', body)
        S.rows = {}; save()
        location.assign(r.live_url || `/#/runs/${r.run_id}/inspect`)
      } catch (er) { L.startErr = er.message; L.starting = false; render(); ctx.toast(er.message) }
    }
    L.starting = false; L.startErr = ''
    render()
  }

  return { home, screens, close, pair, dynParts }
})()
if (typeof module !== 'undefined') module.exports = DqaStart
