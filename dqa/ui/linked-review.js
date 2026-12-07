// GitHub 저장소(또는 PR)와 시안(Figma 링크, 저장한 시안, Claude 아티팩트)으로 검사하는 화면(#/connect, 호스팅 모드의 첫 화면).
// PR 링크면 서버가 그 PR에서 바뀐 화면만 골라 짝짓는다. 새 검사 2단계(화면 확인)와 같은 모양을 쓴다.
// 쓰는 API: /api/linked-review/figma, /api/linked-review/github, /api/linked-review/start, /api/linked-review/status
// 저장소는 검사 전에 화면 짝을 미리 받는 API가 없어서, 시작하면 서버가 짝을 짓고 못 찾은 프레임만 여기서 주소를 받는다
const DqaLinkedReview = (() => {
  const storageKey = 'dqa.linked-review'
  let saved = {}
  const activeStates = new Set(['queued', 'preparing', 'comparing', 'publishing'])
  const labels = {
    queued: '검사를 준비하고 있습니다', preparing: '시안과 GitHub 코드를 가져오는 중',
    comparing: '화면을 비교하고 있습니다', publishing: 'GitHub에 초안 PR을 올리는 중',
    inspected: '화면 비교 완료', clean: '해결할 결함이 없습니다', verified: '수정안 검증 완료',
    published: '초안 PR 생성 완료', needs_mapping: '화면 주소를 확인해 주세요',
    unresolved: '해결하지 못한 결함이 있습니다', failed: '실행을 완료하지 못했습니다',
    interrupted: '실행이 중단됐습니다', publish_failed: '수정안 검증 완료. PR 게시에 실패했습니다.'
  }
  const providers = [
    ['figma', 'Figma 디자인', 'frame', 'Figma 파일 또는 프로젝트 링크', 'https://www.figma.com/design/…'],
    ['github', 'GitHub 저장소', 'branch', '저장소 또는 PR 링크', 'https://github.com/owner/repo/pull/12']
  ]
  const persist = () => { try { sessionStorage.setItem(storageKey, JSON.stringify(saved)) } catch {} }
  let poll
  let version = 0
  const close = () => { version++; clearTimeout(poll) }
  const MARK = () => (window.DqaResults && window.DqaResults.MARK) || ''

  function mount (host, api, esc) {
    close()
    const current = version
    // 1단계(start.js)에서 연결한 Figma와 저장소를 이어받는다
    try { saved = JSON.parse(sessionStorage.getItem(storageKey)) || {} } catch { saved = {} }
    const hosted = document.body.hasAttribute('data-hosted')
    const stepLabels = ['프로젝트 연결', '화면 확인', '검사 진행', '결과 확인', '변경 승인']
    const steps = hosted ? '' : `<ol class="steps" aria-label="검사 단계">${stepLabels.map((label, i) => { const n = i + 1; const inner = `<span class="sn">${n < 2 ? Icon('check') : n}</span>${label}`; return n === 2 ? `<li class="now" aria-current="step">${inner}</li>` : n === 1 ? `<li class="done"><a href="#/">${inner}</a></li>` : `<li>${inner}</li>` }).join('<li class="sep" aria-hidden="true"></li>')}</ol>`
    host.innerHTML = `<div class="rs"><div class="page"><header class="top"><a class="mark" href="${hosted ? '#' : '#/'}" aria-label="DQA 처음 화면">${MARK()}dqa</a>
      <div class="crumbs">${Icon('branch')}<span>GitHub 저장소</span><span aria-hidden="true">/</span><b id="lr-crumb">시안과 비교</b></div>${steps}<div class="actions"></div></header>
      <main class="body">
        <div class="ph"><div><h1>저장소 화면 확인</h1><p>시안 프레임과 저장소의 화면을 짝지어 검사합니다. PR 링크면 그 PR에서 바뀐 화면만 봅니다. 짝을 찾지 못한 프레임만 주소를 넣으면 됩니다.</p></div></div>
        <div class="cgrid">
          <div class="lr-left">
            <section class="panel connect lr-connect" aria-label="시안과 저장소 연결">${providers.map(([key, title, icon, label, placeholder]) => `
              <div class="crow" id="lr-${key}"><span class="cic">${Icon(icon)}</span><div class="cbody">
                <label class="ct" for="lr-${key}-url">${title}</label>
                <form class="field" id="lr-${key}-form"><div class="irow2"><input class="input" type="url" id="lr-${key}-url" placeholder="${placeholder}" aria-label="${label}" required><button type="submit" class="btn">연결</button></div>
                  <p class="err" id="lr-${key}-err" hidden></p></form>
                <div class="got" id="lr-${key}-got" hidden></div>
              </div></div>`).join('')}
            </section>
            <section class="panel" aria-label="프레임과 화면 주소"><header><h2 id="lr-ptitle">프레임과 화면 주소</h2><span id="lr-pmeta"></span></header><div class="lr-notes" id="lr-notes"></div><ul class="pairs" id="lr-pairs"><li class="hint lr-empty">검사를 시작하면 서버가 저장소에서 화면 주소를 찾아 프레임과 짝짓습니다.</li></ul></section>
          </div>
          <aside class="panel sum" aria-labelledby="lr-st"><header><h2 id="lr-st">검사 설정</h2></header>
            <div class="lr-status" id="lr-status" role="status" aria-live="polite"></div>
            <dl id="lr-facts"></dl>
            <details class="lr-dir lr-pickbox" id="lr-pickbox" hidden open><summary>검사할 화면 <b id="lr-pickn"></b></summary><div class="lr-pickall"><button class="linkbtn subtle" type="button" data-pickall="1">모두</button><button class="linkbtn subtle" type="button" data-pickall="0">모두 해제</button></div><div class="lr-pick" id="lr-pick"></div></details>
            <div class="szbox"><label class="chk"><input type="checkbox" id="lr-inspect">검사만 하기(코드는 고치지 않음)</label><label class="chk"><input type="checkbox" id="lr-publish">검증을 통과하면 초안 PR 올리기</label>
              <details class="lr-dir"><summary>저장소에 프런트 폴더가 여러 개라면</summary><label class="flabel" for="lr-app-dir">프런트 폴더 경로</label><input class="input" id="lr-app-dir" placeholder="예: apps/web"></details></div>
            <div class="foot"><button class="btn primary lg" type="button" id="lr-start">${Icon('play')}검사 시작</button><p class="hint" id="lr-hint" aria-live="polite"></p><p class="err" id="lr-error" role="alert" hidden></p>
              <div id="lr-links"></div>${hosted ? '' : '<a class="btn ghost" href="#/">연결로 돌아가기</a>'}</div>
          </aside>
        </div>
      </main></div></div>`
    const byId = id => host.querySelector('#' + id)
    const launch = byId('lr-start')
    const publish = byId('lr-publish')
    const inspectOnly = byId('lr-inspect')
    const design = () => saved.figma || saved.design
    // 검사할 시안 화면 고르기(아티팩트·저장한 시안). 고른 화면만 연결하고 재므로 화면 수만큼 검사가 짧아진다
    const picked = () => saved.design ? (Array.isArray(saved.design.pick) ? saved.design.designs.filter(d => saved.design.pick.includes(d)) : saved.design.designs) : []
    const screenName = d => String(d).replace(/^artifact-/, '').replace(/^[\d.]+-/, '').replace(/-/g, ' ')
    const renderPick = () => {
      const box = byId('lr-pickbox'); box.hidden = !saved.design
      if (!saved.design) return
      const on = new Set(picked())
      byId('lr-pickn').textContent = `${on.size}/${saved.design.designs.length}개`
      byId('lr-pick').innerHTML = saved.design.designs.map(d => `<label class="chk"><input type="checkbox" data-pick="${esc(d)}" ${on.has(d) ? 'checked' : ''} ${active ? 'disabled' : ''}>${esc(screenName(d))}</label>`).join('')
    }
    let active = false
    let missingNow = []
    const setErr = (id, msg) => { const e = byId(id); e.hidden = !msg; e.innerHTML = msg ? Icon('x') + esc(msg) : '' }
    const sync = () => {
      const ready = !active && design() && saved.github && (!saved.design || picked().length > 0)
      renderPick()
      launch.disabled = !ready
      launch.innerHTML = Icon('play') + (active ? '검사 중' : missingNow.length ? '주소를 넣고 다시 검사' : '검사 시작')
      inspectOnly.disabled = active
      publish.disabled = active || inspectOnly.checked || !saved.github?.can_publish
      if (publish.disabled && !active) publish.checked = false
      byId('lr-hint').textContent = active ? '검사가 끝나면 결과 보고서로 이어집니다.' : !design() ? '처음 화면에서 시안을 고르거나 Figma 링크를 연결하세요.' : !saved.github ? 'GitHub 저장소나 PR을 연결하세요.' : saved.github.pull ? `PR #${saved.github.pull.number}에서 바뀐 화면만 검사합니다. 저장소는 바뀌지 않습니다.` : saved.github.can_publish ? '내 브랜치는 바뀌지 않습니다. 작업 사본에서 검사합니다.' : '이 저장소에 쓰기 권한이 없어 초안 PR은 올리지 않습니다.'
      const pull = saved.github?.pull
      byId('lr-facts').innerHTML = `<dt>시안</dt><dd>${saved.figma ? `Figma 화면 ${esc(saved.figma.frames)}개` : saved.design ? `${esc(saved.design.label)} ${esc(picked().length)}/${esc(saved.design.designs.length)}개` : '연결 전'}</dd><dt>저장소</dt><dd>${saved.github ? esc(saved.github.repo) : '연결 전'}</dd>${pull ? `<dt>검사 범위</dt><dd>PR #${esc(pull.number)}에서 바뀐 파일 ${esc(pull.files.length)}개</dd><dt>커밋</dt><dd class="mono">${esc(pull.sha.slice(0, 8))}${pull.state === 'MERGED' ? ', 병합됨' : ''}</dd>` : saved.github ? `<dt>브랜치</dt><dd class="mono">${esc(saved.github.branch || '')}</dd>` : ''}<dt>고치기</dt><dd>${inspectOnly.checked ? '하지 않음, 검사만' : '작업 사본에서 고치고 다시 잼'}</dd><dt>내 코드</dt><dd>${publish.checked ? '초안 PR로만 올림' : '바뀌지 않음'}</dd>`
      if (saved.github) byId('lr-crumb').textContent = saved.github.repo + (pull ? ` #${pull.number}` : '')
      for (const [key] of providers) { byId(`lr-${key}-url`).disabled = active; byId(`lr-${key}-form`).querySelector('button').disabled = active }
    }
    const showProvider = (key) => {
      if (key === 'figma' && saved.design) {
        // 처음 화면에서 고른 저장한 시안이나 Claude 아티팩트
        byId('lr-figma').classList.add('done'); byId('lr-figma-form').hidden = true
        byId('lr-figma').querySelector('.ct').textContent = '시안'
        const got = byId('lr-figma-got'); got.hidden = false
        got.innerHTML = `<span class="ok">${Icon('check')}</span><b>${esc(saved.design.label)}</b><span class="m">시안 ${esc(saved.design.designs.length)}개</span><button class="linkbtn subtle" type="button" data-undo="design" ${active ? 'disabled' : ''}>바꾸기</button>`
        return
      }
      if (key === 'figma') byId('lr-figma').querySelector('.ct').textContent = 'Figma 디자인'
      const c = saved[key]
      byId(`lr-${key}`).classList.toggle('done', !!c)
      byId(`lr-${key}-form`).hidden = !!c
      const got = byId(`lr-${key}-got`); got.hidden = !c
      if (c) got.innerHTML = `<span class="ok">${Icon('check')}</span><b class="mono" title="${esc(c.url)}">${esc(key === 'figma' ? c.url.replace(/^https:\/\/(www\.)?figma\.com\/(design|file|proto)\//, '') : c.repo + (c.pull ? ' #' + c.pull.number : ''))}</b><span class="m">${key === 'figma' ? `${c.source === 'figma-mcp' ? 'Figma MCP, ' : ''}화면 ${esc(c.frames)}개` : c.pull ? `PR #${esc(c.pull.number)} ${esc(c.pull.title)}` : `${esc(c.branch || '')}${c.can_publish ? '' : ', 읽기 권한'}`}</span><button class="linkbtn subtle" type="button" data-undo="${key}" ${active ? 'disabled' : ''}>바꾸기</button>`
    }
    for (const [key] of providers) {
      const field = byId(`lr-${key}-url`)
      const form = byId(`lr-${key}-form`)
      field.value = key === 'github' && saved.github?.pull ? saved.github.pull.url : saved[key]?.url || ''
      form.onsubmit = async (event) => {
        event.preventDefault()
        const button = form.querySelector('button')
        const url = field.value.trim()
        button.disabled = true; button.textContent = '확인 중'; setErr(`lr-${key}-err`, '')
        try {
          const connected = await api('/api/linked-review/' + key, { url })
          if (version !== current) return
          saved[key] = connected; delete saved.mappings; persist()
        } catch (error) {
          if (version !== current) return
          delete saved[key]; persist(); setErr(`lr-${key}-err`, error.message)
        } finally { button.disabled = false; button.textContent = '연결'; showProvider(key); sync() }
      }
      showProvider(key)
    }
    host.querySelector('.lr-connect').onclick = e => {
      const u = e.target.closest('[data-undo]'); if (!u) return
      if (u.dataset.undo === 'design') { delete saved.design; delete saved.mappings; persist(); showProvider('figma'); sync(); return byId('lr-figma-url').focus() }
      const key = u.dataset.undo; delete saved[key]; delete saved.mappings; persist(); showProvider(key); sync(); byId(`lr-${key}-url`).focus()
    }
    byId('lr-pickbox').onchange = e => {
      const c = e.target.closest('[data-pick]'); if (!c || !saved.design) return
      const on = new Set(picked()); c.checked ? on.add(c.dataset.pick) : on.delete(c.dataset.pick)
      saved.design.pick = saved.design.designs.filter(d => on.has(d)); persist(); sync()
    }
    byId('lr-pickbox').onclick = e => {
      const b = e.target.closest('[data-pickall]'); if (!b || !saved.design || active) return
      saved.design.pick = b.dataset.pickall === '1' ? [...saved.design.designs] : []; persist(); sync()
    }
    const appFolder = byId('lr-app-dir')
    appFolder.value = saved.app_dir || ''
    if (saved.app_dir) host.querySelector('.lr-dir').open = true
    publish.checked = saved.publish === true
    publish.onchange = () => { saved.publish = publish.checked; persist(); sync() }
    // PR 검사는 바뀐 화면을 보는 일이라 기본은 검사만 한다
    inspectOnly.checked = saved.inspect ?? !!saved.github?.pull
    inspectOnly.onchange = () => { saved.inspect = inspectOnly.checked; persist(); sync() }
    sync()

    function update (job) {
      active = activeStates.has(job.state)
      const rows = job.linked || []
      const missing = job.missing || []
      missingNow = !active ? missing : []
      const headline = job.state === 'comparing' && job.repair?.state === 'repairing' ? '로컬 AI가 수정하고 다시 검사하는 중' : labels[job.state] || job.state
      const tone = active ? 'busy' : ['failed', 'interrupted', 'publish_failed', 'unresolved'].includes(job.state) ? 'bad' : job.state === 'needs_mapping' ? 'warn' : 'ok'
      byId('lr-status').innerHTML = `<div class="dv ${tone}">${active ? '<i class="spin" aria-hidden="true"></i>' : Icon(tone === 'ok' ? 'check' : tone === 'bad' ? 'x' : 'decide')}<span><b>${esc(headline)}</b>${job.error ? ` ${esc(job.error)}` : ''}</span></div>
        ${job.repair ? `<dl class="lr-stats"><dt>발견한 결함</dt><dd>${esc(job.repair.before ?? '기록 없음')}</dd><dt>검증된 수정</dt><dd>${esc(job.repair.fixed ?? '기록 없음')}</dd><dt>사용자 흐름 통과</dt><dd>${esc(job.repair.journeys?.after ?? job.repair.journeys?.before ?? '기록 없음')} / ${esc(job.repair.journeys?.total ?? '기록 없음')}</dd></dl>` : ''}`
      byId('lr-links').innerHTML = `${job.report_url ? `<a class="btn" href="${esc(job.report_url)}">${active ? '진행 상황 보기' : '최종 보고서'}</a>` : ''}${job.pr?.url ? `<a class="btn" href="${esc(job.pr.url)}" target="_blank" rel="noopener noreferrer">GitHub에서 초안 PR 보기</a>` : ''}`
      const skipped = job.skipped_frames || []
      const bare = job.screens_without_design || []
      const notes = [
        job.pull ? `PR #${esc(job.pull.number)}에서 바뀐 화면만 검사합니다.` : '',
        skipped.length ? `PR에서 바뀌지 않은 시안 ${esc(skipped.length)}개는 뺐습니다: ${skipped.map(esc).join(', ')}` : '',
        bare.length ? `바뀌었지만 짝지을 시안이 없는 화면 ${esc(bare.length)}개: ${bare.map(row => esc(row.title || row.path)).join(', ')}` : '',
        job.build_env ? `검사용 빌드에서 ${Object.keys(job.build_env).map(esc).join(', ')}=1(예시 모드)로 켰습니다.` : ''
      ].filter(Boolean)
      byId('lr-notes').innerHTML = notes.map(n => `<p class="hint">${n}</p>`).join('')
      byId('lr-ptitle').textContent = rows.length || missing.length ? `프레임 ${rows.length + missing.length}개` : '프레임과 화면 주소'
      byId('lr-pmeta').textContent = missing.length && !active ? `확인 필요 ${missing.length}개` : ''
      if (rows.length || missing.length) {
        byId('lr-pairs').innerHTML = `<datalist id="lr-routes">${(job.routes || []).map(route => `<option value="${esc(route)}"></option>`).join('')}</datalist>` +
          rows.map(row => `<li><div class="th"><span class="lr-w mono">${esc(row.frame.width)}px</span></div><div class="fn"><b>${esc(row.frame.name)}</b><span>${esc(row.source || row.frame.page || '')}</span></div><div class="ar">${Icon('arrow')}</div>
            <div class="route"><div class="path whole"><input class="input" value="${esc(row.path)}" readonly aria-label="${esc(row.frame.name)}에 짝지은 화면 주소"></div></div><span class="state ok">${Icon('check')}서버가 짝지음</span></li>`).join('') +
          missing.map(({ frame, choices }) => { const key = frame.key + ':' + frame.id; return `<li class="need"><div class="th"><span class="lr-w mono">${esc(frame.width || '')}${frame.width ? 'px' : ''}</span></div><div class="fn"><b>${esc(frame.name)}</b><span>${esc(frame.page || '')}</span></div><div class="ar">${Icon('arrow')}</div>
            <div class="route"><label class="flabel" for="lr-m-${esc(frame.id)}">짝을 찾지 못했습니다. 이 화면을 열 주소를 넣으세요</label><div class="path whole"><input class="input" id="lr-m-${esc(frame.id)}" data-frame="${esc(key)}" list="lr-routes" placeholder="${esc(choices.join(' / ') || '/products')}" value="${esc(saved.mappings?.[key] || '')}" ${active ? 'disabled' : ''}></div></div>
            <span class="state need">${Icon('decide')}주소가 필요함</span></li>` }).join('')
      }
      sync()
    }
    async function follow (runId) {
      if (version !== current) return
      try {
        const job = await api('/api/linked-review/status?run=' + encodeURIComponent(runId))
        if (version !== current) return
        const wasActive = active
        update(job)
        if (active) poll = setTimeout(() => follow(runId), 1800)
        // 이 화면에서 지켜보던 검사가 끝나면 결과 화면으로 넘어간다(안내 문구대로). 실패나 주소 확인이 필요하면 머문다
        else if (wasActive && !['failed', 'interrupted', 'needs_mapping', 'publish_failed'].includes(job.state)) location.hash = '#/runs/' + encodeURIComponent(job.run_id || runId)
      } catch (error) {
        if (version !== current) return
        active = false; setErr('lr-error', error.message); sync()
      }
    }
    launch.onclick = async () => {
      setErr('lr-error', '')
      const mappings = { ...saved.mappings }
      for (const row of host.querySelectorAll('[data-frame]')) {
        if (row.value.trim()) mappings[row.dataset.frame] = row.value.trim()
        else delete mappings[row.dataset.frame]
      }
      saved.mappings = mappings
      saved.publish = publish.checked && !inspectOnly.checked
      saved.app_dir = appFolder.value.trim()
      active = true
      sync()
      try {
        const run = await api('/api/linked-review/start', {
          ...(saved.design ? { designs: picked(), design_label: saved.design.label } : { figma_url: saved.figma.url }),
          github_url: saved.github.pull ? saved.github.pull.url : saved.github.url, mode: inspectOnly.checked ? 'inspect' : 'model',
          publish: saved.publish, app_dir: saved.app_dir, mappings
        })
        if (version !== current) return
        saved.run = run.run_id
        persist()
        // 시작하자마자 실시간 검사 화면으로 넘어간다(준비·비교·수정 단계를 그 화면에서 본다)
        location.hash = '#/runs/' + encodeURIComponent(run.run_id) + '/inspect'
      } catch (error) {
        if (version !== current) return
        active = false; sync(); setErr('lr-error', error.message)
      }
    }
    if (saved.run) follow(saved.run)
  }
  return { mount, close }
})()
