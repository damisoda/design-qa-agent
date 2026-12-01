const fs = require('node:fs')
const path = require('node:path')
const { readJSON } = require('../core/util')
const { assertVerifiedCombined } = require('../fix/validation')

// Both the history and the final report use approved fixes, never candidate totals.
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
const list = value => Array.isArray(value) ? value : []
const sizeText = value => list(value).length >= 2 ? value.slice(0, 2).join('×') : String(value || '').replace('x', '×')
const dateText = value => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul'
}).format(new Date(value)) + ' (KST)' : ''
const detail = value => String(value || '').split('\n')[0].slice(0, 260)

function readResult (dir, { running = false, legacyJob = null } = {}) {
  const load = (file, fallback) => readJSON(path.join(dir, file), fallback)
  const manifest = load('manifest.json', null)
  let linked = load('linked-review.json', null)
  if (!manifest && !linked) return null
  const active = ['queued', 'preparing', 'comparing', 'publishing'].includes(linked?.state)
  if (active) {
    const worker = load('linked-worker.json', {})
    try { if (worker.pid) process.kill(worker.pid, 0) } catch (error) {
      if (error.code === 'ESRCH') linked = { ...linked, state: 'interrupted', error: '실행 프로세스가 중단됐습니다.' }
    }
  }
  const repair = load('local-repair.json', null)
  const pipeline = load('pipeline.json', {})
  const fixes = load('fix/fixes.json', {})
  const storedDefects = load('defects.json', null)
  const defects = list(storedDefects)
  let checked = null
  try { checked = assertVerifiedCombined(fixes.combined) } catch { /* Failed candidates are visible only as unresolved. */ }
  const fixedIds = new Set(checked?.fixed || [])
  const reported = defects.filter(defect => !defect.accepted && defect.status !== 'resolved')
  const found = manifest?.summary && Array.isArray(storedDefects) ? reported.length : null
  const fixed = reported.filter(defect => fixedIds.has(defect.id)).length
  const remaining = found === null ? null : Math.max(0, found - fixed)
  const missing = list(linked?.missing)
  const isRunning = running || (linked ? ['queued', 'preparing', 'comparing', 'publishing'].includes(linked.state) : manifest?.status === 'running')
  const failure = linked?.error || repair?.error || manifest?.error
  const incomplete = ['failed', 'interrupted'].includes(linked?.state) || (manifest?.summary && found === null) ||
    ['error', 'incomplete', 'cancelled'].includes(manifest?.status) || manifest?.exit_code === 2 ||
    list(manifest?.failures).length > 0 || manifest?.summary?.failed_sizes > 0
  const legacyPr = load('fix/pr.json', {})
  const rawPr = linked?.pr || (legacyPr.pushed ? legacyPr : null)
  let pr = null
  try {
    const url = new URL(rawPr?.url)
    if (url.origin === 'https://github.com' && /^\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?$/.test(url.pathname)) pr = url.href
  } catch {}
  const state = isRunning ? 'running'
    : incomplete ? 'incomplete'
      : linked?.state === 'needs_mapping' || missing.length ? 'mapping'
        : linked?.state === 'publish_failed' ? 'publish_failed'
          : pr ? 'published'
            : remaining > 0 ? 'attention'
              : fixed > 0 ? 'verified' : manifest?.summary ? 'inspected' : 'incomplete'
  const labels = {
    running: legacyJob === 'fix' || repair?.state === 'repairing' ? '수정 검증 중' : linked?.state === 'publishing' ? 'PR 게시 중' : '검사 중',
    incomplete: '검사 미완료', mapping: '화면 연결 필요', publish_failed: 'PR 게시 실패', published: '초안 PR 게시',
    attention: '남은 결함 있음', verified: '수정 검증 완료', inspected: '검사 완료'
  }
  const inferredRepo = linked?.github_url?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/)?.[1]
  const title = linked?.repository?.repo || inferredRepo ||
    manifest?.title?.replace(/\s*·\s*[^·]+\(작업 중\)$/, '').replace(/\s*·\s*/g, ' / ') ||
    manifest?.targets?.head?.ref || '디자인 검사'
  const recipes = list(manifest?.recipes)
  const routes = new Map(list(load('recipe-snapshot.json', null)).map(row => [row.id, row.start?.path]))
  const screens = recipes.map(row => ({
    id: row.id, title: row.title, route: routes.get(row.id),
    design: manifest?.design?.[row.id],
    sizes: list(manifest?.recipe_sizes?.[row.id] || manifest?.sizes).map(sizeText),
    remaining: found === null ? null : reported.filter(d => d.screen === row.id && !fixedIds.has(d.id)).length
  }))
  return {
    id: path.basename(dir), state, label: labels[state], title, pr, found, fixed, remaining, screens,
    pending: ['incomplete', 'mapping', 'publish_failed', 'attention'].includes(state),
    started: manifest?.started_at || linked?.started_at || repair?.started_at || fs.statSync(dir).mtime.toISOString(),
    finished: linked?.finished_at || repair?.updated_at || pipeline.finished_at || manifest?.finished_at || null,
    duration: pipeline.total_sec ?? manifest?.total_sec,
    missing, failure, checked, fixedIds, defects, manifest, linked, repair
  }
}

function history (dir, context) {
  const entry = readResult(dir, context)
  if (!entry) return null
  const { id, state, label, title, pr, found, fixed, remaining, screens, pending, started, duration } = entry
  return {
    id, state, label, title, pr, found, fixed, remaining, pending, started, duration,
    screens: screens.length,
    detail: entry.linked?.repository?.branch || entry.manifest?.targets?.head?.ref || '',
    report_url: '/reports/' + encodeURIComponent(id)
  }
}

function imageURI (dir, relative) {
  if (typeof relative !== 'string' || !/\.(png|jpe?g)$/i.test(relative)) return null
  try {
    const file = fs.realpathSync(path.resolve(dir, relative))
    if (!file.startsWith(fs.realpathSync(dir) + path.sep) || fs.statSync(file).size > 1_500_000) return null
    const ext = /\.png$/i.test(file) ? 'png' : 'jpeg'
    return 'data:image/' + ext + ';base64,' + fs.readFileSync(file).toString('base64')
  } catch { return null }
}

function dimensions (value) {
  const match = String(value || '').match(/^(\d+)x(\d+)$/)
  return match && Number(match[1]) > 0 && Number(match[2]) > 0 ? [Number(match[1]), Number(match[2])] : null
}

function comparisonMedia (dir, report, fixes, name) {
  const saved = readJSON(path.join(dir, 'fix/comparison.json'), {})
  const paired = list(saved.frames).filter(row => row.paired && row.before && row.after && row.before !== row.after)
  const designs = report.manifest?.design || {}
  const visual = fixes.filter(fix => fix.kind === 'design')
  const sameScreen = screen => visual.find(fix => fix.screen === screen)
  const available = []
  if (report.checked) {
    available.push(...list(saved.design_frames))
    // Older runs stored original-size captures alongside their browser screenshots.
    for (const [screen, design] of Object.entries(designs)) {
      const original = paired.find(row => row.screen === screen)
      if (!original || !design?.png || !dimensions(design.base)) continue
      const capture = `${screen.replace(/\//g, '_')}_design_${design.base}.png`
      available.push({
        screen, title: design.frame, size: design.base, figma: design.png, figma_base: design.base,
        figma_same_size: true, scroll_y: 0, paired: true,
        before: path.join(path.dirname(original.before), capture),
        after: path.join(path.dirname(original.after), capture)
      })
    }
    available.push(...paired.map(row => ({
      ...row, figma: row.figma || designs[row.screen]?.png, figma_base: row.figma_base || designs[row.screen]?.base
    })))
  }
  const priority = row => (sameScreen(row.screen) ? 100 : 0) + (row.figma_same_size ? 45 : 0) +
    (row.figma ? 20 : 0) + (row.scroll_y === 0 ? 10 : 0) + Math.max(0, (row.before_issues || 0) - (row.after_issues || 0))
  available.sort((a, b) => priority(b) - priority(a))

  for (const row of available) {
    const original = imageURI(dir, row.before)
    const improved = imageURI(dir, row.after)
    if (!original || !improved) continue
    const mockup = imageURI(dir, row.figma)
    if (row.figma && !mockup && row.figma_same_size) continue
    const panes = [
      ...(mockup ? [{ title: 'Figma 목업', size: row.figma_base, src: mockup }] : []),
      { title: '수정 전', size: row.size, src: original },
      { title: '수정 후', size: row.size, src: improved }
    ]
    return captureSection(row.title || name(row.screen), row, sameScreen(row.screen), panes,
      mockup ? 'Figma 목업과 수정 전후' : '수정 전후')
  }

  for (const [screen, design] of Object.entries(designs)) {
    if (!design?.png || !dimensions(design.base)) continue
    const mockup = imageURI(dir, design.png)
    const shot = path.join('shots', 'head', `${screen.replace(/\//g, '_')}_design_${design.base}.png`)
    const implementation = imageURI(dir, shot)
    if (!mockup || !implementation) continue
    const row = { size: design.base, figma_same_size: true }
    return captureSection(design.frame || name(screen), row, null, [
      { title: 'Figma 목업', size: design.base, src: mockup },
      { title: '현재 구현', size: design.base, src: implementation }
    ], 'Figma 목업과 현재 구현')
  }
  return ''
}

function captureSection (title, row, fix, panes, heading) {
  const size = dimensions(row.size)
  const aligned = size && (row.figma_same_size || panes.every(pane => pane.title !== 'Figma 목업'))
  const [width, height] = size || []
  const element = row.figma_same_size && fix?.elements?.[0]
  const top = element?.box?.top
  const bottom = element?.box?.bottom
  const mock = element?.design?.box
  const focus = aligned && [top, bottom, mock?.y, mock?.h].every(Number.isFinite)
  const start = focus ? Math.max(0, Math.min(height - 1, Math.floor(Math.min(top, mock.y) - 40))) : 0
  const end = aligned ? Math.min(height, focus
    ? Math.ceil(Math.max(start + 275, bottom + 40, mock.y + mock.h + 40))
    : 620) : null
  const crop = aligned ? ` style="--capture-ratio:${width}/${end - start};--capture-offset:${start / height * 100}%"` : ''
  const clipped = aligned && (start > 0 || end < height)
  const note = clipped
    ? `같은 세로 구간 ${start}–${end}px을 표시했습니다.`
    : !aligned && panes.length === 3 ? 'Figma 목업과 브라우저 캡처의 원본 크기를 각각 표시했습니다.' : ''
  const focusText = fix && detail(fix.evidence?.[0]?.text || fix.rule_name)
  return `<section class="report-section report-comparison" aria-labelledby="report-comparison-title"><h2 id="report-comparison-title">${escape(heading)}</h2>
<p>${escape(title)}${focusText ? ` <span class="report-caption">/ ${escape(focusText)}</span>` : ''}</p>
<div id="report-comparison-images" class="report-evidence ${panes.length === 3 ? 'report-triptych' : ''}"${crop}>${panes.map(pane => `<figure><figcaption><strong>${escape(pane.title)}</strong>${pane.size ? `<span>${escape(sizeText(pane.size))}</span>` : ''}</figcaption><div class="report-capture ${aligned ? 'aligned' : ''}"><img src="${pane.src}" alt="${escape(title + ' ' + pane.title)}"></div></figure>`).join('')}</div>
${note ? `<div class="report-capture-note"><p class="report-caption">${escape(note)}</p>${clipped ? `<button type="button" class="report-button" aria-controls="report-comparison-images" aria-expanded="false" onclick="const full = document.getElementById('report-comparison-images').classList.toggle('full'); this.setAttribute('aria-expanded', full); this.textContent = full ? '비교 영역 보기' : '전체 화면 보기'">전체 화면 보기</button>` : ''}</div>` : ''}</section>`
}

const reportCSS = () => fs.readFileSync(path.join(__dirname, '..', 'ui', 'final-report.css'), 'utf8')
const itemName = defect => list(defect.labels).join(', ') || defect.rule_name || defect.rule
const isSuccess = state => ['published', 'verified', 'inspected'].includes(state)

function render (dir, { standalone = false, running = false } = {}) {
  const report = readResult(dir, { running })
  if (!report) return null
  const { id, state, label, title, pr, found, fixed, remaining, screens, missing, checked, repair, linked, manifest } = report
  const name = screen => screens.find(entry => entry.id === screen)?.title || screen
  const failures = list(manifest?.failures)
  const before = list(manifest?.journeys)
  const after = list(checked?.journeys)
  const journeyKey = row => JSON.stringify([row.screen, row.id, row.size])
  const outcomes = new Map(after.map(row => [journeyKey(row), row.ok]))
  const reportPath = '/reports/' + encodeURIComponent(id)
  const reference = linked?.sha || manifest?.build?.head?.sha || manifest?.local?.git?.head
  const ready = state !== 'running'
  const format = (value, item) => value == null ? '미측정' : value + item
  const table = (headers, rows) => `<div class="report-table"><table><thead><tr>${headers.map(text => `<th scope="col">${escape(text)}</th>`).join('')}</tr></thead><tbody>${rows.map(entries => `<tr>${entries.map((text, index) => `<td><span class="report-mobile-label" aria-hidden="true">${escape(headers[index])}</span><span>${escape(text)}</span></td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  const link = (url, text) => `<a class="report-button" href="${escape(url)}">${escape(text)}</a>`
  const metric = (text, value, note) => `<div><dt>${escape(text)}</dt><dd>${escape(value)}</dd>${note ? `<p>${escape(note)}</p>` : ''}</div>`
  const fixes = report.defects.filter(d => !d.accepted && report.fixedIds.has(d.id))
  const unresolved = report.defects.filter(d => !d.accepted && !report.fixedIds.has(d.id) && d.status !== 'resolved')
  const changes = [...new Set(list(checked?.edits).map(row => row.file).filter(Boolean))]
  const evidence = defect => {
    const row = before.find(run => run.screen === defect.screen && !run.ok && list(defect.labels).includes(run.id))
    const expect = row?.step?.expect
    const wanted = expect?.text ?? expect?.contains ?? expect?.path
    if (wanted !== undefined && typeof row.observed === 'string') {
      return detail(`기대 ${wanted} / 관측 ${row.observed}`)
    }
    return detail(defect.evidence?.[0]?.text || defect.widths?.[0]?.text || defect.rule_name || defect.rule)
  }
  const defectTable = rows => table(['화면', '결함', '근거'], rows.map(d => [name(d.screen), itemName(d), evidence(d)]))
  const media = comparisonMedia(dir, report, fixes, name)
  const change = checked ? format(checked.regress.length, '건') : '미검증'
  const knownNew = fixed ? `수정 전 ${found}건에서 ${remaining}건으로 줄었습니다.` : ''
  const prMessage = pr ? '검증된 수정으로 초안 PR을 게시했습니다.'
    : state === 'publish_failed' ? '수정 검증은 완료됐지만 GitHub 게시 단계가 실패했습니다.'
      : linked?.publish ? 'PR 게시에 필요한 검사와 수정 조건이 아직 충족되지 않았습니다.' : '이 실행에서 게시된 PR이 없습니다.'

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} | DQA 최종 보고서</title><style>${reportCSS()}</style></head>
<body><main class="report-shell">
${standalone ? '' : `<nav class="report-nav" aria-label="보고서 동작">${link('/#/', '검사 기록')}<div>${ready ? link(reportPath + '?download=1', 'HTML 다운로드') + '<button type="button" class="report-button" onclick="window.print()">인쇄/PDF 저장</button>' : '<button type="button" class="report-button" onclick="window.location.reload()">상태 새로고침</button>'}</div></nav>`}
<header class="report-hero"><div><span class="report-product">DQA</span><h1>${ready ? '최종 보고서' : '검사 진행 상황'}</h1><p class="report-project">${escape(title)}</p></div><span class="report-status ${isSuccess(state) ? 'success' : 'review'}">${escape(label)}</span></header>
<p class="report-date">${escape(dateText(report.started))}${reference ? ` <span>기준 커밋 <code>${escape(reference.slice(0, 12))}</code></span>` : ''}</p>
<dl class="report-metrics">${metric('검사에서 발견', format(found, '건'))}${metric('검증된 수정', fixed + '건', knownNew)}${metric('남은 결함', format(remaining, '건'))}${metric('수정 후 새 회귀', change)}</dl>
${report.failure || missing.length || failures.length ? `<section class="report-section report-attention"><h2>확인이 필요한 항목</h2>
  ${report.failure ? `<p>${escape(detail(report.failure))}</p>` : ''}
  ${missing.length ? `<p>주소를 확인하지 못한 Figma 프레임 ${missing.length}개</p><ul>${missing.map(row => `<li>${escape(row.frame?.name || row.name || '이름 없음')}${list(row.choices).length ? ' / 후보 ' + escape(row.choices.join(', ')) : ''}</li>`).join('')}</ul>` : ''}
  ${failures.length ? table(['화면', '크기', '검사 오류'], failures.map(row => [name(row.screen), sizeText(row.size), detail(row.error)])) : ''}</section>` : ''}
${media}
<section class="report-section"><h2>검사 범위</h2>${screens.length ? table(['화면', '주소', '비교한 Figma 프레임', '검사 대상 크기', '남은 결함'], screens.map(row => [row.title, row.route || '—', row.design ? [row.design.frame, sizeText(row.design.base)].filter(Boolean).join(' / ') : '연결 없음', row.sizes.join(', ') || '—', format(row.remaining, '건')])) : '<p>저장된 브라우저 측정이 없습니다.</p>'}
${report.duration != null ? `<p class="report-caption">최초 화면 검사 ${escape(Math.round(report.duration))}초</p>` : ''}</section>
${fixes.length ? `<section class="report-section"><h2>해결한 결함</h2>${defectTable(fixes)}</section>` : ''}
${unresolved.length ? `<section class="report-section"><h2>남은 결함</h2>${defectTable(unresolved)}</section>` : ''}
${before.length ? `<section class="report-section"><h2>사용자 흐름</h2><p>수정 전 ${before.filter(row => row.ok).length}/${before.length} 통과${after.length ? ` → 수정 후 ${after.filter(row => row.ok).length}/${after.length} 통과` : ''}</p>${table(['화면', '흐름', '크기', '수정 전', '수정 후'], before.map(row => [name(row.screen), row.id, sizeText(row.size), row.ok ? '통과' : '실패', outcomes.has(journeyKey(row)) ? (outcomes.get(journeyKey(row)) ? '통과' : '실패') : '미검증']))}</section>` : ''}
<section class="report-section"><h2>수정과 PR</h2>${repair?.model ? `<p>로컬 모델 ${escape(repair.model)}. 검증된 모델 패치 ${escape(repair.model_repairs ?? 0)}개.</p>` : ''}
${changes.length ? `<p>수정 파일 ${changes.map(file => `<code>${escape(file)}</code>`).join(', ')}</p>` : ''}
${list(checked?.project_checks || repair?.project_checks).length ? table(['프로젝트 검사', '결과'], list(checked?.project_checks || repair?.project_checks).map(row => [row.name, row.ok ? '통과' : '실패'])) : ''}
<p>${escape(prMessage)}</p>${pr ? link(pr, 'GitHub에서 초안 PR 보기') : ''}
${!standalone && manifest ? `<div class="report-detail-links">${link('/#/runs/' + encodeURIComponent(id), '검사 상세')}${checked ? link('/#/runs/' + encodeURIComponent(id) + '/fix', '수정 패치 확인') : ''}</div>` : ''}</section>
<footer class="report-footer">실행 ID <code>${escape(id)}</code>${report.finished ? ` <span>완료 ${escape(dateText(report.finished))}</span>` : ''}</footer></main></body></html>`
}

function save (dir) {
  const result = render(dir, { standalone: true })
  if (result) fs.writeFileSync(path.join(dir, 'final-report.html'), result)
}

module.exports = { history, render, save }
