// A2(낮은 글자 대비) 구조 수정: 측정된 글자색이나 배경색을 실제로 정하는 소스 위치를 찾아
// 같은 색조에서 기준을 넘는 가장 가까운 색으로 바꾼다. 모델은 무엇을 바꿀지(text|background)만 고르고,
// 위치 추적과 색 계산은 이 도구가 한다. 테마와 토큰 파일은 고치지 않고, 토큰을 쓰는 자리에 지역 값을 넣는다.
const fs = require('node:fs')
const path = require('node:path')
const { ast, visit, rangeEdit } = require('../fix/source-edit')
const { safe } = require('./source-context')

const COLOR_MODES = ['text', 'background']
const EXTS = ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts', '/index.jsx', '/index.js']
const THEME_FILE = /(^|\/)(theme|tokens?|colors?|palette)(\/|\.|$)/i
const MARGIN = 0.15

// ---- 색 계산 ----
const NAMED = { white: [255, 255, 255], black: [0, 0, 0] }
function parseColor (s) {
  if (typeof s !== 'string') return null
  const t = s.trim().toLowerCase()
  if (NAMED[t]) return { rgb: NAMED[t], a: 1 }
  let m = t.match(/^#([0-9a-f]{3,8})$/)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return null
    const n = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
    return { rgb: n, a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 }
  }
  m = t.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/)
  if (m) {
    let a = m[4] === undefined ? 1 : parseFloat(m[4])
    if (String(m[4]).endsWith('%')) a /= 100
    return { rgb: [1, 2, 3].map(i => Math.round(Number(m[i]))), a }
  }
  return null
}
function lum (rgb) {
  const c = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
function ratio (a, b) { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
function hex (rgb) { return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase() }
function toHsl ([r, g, b]) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min; const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}
function fromHsl ([h, s, l]) {
  if (s === 0) return [l, l, l].map(v => Math.round(v * 255))
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s; const p = 2 * l - q
  const f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p }
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map(v => Math.round(v * 255))
}
// 바꿀 색(change)을 고정된 색(fixed)에 대해 target 대비가 될 때까지 명도만 옮긴다. 고정색이 밝으면 어둡게, 어두우면 밝게
function nearestCompliant (change, fixed, target) {
  if (ratio(change, fixed) >= target) return change
  const [h, s, l] = toHsl(change)
  const darker = lum(fixed) > 0.18
  for (let step = 1; step <= 100; step++) {
    const nl = darker ? l - step * 0.01 : l + step * 0.01
    if (nl < 0 || nl > 1) break
    const rgb = fromHsl([h, s, nl])
    if (ratio(rgb, fixed) >= target) return rgb
  }
  const extreme = darker ? [0, 0, 0] : [255, 255, 255]
  return ratio(extreme, fixed) >= target ? extreme : null
}
const same = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= 2)

// ---- 결함 읽기 ----
function contrastFacts (d) {
  const e = (d.evidence || []).find(x => /contrast_x100$/.test(x.metric || ''))
  if (!e) return null
  const rgbs = (e.text || '').match(/rgba?\([^)]*\)/g) || []
  const el = (d.elements || [])[0] || {}
  const placeholder = e.metric === 'placeholder_contrast_x100'
  const fg = parseColor(rgbs[0])?.rgb || parseColor(el.style?.color)?.rgb
  let bg = parseColor(rgbs[1])?.rgb
  if (!bg) {
    const own = parseColor(el.style?.backgroundColor)
    bg = own && own.a >= 0.99 ? own.rgb : [255, 255, 255]
  }
  if (!fg) return null
  return { fg, bg, placeholder, measured: (e.value || 0) / 100, target: (e.threshold || 450) / 100 + MARGIN, label: (d.labels || [])[0] || el.label || '' }
}

// 흰색, 검은색처럼 무채색 끝에 있는 글자가 색 있는 배경 위에 있으면 배경을 바꾸는 편이 디자인을 덜 해친다
function defaultMode (facts) {
  if (facts.placeholder) return 'text'
  const extreme = rgb => { const [, s, l] = toHsl(rgb); return s < 0.08 && (l > 0.92 || l < 0.08) }
  return extreme(facts.fg) && toHsl(facts.bg)[1] >= 0.2 ? 'background' : 'text'
}

// ---- 소스 읽기 ----
function parseAt (srcRoot, srcDir, file) {
  const abs = safe(srcRoot, srcDir, file)
  if (!abs) return null
  try {
    if (fs.statSync(abs).size > 350000) return null
    const text = fs.readFileSync(abs, 'utf8')
    return { file, text, tree: ast(text) }
  } catch { return null }
}
function resolveImport (srcRoot, from, spec) {
  if (!/^\.{1,2}\//.test(spec)) return null
  for (const e of EXTS) {
    const cand = path.resolve(srcRoot, path.dirname(from), spec + e)
    if (fs.existsSync(cand) && fs.statSync(cand).isFile() && /\.[jt]sx?$/.test(cand)) return path.relative(srcRoot, cand)
  }
  return null
}
function importsOf (srcRoot, parsed) {
  const out = new Map()
  for (const node of parsed.tree.program.body) {
    if (node.type !== 'ImportDeclaration') continue
    const target = resolveImport(srcRoot, parsed.file, node.source.value)
    if (!target) continue
    for (const sp of node.specifiers) out.set(sp.local.name, { file: target, name: sp.imported?.name || sp.imported?.value || 'default' })
  }
  return out
}
const unwrap = v => { while (['TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'ParenthesizedExpression'].includes(v?.type)) v = v.expression; return v }
const keyName = p => p.key?.name ?? p.key?.value

// 토큰 파일의 export const 객체를 평평하게 읽는다: { color: { brand: '#328E6E', ... } }
function exportedObjects (parsed) {
  const out = new Map()
  for (const node of parsed.tree.program.body) {
    const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : node.type === 'VariableDeclaration' ? node : null
    if (decl?.type !== 'VariableDeclaration') continue
    for (const v of decl.declarations) {
      const obj = unwrap(v.init)
      if (obj?.type !== 'ObjectExpression' || v.id.type !== 'Identifier') continue
      const values = {}
      for (const p of obj.properties) if (p.type === 'ObjectProperty' && unwrap(p.value)?.type === 'StringLiteral') values[keyName(p)] = unwrap(p.value).value
      out.set(v.id.name, values)
    }
  }
  return out
}

// 값 식을 색 후보(편집할 노드와 색)로 푼다. 조건식은 갈래마다, 지역 상수는 그 정의로, 토큰은 가져온 파일에서 읽는다
function colorLeaves (node, scope, depth = 0) {
  node = unwrap(node)
  if (!node || depth > 4) return []
  if (node.type === 'StringLiteral') { const c = parseColor(node.value); return c ? [{ node, rgb: c.rgb, alpha: c.a, how: 'literal' }] : [] }
  if (node.type === 'ConditionalExpression') return [...colorLeaves(node.consequent, scope, depth + 1), ...colorLeaves(node.alternate, scope, depth + 1)]
  if (node.type === 'LogicalExpression') return [...colorLeaves(node.left, scope, depth + 1), ...colorLeaves(node.right, scope, depth + 1)]
  if (node.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier') {
    const value = scope.token(node.object.name, node.property.name)
    const c = parseColor(value)
    return c ? [{ node, rgb: c.rgb, alpha: c.a, how: 'token', token: `${node.object.name}.${node.property.name}` }] : []
  }
  if (node.type === 'Identifier') {
    const init = scope.local(node.name)
    if (init) return colorLeaves(init, scope, depth + 1)
    // 컴포넌트 속성으로 넘어온 값: 같은 파일에서 그 이름으로 넘기는 JSX 속성과 구조 분해 기본값을 따라간다
    return scope.prop(node.name).flatMap(v => colorLeaves(v, scope, depth + 1))
  }
  return []
}

function fileScope (srcRoot, srcDir, parsed) {
  const imports = importsOf(srcRoot, parsed)
  const cache = new Map()
  const locals = new Map()
  const counts = new Map()
  const props = new Map()
  const addProp = (name, v) => { if (!props.has(name)) props.set(name, []); props.get(name).push(v) }
  visit(parsed.tree, n => {
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) {
      counts.set(n.id.name, (counts.get(n.id.name) || 0) + 1)
      locals.set(n.id.name, n.init)
    }
    if (n.type === 'JSXAttribute' && typeof n.name.name === 'string' && n.value?.type === 'JSXExpressionContainer') addProp(n.name.name, n.value.expression)
    if (n.type === 'AssignmentPattern' && n.left.type === 'Identifier') addProp(n.left.name, n.right)
    if (n.type === 'ObjectProperty' && n.value?.type === 'AssignmentPattern' && n.value.left.type === 'Identifier' && keyName(n) !== n.value.left.name) addProp(n.value.left.name, n.value.right)
  })
  const own = exportedObjects(parsed)
  return {
    imports,
    local: name => (counts.get(name) === 1 && !own.has(name) ? locals.get(name) : null),
    prop: name => (counts.has(name) ? [] : props.get(name) || []),
    token (obj, prop) {
      if (own.has(obj)) return own.get(obj)[prop]
      const imp = imports.get(obj)
      if (!imp) return null
      if (!cache.has(imp.file)) { const p = parseAt(srcRoot, srcDir, imp.file); cache.set(imp.file, p ? exportedObjects(p) : new Map()) }
      return cache.get(imp.file).get(imp.name)?.[prop]
    }
  }
}

// 파일 안에서 색을 정하는 자리: StyleSheet 정의 키, 인라인 객체, placeholderTextColor 속성
function colorSites (srcRoot, srcDir, parsed, prop) {
  const scope = fileScope(srcRoot, srcDir, parsed)
  const sites = []
  visit(parsed.tree, (n, parents) => {
    if (prop === 'placeholderTextColor') {
      if (n.type !== 'JSXAttribute' || n.name.name !== 'placeholderTextColor' || !n.value) return
      const v = n.value.type === 'JSXExpressionContainer' ? n.value.expression : n.value
      for (const leaf of colorLeaves(v, scope)) sites.push({ ...leaf, file: parsed.file, element: parents[0], elParents: parents })
      return
    }
    // 탭 내비게이터의 라벨 색은 tabBarActiveTintColor, tabBarInactiveTintColor가 정한다
    const keys = prop === 'color' ? ['color', 'tabBarActiveTintColor', 'tabBarInactiveTintColor'] : [prop]
    if (n.type !== 'ObjectProperty' || n.computed || !keys.includes(keyName(n))) return
    const obj = parents[0]
    // StyleSheet.create({ key: { prop } }) 안이면 그 키 이름을 단다
    const holder = parents[1]
    const call = parents.find(p => p.type === 'CallExpression')
    const inSheet = holder?.type === 'ObjectProperty' && call && call.callee?.type === 'MemberExpression' && call.callee.property?.name === 'create' && parents[2] === call.arguments[0]
    for (const leaf of colorLeaves(n.value, scope)) sites.push({ ...leaf, file: parsed.file, styleKey: inSheet ? keyName(holder) : null, objStart: obj?.start })
  })
  return { sites, scope }
}

// 라벨 글자가 소스에 나오는 자리(문자열, JSX 글자, 템플릿 조각)
function anchors (parsed, label) {
  const want = label.replace(/\s+/g, '')
  if (!want) return []
  const out = []
  visit(parsed.tree, (n, parents) => {
    let s = null
    if (n.type === 'StringLiteral' || n.type === 'JSXText') s = n.value
    else if (n.type === 'TemplateElement') s = n.value.cooked
    if (s == null) return
    const t = s.replace(/\s+/g, '')
    if (!t || !want.includes(t)) return
    if (parents[0]?.type === 'ImportDeclaration' || (parents[0]?.type === 'JSXAttribute' && /^(style|placeholderTextColor|testID|accessibilityRole)$/.test(parents[0].name.name))) return
    out.push({ node: n, parents, weight: t.length / want.length })
  })
  return out
}

// 라벨에서 위로 올라가며 style 속성이 가리키는 styles 키와 인라인 객체를 모은다.
// 라벨이 컴포넌트 속성으로 넘어가면(<Metric label="..."/>) 그 컴포넌트 정의 안의 스타일도 본다
function referencedStyles (parsed, anchor, mode, components) {
  const keys = new Set(); const objs = new Set(); const into = []
  const depth = mode === 'text' ? 2 : 6
  let seen = 0
  const collect = el => {
    const a = el.attributes.find(x => x.type === 'JSXAttribute' && x.name.name === 'style')
    if (!a) return
    visit(a.value, n => {
      if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.property.type === 'Identifier') keys.add(n.property.name)
      if (n.type === 'ObjectExpression') objs.add(n.start)
    })
  }
  for (const p of anchor.parents) {
    if (p.type === 'JSXAttribute' && seen === 0) {
      // 컴포넌트에 넘긴 라벨: 그 컴포넌트가 그리는 요소의 스타일
      const owner = anchor.parents[anchor.parents.indexOf(p) + 1]
      const name = owner?.name?.name
      if (name && /^[A-Z]/.test(name)) into.push(name)
    }
    if (p.type === 'JSXElement') {
      collect(p.openingElement)
      if (++seen >= depth) break
    }
  }
  for (const name of into) {
    const def = components.get(name)
    if (!def) continue
    visit(def, n => {
      if (n.type === 'JSXOpeningElement') collect(n)
    })
  }
  return { keys, objs, into }
}

function componentDefs (parsed) {
  const out = new Map()
  visit(parsed.tree, n => {
    if (n.type === 'FunctionDeclaration' && n.id && /^[A-Z]/.test(n.id.name)) out.set(n.id.name, n)
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && /^[A-Z]/.test(n.id.name) && /Function/.test(unwrap(n.init)?.type || '')) out.set(n.id.name, n.init)
  })
  return out
}

// 원인 후보에 라벨이 없으면 소스 폴더에서 라벨의 가장 긴 조각을 담은 화면 파일을 찾는다
// 라벨 전체 문자열을 담은 파일을 먼저, 없으면 가장 긴 조각을 담은 파일을 고른다. 탭바처럼 라벨이 여럿이면 모두 본다
function filesWithLabel (ctx, labels, limit = 6) {
  const base = path.resolve(ctx.srcRoot, ctx.srcDir || '.')
  const texts = []
  let scanned = 0
  const walk = dir => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (scanned > 3000) return
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const abs = path.join(dir, e.name)
      if (e.isDirectory()) walk(abs)
      else if (/\.[jt]sx$/.test(e.name)) {
        scanned++
        try { if (fs.statSync(abs).size <= 350000) texts.push([path.relative(ctx.srcRoot, abs), fs.readFileSync(abs, 'utf8')]) } catch {}
      }
    }
  }
  walk(base)
  const quoted = l => [`'${l}'`, `"${l}"`, `>${l}<`, `>${l}`, `${l}<`]
  const full = labels.filter(l => l && l.trim()).map(l => l.trim())
  const score = text => full.filter(l => quoted(l).some(q => text.includes(q))).length
  const exact = texts.map(([f, t]) => [f, score(t)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([f]) => f)
  if (exact.length) return exact.slice(0, limit)
  const chunk = full.flatMap(l => l.split(/\s+/)).filter(t => t.length >= 2).sort((a, b) => b.length - a.length)[0]
  return chunk ? texts.filter(([, t]) => t.includes(chunk)).map(([f]) => f).slice(0, limit) : []
}

function candidateFiles (d, ctx, requested, label) {
  const files = []
  const add = f => { if (f && /\.[jt]sx?$/.test(f) && !THEME_FILE.test(f) && !files.includes(f)) files.push(f) }
  add(requested)
  for (const c of d.causes?.candidates || []) add(c.file)
  for (const f of filesWithLabel(ctx, [label, ...(d.labels || [])])) add(f)
  return files.filter(f => safe(ctx.srcRoot, ctx.srcDir, f))
}

// 한 파일에서 바꿀 자리를 고른다. 라벨이 가리키는 스타일 → 라벨에 가까운 줄 순서. 못 고르면 이유를 돌려준다
function pickSite (d, ctx, file, facts, mode) {
  const parsed = parseAt(ctx.srcRoot, ctx.srcDir, file)
  if (!parsed) return { reason: `${file}을 읽지 못했습니다` }
  const prop = facts.placeholder ? 'placeholderTextColor' : mode === 'text' ? 'color' : 'backgroundColor'
  const measured = mode === 'text' ? facts.fg : facts.bg
  const { sites, scope } = colorSites(ctx.srcRoot, ctx.srcDir, parsed, prop)
  const matching = sites.filter(s => same(s.rgb, measured) && s.alpha >= 0.99)

  if (facts.placeholder) {
    const want = facts.label.replace(/\s+/g, '')
    const names = s => {
      const out = []
      for (const a of s.element?.attributes || []) if (a.type === 'JSXAttribute' && /^(placeholder|accessibilityLabel|aria-label)$/.test(a.name.name)) visit(a.value, n => { if (n.type === 'StringLiteral') out.push(n.value.replace(/\s+/g, '')) })
      return out
    }
    let hit = matching.filter(s => names(s).includes(want))
    if (!hit.length) hit = matching.filter(s => names(s).some(t => t && want.includes(t)))
    if (!hit.length && matching.length === 1 && anchors(parsed, facts.label).length) hit = matching
    hit = [...new Map(hit.map(s => [s.node.start, s])).values()]
    return hit.length === 1 ? { picks: [{ site: hit[0], parsed, bg: inputBackground(ctx, parsed, hit[0]) }] } : { reason: `${file}에서 placeholder "${facts.label}"의 placeholderTextColor ${hex(measured)}를 하나로 찾지 못했습니다` }
  }

  const found = anchors(parsed, facts.label)
  const components = componentDefs(parsed)
  const refs = found.map(a => ({ a, r: referencedStyles(parsed, a, mode, components) }))
  const referenced = matching.filter(s => refs.some(({ r }) => (s.styleKey && r.keys.has(s.styleKey)) || (s.objStart != null && r.objs.has(s.objStart))))

  // 다른 파일 컴포넌트로 라벨이 넘어가면 그 파일에서 다시 찾는다(<Metric label="산책한 시간"/>)
  if (!referenced.length) {
    for (const { r } of refs) {
      for (const name of r.into) {
        const imp = scope.imports.get(name)
        if (!imp || imp.file === file || THEME_FILE.test(imp.file)) continue
        const sub = parseAt(ctx.srcRoot, ctx.srcDir, imp.file)
        if (!sub) continue
        const inner = colorSites(ctx.srcRoot, ctx.srcDir, sub, prop).sites.filter(s => same(s.rgb, measured) && s.alpha >= 0.99)
        if (inner.length === 1) return { picks: [{ site: inner[0], parsed: sub, via: name }] }
      }
    }
  }

  // 라벨이 가리키는 스타일이 없으면(라벨이 배열 데이터 안에 있는 탭바 등) 같은 색을 정하는 자리를 라벨에 가까운 순서로 모두 후보로 둔다. 검증이 고른다
  const pool = referenced.length ? referenced : (found.length ? matching.slice(0, 4) : [])
  const uniq = [...new Map(pool.map(s => [s.node.start, s])).values()]
  if (!uniq.length) {
    if (!found.length) {
      if (parsed.text.includes(facts.label)) return { reason: `${file}에서 "${facts.label}"은 접근성 라벨이나 긴 문장 안에만 있습니다. 그림(SVG) 안 글자라면 코드 색으로 고칠 수 없어 결정이 필요합니다` }
      return { reason: `${file}에 "${facts.label}" 글자가 없습니다` }
    }
    return { reason: `${file}에서 "${facts.label}"의 ${prop} ${hex(measured)}를 정하는 자리를 찾지 못했습니다` }
  }
  const anchorLine = found.sort((x, y) => y.weight - x.weight)[0].node.loc.start.line
  uniq.sort((x, y) => Math.abs(x.node.loc.start.line - anchorLine) - Math.abs(y.node.loc.start.line - anchorLine))
  return { picks: uniq.map(site => ({ site, parsed })) }
}

// placeholder 측정에는 배경색이 없다. 입력칸 자신과 감싼 요소의 style에서 처음 나오는 불투명 backgroundColor를 쓴다
function inputBackground (ctx, parsed, site) {
  const { sites } = colorSites(ctx.srcRoot, ctx.srcDir, parsed, 'backgroundColor')
  const opening = [site.element, ...(site.elParents || []).filter(p => p.type === 'JSXElement').map(p => p.openingElement)].filter(Boolean)
  const seen = new Set()
  for (const el of opening.slice(0, 5)) {
    if (seen.has(el)) continue
    seen.add(el)
    const a = el.attributes?.find(x => x.type === 'JSXAttribute' && x.name.name === 'style')
    if (!a) continue
    const keys = new Set(); const objs = new Set()
    visit(a.value, n => {
      if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.property.type === 'Identifier') keys.add(n.property.name)
      if (n.type === 'ObjectExpression') objs.add(n.start)
    })
    const own = sites.find(s => s.alpha >= 0.99 && ((s.styleKey && keys.has(s.styleKey)) || (s.objStart != null && objs.has(s.objStart))))
    if (own) return own.rgb
  }
  return null
}

function quoteOf (parsed, node) {
  const ch = parsed.text[node.start]
  return ch === '"' || ch === '\'' ? ch : '\''
}

// 모델 행동 rn_color의 실행부. 후보 파일과 자리마다 수정안을 만들어 차례로 돌려준다
function colorProposals (d, ctx, { mode, file } = {}) {
  if (d.rule !== 'A2') return { reason: 'rn_color는 A2(낮은 글자 대비)에만 씁니다' }
  const facts = contrastFacts(d)
  if (!facts) return { reason: '측정 근거에서 글자색과 배경색을 읽지 못했습니다' }
  const chosen = facts.placeholder ? 'text' : (COLOR_MODES.includes(mode) ? mode : defaultMode(facts))
  const reasons = []
  const proposals = []
  for (const f of candidateFiles(d, ctx, file, facts.label)) {
    const got = pickSite(d, ctx, f, facts, chosen)
    if (!got.picks) { reasons.push(got.reason); continue }
    for (const { site, parsed, bg } of got.picks) {
      const back = bg || facts.bg
      const change = chosen === 'text' ? facts.fg : back
      const fixed = chosen === 'text' ? back : facts.fg
      const next = nearestCompliant(change, fixed, facts.target)
      if (!next) { reasons.push(`${chosen === 'text' ? '글자색' : '배경색'}만 바꿔서는 ${facts.target.toFixed(2)}:1에 닿지 않습니다. 다른 value를 고르세요`); continue }
      const q = quoteOf(parsed, site.node)
      const replace = site.how === 'literal' ? `${q}${hex(next)}${q}` : `'${hex(next)}'`
      const after = ratio(chosen === 'text' ? next : facts.fg, chosen === 'text' ? back : next)
      const why = `A2 ${chosen === 'text' ? '글자색' : '배경색'} ${hex(change)} → ${hex(next)} (대비 ${facts.measured.toFixed(2)}:1 → ${after.toFixed(2)}:1${bg && !same(bg, facts.bg) ? `, 입력칸 배경 ${hex(bg)} 기준` : ''}, 같은 색조에서 명도만 조정${site.how === 'token' ? `, 토큰 ${site.token}은 그대로 두고 이 자리만 지역 값으로 바꿈` : ''})`
      const edit = rangeEdit(site.file, parsed.text, site.node.start, site.node.end, replace, why)
      if (proposals.some(p => p.file === site.file && p.edits[0].range.start === edit.range.start)) continue
      proposals.push({ source: 'rule', file: site.file, line: edit.line, edits: [edit], why, mode: chosen, from: hex(change), to: hex(next), ratio: Number(after.toFixed(2)), token: site.token || null })
    }
  }
  return proposals.length ? { proposals } : { reason: reasons.join('; ') || '바꿀 수 있는 소스 파일 후보가 없습니다' }
}

// 한 결함에 글자색, 배경색 쌍이 여럿이면(탭바의 선택된 탭과 선택되지 않은 탭) 측정 근거 한 줄마다 따로 본다.
// 근거 i에는 그 글자색을 가진 요소를 붙인다. 같은 색 요소가 여럿이면 i번째 요소를 먼저 쓴다
function contrastParts (d) {
  const rows = (d.evidence || []).filter(e => /contrast_x100$/.test(e.metric || ''))
  if (rows.length <= 1) return [d]
  const els = d.elements || []
  const used = new Set()
  return rows.map((e, i) => {
    const fg = parseColor((e.text || '').match(/rgba?\([^)]*\)/)?.[0])?.rgb
    const sameColor = els.map((el, j) => [el, j]).filter(([el]) => fg && same(parseColor(el.style?.color)?.rgb, fg))
    const pick = sameColor.find(([, j]) => j === i && !used.has(j)) || sameColor.find(([, j]) => !used.has(j)) || (els[i] ? [els[i], i] : null)
    if (pick) used.add(pick[1])
    const labels = sameColor.length ? [pick?.[0].label, ...sameColor.map(([el]) => el.label)].filter((l, k, a) => l && a.indexOf(l) === k) : (pick ? [pick[0].label] : d.labels)
    return { ...d, evidence: [e], elements: pick ? [pick[0], ...sameColor.map(([el]) => el).filter(el => el !== pick[0])] : els, labels }
  })
}

// skip: 이미 시험한 수정 키(파일, 위치, 바꿀 글자). 시험하지 않은 첫 수정안을 돌려준다
const proposalKey = p => JSON.stringify(p.edits.map(e => [e.file, e.range.start, e.replace]))
// 근거 쌍마다 수정안 목록을 만들고, j번째 조합 = 쌍마다 j번째(없으면 마지막) 수정안을 한 번에 적용하는 묶음
function colorBundles (d, ctx, opts = {}) {
  const parts = contrastParts(d)
  if (parts.length === 1) return colorProposals(d, ctx, opts)
  const lists = []
  const reasons = []
  for (const part of parts) {
    const made = colorProposals(part, ctx, { ...opts, mode: COLOR_MODES.includes(opts.mode) && part === parts[0] ? opts.mode : undefined })
    if (made.proposals) lists.push(made.proposals)
    else reasons.push(`${part.labels[0]}: ${made.reason}`)
  }
  if (!lists.length) return { reason: reasons.join('; ') }
  const bundles = []
  const n = Math.max(...lists.map(l => l.length))
  for (let j = 0; j < n; j++) {
    // 같은 파일의 자리끼리 묶는다(같은 컴포넌트가 두 색을 함께 정한다). 같은 파일이 없으면 j번째를 쓴다
    const head = lists[0][Math.min(j, lists[0].length - 1)]
    const ps = [head, ...lists.slice(1).map(l => l.find(p => p.file === head.file) || l[Math.min(j, l.length - 1)])]
    const edits = []
    for (const p of ps) for (const e of p.edits) if (!edits.some(x => x.file === e.file && x.range.start === e.range.start)) edits.push(e)
    const key = JSON.stringify(edits.map(e => [e.file, e.range.start, e.replace]))
    if (bundles.some(b => proposalKey(b) === key)) continue
    bundles.push({ ...ps[0], edits, why: ps.map(p => p.why).join(' / '), parts: ps.length, missing: reasons })
  }
  return { proposals: bundles }
}
// 레시피 source_hints의 파일(디렉터리는 뺌)과 그 파일이 상대 경로로 import하는 파일. 화면이 실제로 그리는 소스다
function hintFiles (ctx, hints = []) {
  const out = new Set()
  const exts = ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts', '/index.js']
  const resolve = rel => { for (const e of exts) { const f = rel + e; try { if (fs.statSync(path.join(ctx.srcRoot, f)).isFile()) return f } catch {} } return null }
  for (const h of hints) {
    if (!/\.[jt]sx?$/.test(h)) continue
    // 레시피는 저장소 뿌리 기준(frontend/src/...)일 수 있으니 앞 폴더를 하나씩 떼며 찾는다
    const parts = h.split('/')
    let file = null
    for (let i = 0; i < parts.length && !file; i++) file = resolve(parts.slice(i).join('/').replace(/\.[jt]sx?$/, ''))
    if (!file) continue
    out.add(file)
    let text = ''; try { text = fs.readFileSync(path.join(ctx.srcRoot, file), 'utf8') } catch {}
    for (const m of text.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const f = resolve(path.join(path.dirname(file), m[1]))
      if (f) out.add(f)
    }
  }
  return out
}

// 한 작업이 여러 화면의 결함을 묶고 화면마다 그리는 파일이 다르면(돌아오길 홈은 GuardianTabs, 신고 화면은 FigmaFlowTabBar)
// 한 파일만 고쳐서는 대상 화면 검증을 통과할 수 없다. 화면마다 그 화면 소스에 닿는 첫 수정안을 골라 합친 묶음을 맨 앞에 둔다
function screenBundles (proposals, ctx) {
  const screens = Object.entries(ctx.screenHints || {})
  if (screens.length < 2) return proposals
  const related = screens.map(([, hints]) => hintFiles(ctx, hints))
  const fits = (p, files) => p.edits.every(e => files.has(e.file))
  const picked = []
  for (const files of related) {
    const p = proposals.find(x => fits(x, files))
    if (p && !picked.includes(p)) picked.push(p)
  }
  const touches = p => related.some(files => fits(p, files))
  const ordered = [...proposals.filter(touches), ...proposals.filter(p => !touches(p))]
  if (picked.length < 2) return ordered
  const edits = []
  for (const p of picked) for (const e of p.edits) if (!edits.some(x => x.file === e.file && x.range.start === e.range.start)) edits.push(e)
  return [{ ...picked[0], edits, why: picked.map(p => p.why).join(' / '), screens: picked.length }, ...ordered]
}

function colorEdit (d, ctx, opts = {}) {
  const made = colorBundles(d, ctx, opts)
  if (made.proposals) made.proposals = screenBundles(made.proposals, ctx)
  if (!made.proposals) return made
  const left = made.proposals.filter(p => !opts.skip?.has(proposalKey(p)))
  return left.length ? { proposal: left[0], remaining: left.length - 1 } : { reason: `이 value로 만들 수 있는 수정안 ${made.proposals.length}개를 모두 시험했습니다. 다른 value를 고르세요` }
}

// 모델 단서: 측정값과 고를 수 있는 value
function colorRepairText (d) {
  const facts = contrastFacts(d)
  if (!facts) return ''
  const dflt = defaultMode(facts)
  return [
    `Low text contrast (A2). Measured ${facts.measured.toFixed(2)}:1, needs ${(facts.target - MARGIN).toFixed(1)}:1. Text ${hex(facts.fg)} on background ${hex(facts.bg)}${facts.placeholder ? ' (placeholder text)' : ''}.`,
    'Prefer the structural action {"action":"rn_color","file":"<file that renders the text>","value":"text|background","why":"..."}. The tool finds the style that sets the measured color (StyleSheet key, inline style, conditional branch, local constant or theme token use), computes the nearest color with the same hue that passes, and writes it. Theme and token files are never edited: a token use is replaced by a local value at that place.',
    `value "text" changes the text color; "background" changes the color behind the text. Suggested: "${dflt}"${dflt === 'background' ? ' (white or black text on a colored button: darken or lighten the button instead)' : ''}.`,
    ''
  ].join('\n')
}

// hybrid 모드용 규칙 수정안: 기본 value로 한 번 만든다
function colorStructuralEdits (d, ctx) {
  const made = colorBundles(d, ctx, {})
  return screenBundles(made.proposals || [], ctx).slice(0, 3)
}

module.exports = { colorEdit, screenBundles, hintFiles, colorProposals, colorBundles, contrastParts, proposalKey, colorRepairText, colorStructuralEdits, contrastFacts, nearestCompliant, ratio, parseColor, hex, COLOR_MODES }
