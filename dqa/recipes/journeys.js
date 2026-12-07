// Journeys run independently in fresh browser contexts using trusted recipe fixtures.
const path = require('node:path')
const fs = require('node:fs')
const { newContext } = require('../measure/browser')
const { pool, sha1, writeJSON } = require('../core/util')
const { configureContext, enterScreen } = require('./runner')

function observation (expected) {
  if (expected.path) return location.pathname
  const nodes = [...document.querySelectorAll(expected.selector)]
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  if (expected.elements) {
    const properties = [...new Set(expected.elements.flatMap(item => Object.keys(item.styles || {})))]
    const rows = nodes.filter(visible).map(el => {
      const css = getComputedStyle(el)
      return {
        tag: el.localName,
        text: (el.getAttribute('aria-label') || el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
        styles: Object.fromEntries(properties.map(property => [property, css.getPropertyValue(property).trim()]))
      }
    })
    return expected.candidate_texts ? rows.filter(row => expected.candidate_texts.includes(row.text)) : rows
  }
  if (expected.count !== undefined) return nodes.filter(visible).length
  const el = nodes[0]
  if (!el || !visible(el)) return null
  if (expected.above) {
    const next = document.querySelector(expected.above)
    return next && visible(next) ? next.getBoundingClientRect().top - el.getBoundingClientRect().bottom : null
  }
  if (expected.max_height !== undefined) return el.getBoundingClientRect().height
  if (expected.disabled !== undefined) return el.disabled
  return (el.innerText || '').trim()
}

function layoutObservation (selector) {
  const metrics = element => {
    if (!element) return null
    const cs = getComputedStyle(element)
    return {
      height: Math.round(element.getBoundingClientRect().height),
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      flexGrow: cs.flexGrow,
      flexShrink: cs.flexShrink,
      flexBasis: cs.flexBasis,
      position: cs.position,
      overflowY: cs.overflowY
    }
  }
  const element = document.querySelector(selector)
  return { element: metrics(element), parent: metrics(element?.parentElement) }
}

function matchesObservation (expected, value) {
  if (expected.elements) {
    return Array.isArray(value) && value.length === expected.elements.length &&
      expected.elements.every((item, index) => {
        const observed = value[index]
        return (item.tag === undefined || item.tag === observed.tag) &&
          (item.text === undefined || item.text === observed.text) &&
          Object.entries(item.styles || {}).every(([property, style]) => observed.styles[property] === style)
      })
  }
  if (expected.path) return value === expected.path
  if (expected.count !== undefined) return value === expected.count
  if (expected.disabled !== undefined) return value === expected.disabled
  if (expected.text !== undefined) return value === expected.text
  if (expected.above) return typeof value === 'number' && value >= -1
  if (expected.max_height !== undefined) return typeof value === 'number' && value <= expected.max_height
  return typeof value === 'string' && typeof expected.contains === 'string' && value.includes(expected.contains)
}

async function runJourneys (browser, { origin, recipe, sizes, run, side }) {
  const ordered = [...sizes].sort((a, b) => a[0] - b[0])
  const widths = [...new Map([ordered[0], ordered.at(-1)].filter(Boolean).map(s => [s.slice(0, 2).join('x'), s])).values()]
  const cases = (recipe.journeys || []).flatMap(journey => widths.map(([width, height]) => ({ journey, width, height })))
  return pool(cases, 3, async ({ journey, width, height }) => {
    const size = `${width}x${height}`
    run.event?.('journey', `${side} ${recipe.id} ${size}: ${journey.id} 시작`)
    const stubbed = []
    const blocked = []
    const ctx = await newContext(browser, { origin, width, height, clock: recipe.clock, allowHosts: recipe.allow_hosts, stubs: [...(journey.stubs || []), ...(recipe._stubs || [])], stubbed, blocked })
    const row = { id: journey.id, screen: recipe.id, size, ok: false, checks: [], assertions: [], failed_step: null, error: null }
    // 같은 출처의 데이터 요청이 4xx, 5xx나 HTML(정적 서버의 대체 페이지)로 돌아오면 검사 환경에 응답할 서버가 없는 것이다
    // 화면을 여는 동안 나간 요청은 빼고, 흐름의 조작 뒤에 나간 요청만 센다
    const unserved = []
    let acting = false
    ctx.on('response', res => {
      if (!acting) return
      const type = res.request().resourceType()
      if (type !== 'fetch' && type !== 'xhr') return
      const html = /text\/html/.test(res.headers()['content-type'] || '')
      if (res.status() >= 400 || html) unserved.push({ url: res.url().slice(0, 200), type, status: res.status() })
    })
    try {
      await configureContext(ctx, recipe, origin)
      const page = await ctx.newPage()
      page.setDefaultTimeout(4000)
      let step = 0
      let current
      let lastInput
      try {
        for (const action of journey.steps) {
          current = action
          step++
          acting = !(action.enter_screen === true || action.goto)
          if (action.enter_screen === true) {
            await enterScreen(page, recipe, { origin })
          } else if (action.goto) {
            const url = new URL(action.goto, origin)
            if (!action.goto.startsWith('/') || url.origin !== origin) throw Error('journey paths must stay inside the app')
            await page.goto(url.href, { waitUntil: 'domcontentloaded' })
          } else if (action.hover) await page.locator(action.hover).hover()
          else if (action.click) await page.locator(action.click).click()
          else if (action.fill) await page.locator(action.fill).fill(action.value)
          else if (action.press) await page.locator(action.press).press(action.key)
          else if (action.check) await page.locator(action.check).check()
          else if (action.reload) await page.reload({ waitUntil: 'domcontentloaded' })
          else if (action.expect) {
            const expected = action.expect
            if (Object.hasOwn(expected, 'elements') &&
                (typeof expected.selector !== 'string' || !expected.selector.trim() || !Array.isArray(expected.elements) ||
                  expected.elements.some(item => !item || typeof item !== 'object' || Array.isArray(item)))) {
              throw Error('요소 검증에는 CSS 선택자와 기대 요소 배열이 필요합니다.')
            }
            const assertion = { expected, trigger: lastInput }
            row.assertions.push(assertion)
            if (expected.request) {
              const request = await page.waitForFunction(url => performance.getEntriesByType('resource').some(e => new URL(e.name).pathname === url), expected.request, { timeout: 4000 })
              await request.dispose()
              const called = stubbed.some(s => new URL(s.url).pathname === expected.request)
              assertion.observed = called
              if (!called) throw Error('expected stubbed API request was not recorded')
            } else {
              const until = Date.now() + 4000
              while (true) {
                const value = await page.evaluate(observation, expected)
                assertion.observed = value
                const pass = matchesObservation(expected, value)
                if (pass) break
                if (Date.now() >= until) {
                  row.observed = value
                  if (expected.above || expected.max_height !== undefined) {
                    assertion.layout = await page.evaluate(layoutObservation, expected.selector)
                    row.layout = assertion.layout
                  }
                  throw Error('visible browser state differed from expectation')
                }
                await page.waitForTimeout(80)
              }
            }
            row.checks.push(action.name || JSON.stringify(expected))
          } else throw Error('unknown journey step')
          if (!action.expect) lastInput = action
        }
        row.ok = true
      } catch (err) {
        row.failed_step = step
        row.step = current
        row.trigger = lastInput
        row.error = `${journey.id} ${size}, step ${step}: ${err.message.slice(0, 420)}`
      }
      const key = sha1(JSON.stringify([recipe.id, journey.id])).slice(0, 12)
      const file = `journeys/${side}/${key}_${size}.json`
      if (!row.ok) {
        const shot = file.replace(/\.json$/, '.png')
        fs.mkdirSync(path.dirname(run.file(shot)), { recursive: true })
        if (await page.screenshot({ path: run.file(shot) }).then(() => true, () => false)) row.shot = shot
      }
      row.stubbed = stubbed.map(s => ({ method: s.method, path: new URL(s.url).pathname }))
      // 검사 환경이 막은 데이터 요청(fetch, xhr, websocket). 흐름 실패가 앱 탓인지 환경 탓인지 가르는 근거다
      row.blocked = blockedApiCalls(blocked)
      row.unserved = blockedApiCalls(unserved)
      writeJSON(run.file(file), row)
      run.event?.('journey', `${side} ${recipe.id} ${size}: ${journey.id} ${row.ok ? '통과' : '실패'}`)
      return row
    } finally { await ctx.close() }
  })
}

function journeyDefects (rows, recipe) {
  const defects = new Map()
  for (const row of rows.filter(row => !row.ok)) {
    const rule = 'J1'
    const fp = `journey|${row.id}`
    const id = sha1(`${recipe.id}|${fp}`).slice(0, 12)
    const [w, h] = row.size.split('x').map(Number)
    const selector = row.step?.expect?.selector || row.step?.click || row.step?.fill || row.step?.press
    const trigger = row.trigger ? `직전 브라우저 동작 ${JSON.stringify(row.trigger)}. ` : ''
    const layout = row.layout ? ` 화면 요소와 부모 실측 ${JSON.stringify(row.layout)}.` : ''
    const text = `${row.error}. ${trigger}기대 ${JSON.stringify(row.step)}. 화면 관측 ${JSON.stringify(row.observed ?? null)}.${layout}`
    const record = defects.get(id) || {
      id, kind: 'journey', rule, rule_name: '사용자 흐름 실패', severity: '높음', screen: recipe.id,
      screen_title: recipe.title, labels: [row.id], fps: [fp], max_px: 0,
      widths: [], evidence: [], journey: { id: row.id, selector }, elements: selector ? [{ path: selector, label: row.id }] : [], diag: []
    }
    record.widths.push({ w, h, px: 0, text, shot: row.shot })
    record.evidence.push({ id: 'J' + record.widths.length, text, shot: row.shot })
    defects.set(id, record)
  }
  return [...defects.values()]
}

function blockedApiCalls (blocked = []) {
  const out = []
  for (const r of blocked) {
    if (!['fetch', 'xhr', 'websocket', 'eventsource'].includes(r.type)) continue
    let host = r.url; try { const u = new URL(r.url); host = u.origin + u.pathname } catch (e) {}
    if (!out.includes(host)) out.push(host)
  }
  return out.slice(0, 5)
}

// 수정 전에 실패한 흐름이 검사 환경에서 막혔거나 응답을 못 받은 데이터 요청을 냈고 대역(stub)도 없으면, 코드를 고쳐도 통과할 수 없다
function environmentBlocked (defect, rows = []) {
  if (defect.kind !== 'journey') return null
  const row = rows.find(r => r.screen === defect.screen && r.id === defect.journey?.id && !r.ok && (r.blocked?.length || r.unserved?.length))
  return row ? { scenario: row.id, size: row.size, blocked: row.blocked || [], unserved: row.unserved || [] } : null
}

function relatedJourneyEvidence (defect, rows) {
  const selector = defect.journey?.selector
  if (!selector) return []
  const evidence = new Map()
  const scenarios = rows.filter(row => row.screen === defect.screen)
    .sort((a, b) => Number(a.ok === true) - Number(b.ok === true))
  for (const row of scenarios) {
    const matching = (row.assertions || []).filter(a => a.expected.selector === selector)
    const assertion = matching.find(a => a.expected === row.step?.expect ||
      (a.observed !== undefined && !matchesObservation(a.expected, a.observed))) || matching[0]
    if (!assertion || evidence.has(row.id)) continue
    evidence.set(row.id, { scenario: row.id, request: row.stubbed, ...assertion })
  }
  return [...evidence.values()].slice(0, 8)
}

// 검사 서버 포트는 빌드마다 바뀌므로 출처를 떼고 경로로 비교한다
const envCalls = r => [...(r.blocked || []), ...(r.unserved || [])].map(u => u.replace(/^[a-z]+:\/\/[^/]+/, ''))
function environmentSame (b, a) {
  if (b.ok || !b.failed_step || a.failed_step !== b.failed_step) return false
  const was = envCalls(b)
  return was.length > 0 && envCalls(a).some(u => was.includes(u))
}
function journeyRegressions (before = [], after = [], final = false, environment = []) {
  const errors = []
  const key = j => `${j.screen}|${j.id}|${j.size}`
  for (const b of before) {
    const a = after.find(x => key(x) === key(b))
    if (!a) { errors.push(key(b) + ' 사용자 흐름 검사 누락'); continue }
    // 최종 검증에서도 검사 환경 탓으로 수정 전부터 같은 단계에서 실패한 흐름(막혔거나 응답 못 받은 데이터 요청)은 빼고 따로 남긴다
    if (!a.ok && final && environmentSame(b, a)) { environment.push(key(a)); continue }
    if (!a.ok && (final || b.ok || !a.failed_step || !b.failed_step || a.failed_step < b.failed_step)) errors.push(a.error || key(a) + ' 사용자 흐름 실패')
  }
  for (const a of after) if (!a.ok && !before.some(b => key(b) === key(a))) errors.push(a.error || key(a) + ' 새 사용자 흐름 실패')
  return errors
}
module.exports = { runJourneys, journeyDefects, journeyRegressions, relatedJourneyEvidence, environmentBlocked, blockedApiCalls }
