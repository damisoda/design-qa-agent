// Inspect controls and feedback in a browser. Page functions have no Node dependencies.
const path = require('node:path')
const fs = require('node:fs')
const { settle } = require('../measure/browser')

function formInventory () {
  const label = el => String(el.getAttribute('aria-label') || el.labels?.[0]?.textContent ||
    el.getAttribute('placeholder') || el.textContent || el.name || '').trim().replace(/\s+/g, ' ').slice(0, 120)
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    !el.closest('[aria-hidden="true"],[inert]') && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
  const describe = el => {
    const parts = []
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (!node.parentElement) break
      parts.unshift(node.tagName.toLowerCase() + ':nth-child(' + ([...node.parentElement.children].indexOf(node) + 1) + ')')
    }
    const locator = ['body', ...parts].join(' > ')
    const title = label(el)
    const rect = el.getBoundingClientRect()
    return {
      path: locator, fp: `${el.tagName.toLowerCase()}|${title || locator}`, label: title,
      tag: el.tagName.toLowerCase(), cls: [...el.classList], pcls: [...(el.parentElement?.classList || [])],
      box: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
    }
  }
  const fields = [...document.querySelectorAll('input,textarea,select')].filter(el => visible(el) && !el.disabled && !el.readOnly &&
    (!el.matches('input') || /^(text|search|date|datetime-local|email|number|password|tel|time|url)$/.test(el.type)))
  const empty = el => el.matches('input,textarea') && !el.value.trim()
  const submitters = [...document.querySelectorAll('button,[role="button"],input[type="submit"],[tabindex]')].filter(el => {
    if (!visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') return false
    if (el.form && el.type === 'submit') return fields.some(field => field.form === el.form && empty(field))
    const control = el.matches('button,[role="button"]') || (el.tabIndex >= 0 && getComputedStyle(el).cursor === 'pointer')
    return !el.form && control && fields.filter(empty).length >= 2 && /^(?:submit(?:\s+(?:form|report|application))?|(?:.{0,26}\s)?(?:제출|접수|전송))$/iu.test(label(el))
  }).map(describe)
  const measured = []
  if (fields.length >= 2) for (const field of fields.filter(el => el.matches('input'))) {
    const value = Math.round(field.getBoundingClientRect().height)
    const style = getComputedStyle(field)
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2
    const threshold = Math.max(140, Math.ceil(line * 5))
    if (value < threshold || !label(field)) continue
    const parent = field.parentElement
    const parentStyle = parent && getComputedStyle(parent)
    measured.push({
      rule: 'F2', metric: 'field_height_px', value, threshold,
      text: `한 줄 입력칸의 실제 높이가 ${value}px입니다. 글자 한 줄은 약 ${Math.round(line)}px입니다.`,
      diag: { code: 'oversized_single_line_input', text: `입력 flex-grow ${style.flexGrow}, flex-basis ${style.flexBasis}, 부모 높이 ${parentStyle?.height}, 부모 display ${parentStyle?.display}.` },
      el: { ...describe(field), form_layout: { flex_grow: Number(style.flexGrow), minimum_height: Math.max(24, Math.ceil(line * 1.5)) } }
    })
  }
  return { fields: fields.map(describe), submitters, measured }
}

function visibleFeedback () {
  return [...document.querySelectorAll('[role="alert"],[aria-live="assertive"],[aria-invalid="true"][aria-errormessage]')].flatMap(node => {
    const el = node.hasAttribute('aria-errormessage') ? document.getElementById(node.getAttribute('aria-errormessage')) : node
    if (!el || el.closest('[aria-hidden="true"],[inert]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return []
    const label = el.innerText?.trim().replace(/\s+/g, ' ').slice(0, 120)
    if (!label) return []
    const parts = []
    for (let n = el; n && n !== document.body; n = n.parentElement) parts.unshift(n.tagName.toLowerCase() + ':nth-child(' + ([...n.parentElement.children].indexOf(n) + 1) + ')')
    return [{ label, path: ['body', ...parts].join(' > ') }]
  })
}

function feedbackOcclusion ({ path, label }) {
  const el = document.querySelector(path)
  if (!el) return null
  const textRects = node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return [...range.getClientRects()]
  }
  const visibleText = node => node.textContent.trim() &&
    node.parentElement?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    !node.parentElement.closest('[aria-hidden="true"],[inert]')
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const lines = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (visibleText(node)) lines.push(...textRects(node))
  }
  const feedbackBox = el.getBoundingClientRect()
  const scope = el.closest('[aria-modal="true"],dialog[open]') || document.body
  const outside = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
  let overlap = 0
  for (let node = outside.nextNode(); node; node = outside.nextNode()) {
    if (el.contains(node) || !visibleText(node)) continue
    const box = node.parentElement.getBoundingClientRect()
    if (box.bottom <= feedbackBox.top || box.top >= feedbackBox.bottom ||
        box.right <= feedbackBox.left || box.left >= feedbackBox.right) continue
    for (const other of textRects(node)) for (const line of lines) {
      const width = Math.min(other.right, line.right) - Math.max(other.left, line.left)
      const height = Math.min(other.bottom, line.bottom) - Math.max(other.top, line.top)
      if (width >= 6) overlap = Math.max(overlap, height)
    }
  }
  let covered = 0
  for (const r of lines) {
    if (r.width < 5 || r.height < 8 || r.top < 0 || r.bottom > innerHeight) continue
    for (const fraction of [0.3, 0.7]) {
      const y = r.top + r.height * fraction
      const hits = [0.2, 0.5, 0.8].map(x => document.elementFromPoint(r.left + r.width * x, y))
      if (hits.filter(hit => hit && !el.contains(hit)).length >= 2) covered += r.height / 2
    }
  }
  covered = Math.max(covered, overlap)
  if (covered < 6) return null
  const b = el.getBoundingClientRect()
  const container = el.parentElement
  const parentStyle = container && getComputedStyle(container)
  return {
    rule: 'F3', metric: 'covered_feedback_px', value: Math.round(covered), threshold: 6,
    text: `입력 검증 메시지의 글자 영역 중 약 ${Math.round(covered)}px가 다른 요소에 가려집니다.`,
    diag: { code: 'covered_validation_feedback', text: `빈 입력 제출 후 검증 메시지 글자가 가려졌습니다. 부모 높이 ${parentStyle?.height}, overflow-y ${parentStyle?.overflowY}, 콘텐츠 높이 ${container?.scrollHeight}px.` },
    el: {
      path, label, fp: 'validation|'+label,
      form_layout: { parent_height: container?.getBoundingClientRect().height, content_height: container?.scrollHeight }, tag: el.tagName.toLowerCase(), cls: [...el.classList], pcls: [...(el.parentElement?.classList || [])],
      box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }
    }
  }
}

async function probeForm (page, inventory, { run, tag, shots }) {
  // One blank-input submission per viewport. Keep later cases isolated from the rest of the scan.
  const selected = inventory.submitters[0]
  const result = {
    candidates: inventory.submitters.length,
    action: null,
    fields: inventory.fields.map(field => field.fp),
    field_heights: Object.fromEntries(inventory.fields.map(field => [field.fp, Math.round(field.box.height)])),
    oversized_fields: inventory.measured.map(({ el }) => ({ field: el.fp, minimum_height: el.form_layout.minimum_height }))
  }
  if (!selected) return { result, issues: [] }
  const before = await page.evaluate(visibleFeedback)
  const start = page.url()
  const alertKeys = new Set(before.map(alert => alert.label))
  // Do not send any HTTP request as a result of the probe, including nonstandard GET submissions.
  const action = { label: selected.label, status: 'unverified', feedback: 0, feedback_labels: [], blocked_requests: 0 }
  const blocked = route => {
    action.blocked_requests++
    return route.abort()
  }
  const context = page.context()
  await context.route('**/*', blocked)
  result.action = action
  try {
    const target = page.locator(selected.path)
    await target.click({ timeout: 1800 })
    await settle(page, { stableMs: 175, timeoutMs: 900 })
    if (page.url() !== start) return { result, issues: [] }
    const alerts = (await page.evaluate(visibleFeedback)).filter(alert => !alertKeys.has(alert.label))
    action.feedback = alerts.length
    action.feedback_labels = alerts.map(alert => alert.label)
    action.status = alerts.length ? 'measured' : 'no_semantic_feedback'
    const issues = []
    for (const alert of alerts.slice(0, 3)) {
      const locator = page.locator(alert.path)
      let defect = await page.evaluate(feedbackOcclusion, alert)
      if (!defect) {
        await locator.scrollIntoViewIfNeeded({ timeout: 1200 }).catch(() => {})
        defect = await page.evaluate(feedbackOcclusion, alert)
      }
      if (!defect) continue
      if (shots) {
        const shot = path.join('shots', tag + '_form_' + issues.length + '.png')
        fs.mkdirSync(path.dirname(run.file(shot)), { recursive: true })
        defect.shot = await page.screenshot({ path: run.file(shot) }).then(() => shot, () => null)
        defect.clean = defect.shot
      }
      issues.push(defect)
    }
    return { result, issues }
  } catch (error) {
    action.error = String(error.message).split('\n')[0].slice(0, 160)
    return { result, issues: [] }
  } finally {
    await context.unroute('**/*', blocked).catch(() => {})
  }
}

module.exports = { formInventory, probeForm }
