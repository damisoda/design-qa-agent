const DqaLinkedReview = (() => {
  const storageKey = 'dqa.linked-review'
  let saved
  try { saved = JSON.parse(sessionStorage.getItem(storageKey)) || {} } catch { saved = {} }
  const activeStates = new Set(['queued', 'preparing', 'comparing', 'publishing'])
  const labels = {
    queued: '검사를 준비하고 있습니다', preparing: 'Figma 프레임과 GitHub 코드를 가져오는 중',
    comparing: '화면을 비교하고 있습니다', publishing: 'GitHub에 초안 PR을 올리는 중',
    inspected: '화면 비교 완료', clean: '해결할 결함이 없습니다', verified: '수정안 검증 완료',
    published: '초안 PR 생성 완료', needs_mapping: '화면 주소를 확인해 주세요',
    unresolved: '해결하지 못한 결함이 있습니다', failed: '실행을 완료하지 못했습니다',
    interrupted: '실행이 중단됐습니다', publish_failed: '수정안 검증 완료. PR 게시에 실패했습니다.'
  }
  const providers = [
    ['figma', 'Figma', '디자인 파일 또는 프로젝트 링크', 'https://www.figma.com/design/…'],
    ['github', 'GitHub', '저장소 링크', 'https://github.com/owner/repo']
  ]
  const mark = (name) => name === 'Figma'
    ? '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 12a3.5 3.5 0 1 1 3.5 3.5A3.5 3.5 0 0 1 12 12Z" fill="#3484EF"/><path d="M5 19a3.5 3.5 0 0 1 3.5-3.5H12V19a3.5 3.5 0 1 1-7 0Z" fill="#13A572"/><path d="M5 12a3.5 3.5 0 0 1 3.5-3.5H12v7H8.5A3.5 3.5 0 0 1 5 12Z" fill="#A75CF5"/><path d="M12 1.5h3.5a3.5 3.5 0 1 1 0 7H12Z" fill="#FF8B70"/><path d="M5 5a3.5 3.5 0 0 1 3.5-3.5H12v7H8.5A3.5 3.5 0 0 1 5 5Z" fill="#ED5241"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="5" r="2.25"/><circle cx="18" cy="5" r="2.25"/><circle cx="6" cy="19" r="2.25"/><path d="M6 7.25v9.5M18 7.25v1.5a4 4 0 0 1-4 4H6"/></svg>'
  const persist = () => { try { sessionStorage.setItem(storageKey, JSON.stringify(saved)) } catch {} }
  let poll
  let version = 0
  const close = () => { version++; clearTimeout(poll) }

  function mount (host, api, esc) {
    close()
    const current = version
    host.innerHTML = `
      <main class="linked-review">
        <div class="linked-heading">
          <div><h1>Figma와 GitHub 연결</h1><p>시안과 구현을 비교하고, 로컬 AI가 만든 수정안을 같은 화면에서 다시 검사합니다.</p></div>
          ${document.body.hasAttribute('data-hosted') ? '' : '<a class="btn" href="#/new">로컬 폴더로 검사</a>'}
        </div>
        <section class="linked-sources" aria-label="프로젝트 연결">
          ${providers.map(([key, name, label, placeholder]) => `
            <section class="linked-source">
              <div class="linked-provider"><span class="linked-mark">${mark(name)}</span><h2>${name}</h2><span class="linked-tag" id="linked-${key}-state">연결 전</span></div>
              <label for="linked-${key}-url">${label}</label>
              <form class="linked-url-row" id="linked-${key}-form">
                <input type="url" id="linked-${key}-url" placeholder="${placeholder}" required>
                <button type="submit" class="btn">${name} 연결</button>
              </form>
              <p id="linked-${key}-message" class="linked-message" aria-live="polite"></p>
            </section>`).join('')}
        </section>
        <section class="linked-action" aria-label="검사 설정">
          <div class="linked-settings">
            <label class="linked-check"><input type="checkbox" id="linked-publish"> 검증을 통과하면 초안 PR 올리기</label>
            <details>
              <summary>저장소에 프런트 폴더가 여러 개라면</summary>
              <label class="linked-folder">프런트 폴더 경로 <input id="linked-app-dir" placeholder="예: apps/web"></label>
            </details>
          </div>
          <button type="button" class="btn primary big" id="linked-start" disabled>비교 및 수정 시작</button>
        </section>
        <p id="linked-error" class="linked-error" role="alert"></p>
        <div id="linked-result"></div>
      </main>`
    const byId = id => host.querySelector('#' + id)
    const result = byId('linked-result')
    const launch = byId('linked-start')
    const publish = byId('linked-publish')
    let active = false
    const sync = () => {
      launch.disabled = active || !saved.figma || !saved.github
      publish.disabled = active || !saved.github?.can_publish
      if (!saved.github?.can_publish) publish.checked = false
      for (const [key] of providers) {
        byId(`linked-${key}-url`).disabled = active
        byId(`linked-${key}-form`).querySelector('button').disabled = active
      }
    }
    const providerMessage = (key, message, ok = false) => {
      byId(`linked-${key}-state`).textContent = ok ? '연결됨' : '연결 전'
      byId(`linked-${key}-state`).classList.toggle('ready', ok)
      const note = byId(`linked-${key}-message`)
      note.textContent = message
      note.classList.toggle('warning', !ok && !!message)
    }
    const showProvider = (key) => {
      const connected = saved[key]
      if (key === 'figma') providerMessage(key, connected ? `${connected.source === 'figma-mcp' ? 'Figma MCP에서 가져온 ' : ''}화면 ${connected.frames}개` : '', !!connected)
      else providerMessage(key, connected ? connected.repo + ' / ' + connected.branch + (connected.can_publish ? '' : ' / 읽기 권한') : '', !!connected)
    }
    for (const [key] of providers) {
      const field = byId(`linked-${key}-url`)
      const form = byId(`linked-${key}-form`)
      field.value = saved[key]?.url || ''
      field.oninput = () => {
        if (saved[key]?.url !== field.value) {
          if (saved[key]) delete saved.mappings
          delete saved[key]
          persist()
          showProvider(key)
          sync()
        }
      }
      form.onsubmit = async (event) => {
        event.preventDefault()
        const button = form.querySelector('button')
        button.disabled = true
        const url = field.value.trim()
        providerMessage(key, '')
        byId(`linked-${key}-state`).textContent = '확인 중'
        try {
          const connected = await api('/api/linked-review/' + key, { url })
          if (version !== current || field.value.trim() !== url) return
          saved[key] = connected
          field.value = connected.url
          persist()
          showProvider(key)
        } catch (error) {
          if (version === current && field.value.trim() === url) {
            delete saved[key]
            providerMessage(key, error.message)
            persist()
          }
        } finally { button.disabled = false; sync() }
      }
      showProvider(key)
    }
    const appFolder = byId('linked-app-dir')
    appFolder.value = saved.app_dir || ''
    publish.checked = saved.publish === true
    sync()

    function update (job) {
      active = activeStates.has(job.state)
      sync()
      const rows = job.linked || []
      const missing = job.missing || []
      const isDone = !active
      const headline = job.state === 'comparing' && job.repair?.state === 'repairing'
        ? '로컬 AI가 수정하고 다시 검사하는 중'
        : labels[job.state] || job.state
      result.innerHTML = `
        <section class="linked-run" aria-label="실행 결과">
          <header class="linked-run-heading"><div><h2 role="status">${esc(headline)}</h2>
          ${rows.length ? `<p>${rows.length}개 화면 연결${missing.length ? `, 확인 필요 ${missing.length}개` : ''}</p>` : ''}</div>
          <div class="linked-run-links">${job.report_url ? `<a class="btn" href="${esc(job.report_url)}">${isDone ? '최종 보고서' : '진행 상황 보기'}</a>` : ''}
          ${job.pr?.url ? `<a class="btn primary" href="${esc(job.pr.url)}" target="_blank" rel="noopener noreferrer">GitHub에서 초안 PR 보기</a>` : ''}</div></header>
          ${job.error ? `<p class="linked-error" role="alert">${esc(job.error)}</p>` : ''}
          ${job.repair ? `<dl class="linked-stats"><div><dt>발견한 결함</dt><dd>${esc(job.repair.before ?? '—')}</dd></div><div><dt>검증된 수정</dt><dd>${esc(job.repair.fixed ?? '—')}</dd></div><div><dt>사용자 흐름 통과</dt><dd>${esc(job.repair.journeys?.after ?? job.repair.journeys?.before ?? '—')} / ${esc(job.repair.journeys?.total ?? '—')}</dd></div></dl>` : ''}
          ${rows.length ? `<ul class="linked-matches">${rows.map(row => `<li><span>${esc(row.frame.name)}</span><code>${esc(row.path)}</code><span>${esc(row.frame.width)}px</span></li>`).join('')}</ul>` : ''}
          ${isDone && missing.length ? `<div class="linked-missing"><h3>주소를 확인할 프레임</h3><p>해당 화면을 열 수 있는 주소를 지정해 다시 검사하세요.</p>
              <datalist id="linked-routes">${(job.routes || []).map(route => `<option value="${esc(route)}"></option>`).join('')}</datalist>
              ${missing.map(({ frame, choices }) => {
                const key = frame.key + ':' + frame.id
                return `<label><span>${esc(frame.name)} <small>${esc(frame.page)}</small></span><input type="text" data-frame="${esc(key)}" list="linked-routes" placeholder="${esc(choices.join(' / ') || '/products')}" value="${esc(saved.mappings?.[key] || '')}"></label>`
              }).join('')}</div>` : ''}
        </section>`
    }
    async function follow (runId) {
      if (version !== current) return
      try {
        const job = await api('/api/linked-review/status?run=' + encodeURIComponent(runId))
        if (version !== current) return
        update(job)
        if (active) poll = setTimeout(() => follow(runId), 1800)
      } catch (error) {
        if (version !== current) return
        active = false
        byId('linked-error').textContent = error.message
        sync()
      }
    }
    launch.onclick = async () => {
      byId('linked-error').textContent = ''
      const mappings = { ...saved.mappings }
      for (const row of result.querySelectorAll('[data-frame]')) {
        if (row.value.trim()) mappings[row.dataset.frame] = row.value.trim()
        else delete mappings[row.dataset.frame]
      }
      saved.mappings = mappings
      saved.publish = publish.checked
      saved.app_dir = appFolder.value.trim()
      active = true
      sync()
      try {
        const run = await api('/api/linked-review/start', {
          figma_url: saved.figma.url, github_url: saved.github.url, mode: 'model',
          publish: saved.publish, app_dir: saved.app_dir, mappings
        })
        if (version !== current) return
        saved.run = run.run_id
        persist()
        update(run)
        await follow(run.run_id)
      } catch (error) {
        if (version !== current) return
        active = false
        sync()
        byId('linked-error').textContent = error.message
      }
    }
    if (saved.run) follow(saved.run)
  }
  return { mount, close }
})()
