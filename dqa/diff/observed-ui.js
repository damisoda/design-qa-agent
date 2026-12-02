function captureUI () {
  const rows = []
  const properties = ['font-size', 'font-weight', 'font-family', 'line-height', 'color']
  for (const el of document.body.querySelectorAll('*')) {
    if (el.parentElement?.closest('svg') || el.matches('script,style,template,noscript')) continue
    const label = (el.getAttribute('aria-label') || [...el.childNodes]
      .filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join(' '))
      .replace(/\s+/g, ' ').trim()
    if (!label || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const box = el.getBoundingClientRect()
    if (!box.width || !box.height) continue
    const style = getComputedStyle(el)
    rows.push({ label, tag: el.localName, style: Object.fromEntries(properties.map(key => [key, style.getPropertyValue(key)])) })
  }
  return rows
}

function compareUI (base, head) {
  const changes = []
  const sizes = new Map()
  for (const { recipe, res } of base) for (const row of res) {
    if (row.ok && row.observed_ui) sizes.set(JSON.stringify([recipe.id, row.w, row.h]), row.observed_ui)
  }
  const group = rows => {
    const labels = new Map()
    for (const { label, ...profile } of rows) {
      if (!labels.has(label)) labels.set(label, [])
      labels.get(label).push(JSON.stringify(profile))
    }
    return labels
  }
  for (const { recipe, res } of head) for (const row of res) {
    const before = sizes.get(JSON.stringify([recipe.id, row.w, row.h]))
    if (!row.ok || !row.observed_ui || !before) continue
    const old = group(before)
    const current = group(row.observed_ui)
    for (const label of new Set([...old.keys(), ...current.keys()])) {
      const a = (old.get(label) || []).sort()
      const b = (current.get(label) || []).sort()
      if (JSON.stringify(a) === JSON.stringify(b)) continue
      changes.push({ screen: recipe.id, size: `${row.w}x${row.h}`, label, before: a.map(JSON.parse), after: b.map(JSON.parse) })
    }
  }
  return changes
}

module.exports = { captureUI, compareUI }
