// Reuse only a full successful validation of the exact same static source in this fix run.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

function sourceDigest (root) {
  const hash = crypto.createHash('sha256')
  let symlink = false
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '.git' || /^dist-dqa-(baseline|fix\d+)$/.test(entry.name)) continue
      if (entry.name === 'node_modules') { symlink = true; continue }
      const file = path.join(dir, entry.name)
      hash.update(path.relative(root, file) + '\0')
      if (entry.isSymbolicLink()) { symlink = true; hash.update('link:' + fs.readlinkSync(file)) }
      else if (entry.isDirectory()) walk(file)
      else hash.update(fs.readFileSync(file))
    }
  }
  walk(root)
  return symlink ? null : hash.digest('hex')
}

function reusable (entry, key) {
  return !!(entry && entry.key === key && entry.verdict.ok === true && entry.verdict.build_ok === true &&
    !entry.after.failed && entry.after.measurements?.length && entry.after.measurements.every(m => m.ok) &&
    !(entry.verdict.coverage_errors || []).length && !(entry.verdict.regress || []).length &&
    !(entry.after.journeys || []).some(j => !j.ok))
}

// 수정안을 전체 화면으로 재기 전에 대상 결함이 있는 화면만 먼저 잰다. 결함이 남으면 전체 검증을 건너뛴다.
// 한 화면 측정만으로 판정할 수 있는 규칙만 쓴다: 넘침(R1), 글자 대비(A2), 가려짐(R4).
// 여러 크기 비교, 시안 비교, 상호작용(폼 탐색, 키보드, 사용자 흐름)이 필요한 규칙은 전체 검증을 그대로 한다
const QUICK_RULES = new Set(['R1', 'A2', 'R4'])
function quickTarget (targets, targetIds, recipes, sizes, limit = 3) {
  const ds = targets.filter(d => targetIds.includes(d.id))
  if (!ds.length || ds.some(d => !QUICK_RULES.has(d.rule) || d.kind)) return null
  const options = ds.flatMap(d => (d.widths || []).map(w => ({ d, w })))
    .filter(({ w }) => sizes.some(s => s[0] === w.w && s[1] === w.h))
    .sort((a, b) => (b.w.px || 0) - (a.w.px || 0))
  const pick = options[0]
  if (!pick) return null
  const size = [pick.w.w, pick.w.h]
  const atSize = d => (d.widths || []).some(w => w.w === size[0] && w.h === size[1])
  const screens = [...new Set([pick.d.screen, ...ds.filter(atSize).map(d => d.screen)])].slice(0, limit)
  const picked = screens.map(id => recipes.find(r => r.id === id)).filter(Boolean)
  if (!picked.length) return null
  return { recipe: picked[0], recipes: picked, size, ids: ds.filter(d => screens.includes(d.screen) && atSize(d)).map(d => d.id) }
}

module.exports = { sourceDigest, reusable, quickTarget }
