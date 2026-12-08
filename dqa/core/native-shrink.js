// R2(잘림) 중 React Native의 adjustsFontSizeToFit 글자는 기기에서 글자 크기를 줄여 한 줄에 맞추므로 잘리지 않는다.
// 웹으로 그린 화면(react-native-web)은 이 속성을 지원하지 않아 말줄임으로 잘려 보일 뿐이라, 같은 글자 크기의
// adjustsFontSizeToFit 글자가 소스에 있으면 결함에서 빼고 보고서에 따로 적는다(키보드 처리 K2와 같은 방식).
const fs = require('node:fs')
const path = require('node:path')

const SKIP = new Set(['node_modules', '.git', 'dist', 'dist-work', 'build', '.expo', 'web-build', 'coverage'])
const EXT = /\.(jsx?|tsx?)$/

function sourceFiles (root, limit = 3000) {
  const out = []
  const walk = (dir) => {
    if (out.length >= limit) return
    let ents = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      if (out.length >= limit) return
      if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name)) } else if (EXT.test(e.name)) out.push(path.join(dir, e.name))
    }
  }
  walk(root)
  return out
}

// 한 파일에서 adjustsFontSizeToFit 글자들의 글자 크기를 찾는다: 같은 줄의 인라인 fontSize, 아니면 style={styles.X}의 X 정의
function shrinkTexts (text) {
  const lines = text.split('\n')
  const found = []
  lines.forEach((ln, i) => {
    if (!/adjustsFontSizeToFit(?!\s*=\s*\{\s*false\s*\})/.test(ln)) return
    const inline = ln.match(/fontSize\s*:\s*(\d+(?:\.\d+)?)/)
    if (inline) { found.push({ line: i + 1, fontSize: Number(inline[1]) }); return }
    const ref = ln.match(/style=\{\s*\[?\s*styles\.(\w+)/)
    if (!ref) return
    const defAt = lines.findIndex((l) => new RegExp(`^\\s*${ref[1]}\\s*:\\s*\\{`).test(l))
    if (defAt < 0) return
    const body = lines.slice(defAt, defAt + 8).join(' ')
    const fz = body.slice(0, body.indexOf('}') + 1 || undefined).match(/fontSize\s*:\s*(\d+(?:\.\d+)?)/)
    if (fz) found.push({ line: i + 1, fontSize: Number(fz[1]), style: ref[1] })
  })
  return found
}

function findShrinkSources (srcRoot) {
  if (!srcRoot || !fs.existsSync(srcRoot)) return []
  const out = []
  for (const f of sourceFiles(srcRoot)) {
    let text = ''
    try { if (fs.statSync(f).size > 400000) continue; text = fs.readFileSync(f, 'utf8') } catch { continue }
    if (!text.includes('adjustsFontSizeToFit')) continue
    for (const s of shrinkTexts(text)) out.push({ file: path.relative(srcRoot, f), ...s })
  }
  return out
}

// 잘린 글자가 한 줄 말줄임(nowrap)이고, 같은 글자 크기의 adjustsFontSizeToFit 글자가 소스에 있으면 뺀다
function filterNativeShrink (defects, srcRoot) {
  const r2 = defects.filter((d) => d.rule === 'R2' && !d.accepted)
  if (!r2.length) return { kept: defects, shrunk: [] }
  const sources = findShrinkSources(srcRoot)
  if (!sources.length) return { kept: defects, shrunk: [] }
  const shrunk = []
  const kept = defects.filter((d) => {
    if (d.rule !== 'R2' || d.accepted) return true
    const st = d.elements && d.elements[0] && d.elements[0].style
    if (!st || st.whiteSpace !== 'nowrap') return true
    const fz = parseFloat(st.fontSize)
    const hit = Number.isFinite(fz) && sources.find((s) => Math.abs(s.fontSize - fz) < 0.5)
    if (!hit) return true
    shrunk.push({ id: d.id, screen: d.screen_title || d.screen, labels: d.labels || [], source: hit })
    return false
  })
  return { kept, shrunk }
}

module.exports = { filterNativeShrink, findShrinkSources, shrinkTexts }
