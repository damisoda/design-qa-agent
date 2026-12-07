// React Navigation 앱은 화면마다 웹 주소가 없다. 화면 목록을 코드에서 읽고(실행하지 않음),
// 검사용 작업 사본에만 주소 연결(linking)을 넣어 /dqa-screen/<이름>으로 각 화면을 바로 연다.
// 원래 폴더와 저장소는 바꾸지 않는다. 중첩 내비게이터 안의 화면은 아직 직접 열지 못한다.
const fs = require('fs')
const path = require('path')
const { parse } = require('@babel/parser')

const PREFIX = '/dqa-screen/'
const SHIM = 'dqa-screen-linking.js'
const screenPath = (name) => PREFIX + encodeURIComponent(name)

function usesReactNavigation (dir) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    const deps = { ...p.dependencies, ...p.devDependencies }
    return !deps['expo-router'] && Object.keys(deps).some((k) => k.startsWith('@react-navigation/'))
  } catch { return false }
}

// 글자, 숫자, 참거짓, null, 그리고 그것들로 만든 객체와 배열만 값으로 읽는다
function literal (n) {
  if (!n) return undefined
  if (n.type === 'StringLiteral' || n.type === 'NumericLiteral' || n.type === 'BooleanLiteral') return n.value
  if (n.type === 'NullLiteral') return null
  if (n.type === 'TemplateLiteral' && !n.expressions.length) return n.quasis.map((q) => q.value.cooked).join('')
  if (n.type === 'ArrayExpression') { const a = n.elements.map(literal); return a.includes(undefined) ? undefined : a }
  if (n.type === 'ObjectExpression') {
    const o = {}
    for (const p of n.properties) {
      if (p.type !== 'ObjectProperty' || p.computed) return undefined
      const v = literal(p.value); if (v === undefined) return undefined
      o[p.key.name ?? p.key.value] = v
    }
    return o
  }
  return undefined
}

function resolveImport (dir, fromFile, spec) {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(dir, path.dirname(fromFile), spec)
  for (const f of [base, ...['.js', '.jsx', '.ts', '.tsx'].map((e) => base + e), ...['index.js', 'index.jsx', 'index.ts', 'index.tsx'].map((e) => path.join(base, e))]) {
    try { if (fs.statSync(f).isFile()) return path.relative(dir, f).split(path.sep).join('/') } catch {}
  }
  return null
}

// files: discover가 이미 읽은 [{file, text}]. 화면 이름, 컴포넌트 파일, 글자 속성(title 등), 예시 매개변수를 모은다
function discoverNavigation (dir, files) {
  const screens = new Map()
  const warnings = []
  let container = null
  for (const { file, text } of files) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue
    if (/<NavigationContainer\b/.test(text) && !container) container = { file, linked: /<NavigationContainer\b[^>]*\blinking\s*=/.test(text) && !text.includes('__dqaLinking') }
    if (!/\bcomponent\b/.test(text) || !/\bname\b/.test(text)) continue
    let ast
    try { ast = parse(text, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'], errorRecovery: true }) } catch { continue }
    const imports = new Map()
    for (const s of ast.program.body) {
      if (s.type !== 'ImportDeclaration') continue
      for (const sp of s.specifiers) imports.set(sp.local.name, s.source.value)
    }
    const add = (name, comp, extra, params) => {
      if (typeof name !== 'string' || !name || screens.has(name)) return
      const source = comp && imports.has(comp) ? resolveImport(dir, file, imports.get(comp)) : null
      if (!source) return
      const labels = Object.values(extra).filter((v) => typeof v === 'string')
      screens.set(name, { name, source, via: file, title: extra.title || name, labels, params: params && typeof params === 'object' ? params : {} })
    }
    const walk = (n) => {
      if (!n || typeof n !== 'object') return
      if (n.type === 'ObjectExpression') {
        const props = Object.fromEntries(n.properties.filter((p) => p.type === 'ObjectProperty' && !p.computed).map((p) => [p.key.name ?? p.key.value, p.value]))
        if (props.name?.type === 'StringLiteral' && props.component?.type === 'Identifier') {
          const extra = {}
          for (const [k, v] of Object.entries(props)) if (!['name', 'component'].includes(k) && v.type === 'StringLiteral') extra[k] = v.value
          add(props.name.value, props.component.name, extra, literal(props.initialParams) ?? literal(props.devParams) ?? literal(props.params))
        }
      }
      if (n.type === 'JSXOpeningElement' && n.name?.type === 'JSXMemberExpression' && n.name.property.name === 'Screen') {
        const attrs = Object.fromEntries((n.attributes || []).filter((a) => a.type === 'JSXAttribute').map((a) => [a.name.name, a.value]))
        const name = attrs.name?.type === 'StringLiteral' ? attrs.name.value : null
        const comp = attrs.component?.expression?.type === 'Identifier' ? attrs.component.expression.name : null
        const opts = literal(attrs.options?.expression) || {}
        add(name, comp, { title: typeof opts.title === 'string' ? opts.title : undefined }, literal(attrs.initialParams?.expression))
      }
      for (const [k, v] of Object.entries(n)) if (!['loc', 'start', 'end', 'leadingComments', 'trailingComments'].includes(k)) {
        if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v)
      }
    }
    walk(ast)
  }
  if (!container) { if (screens.size) warnings.push('NavigationContainer를 찾지 못해 React Navigation 화면을 직접 열 수 없습니다.'); return { screens: [], warnings, container: null } }
  if (container.linked) return { screens: [], warnings: ['앱에 이미 주소 연결(linking)이 있어 그 주소를 직접 넣어야 합니다.'], container }
  return {
    container,
    warnings,
    screens: [...screens.values()].map((s) => ({ ...s, path: screenPath(s.name) }))
  }
}

// 작업 사본에 주소 연결을 넣는다. 같은 사본에 두 번 불러도 한 번만 넣는다
function applyShim (snap) {
  if (!usesReactNavigation(snap)) return null
  const { discover } = require('./discover')
  const found = discover(snap)
  const nav = found.navigation
  if (!nav?.container || nav.container.linked || !nav.screens.length) return null
  const target = path.join(snap, nav.container.file)
  let text = fs.readFileSync(target, 'utf8')
  if (text.includes('__dqaLinking')) return { file: nav.container.file, screens: nav.screens.length }
  const params = Object.fromEntries(nav.screens.map((s) => [s.name, s.params || {}]))
  fs.writeFileSync(path.join(snap, SHIM), `// DQA 검사 사본 전용. 원래 코드에는 없다.
const PARAMS = ${JSON.stringify(params)};
export const dqaLinking = {
  prefixes: [],
  getStateFromPath(p) {
    const m = /^\\/?dqa-screen\\/([^/?#]+)/.exec(p || '');
    if (!m) return undefined;
    const name = decodeURIComponent(m[1]);
    return Object.prototype.hasOwnProperty.call(PARAMS, name) ? { routes: [{ name, params: PARAMS[name] }] } : undefined;
  },
  getPathFromState() { return typeof location === 'undefined' ? '/' : location.pathname; },
};
`)
  let rel = path.relative(path.dirname(target), path.join(snap, SHIM)).split(path.sep).join('/').replace(/\.js$/, '')
  if (!rel.startsWith('.')) rel = './' + rel
  text = text.replace(/<NavigationContainer\b/, '<NavigationContainer linking={__dqaLinking}')
  // 'use strict' 같은 머리말 다음, 첫 import 앞에 넣는다
  const at = text.search(/^import\s/m)
  const line = `import { dqaLinking as __dqaLinking } from '${rel}';\n`
  text = at >= 0 ? text.slice(0, at) + line + text.slice(at) : line + text
  fs.writeFileSync(target, text)
  return { file: nav.container.file, screens: nav.screens.length }
}

// 검사용 빌드에서만 켜는 예시 모드 값. 코드가 읽는 공개 환경값 중 DEMO가 들어간 이름을 찾는다
function demoEnv (files) {
  const names = new Set()
  for (const { text } of files) for (const m of text.matchAll(/process\.env\.((?:EXPO_PUBLIC|VITE|NEXT_PUBLIC|REACT_APP)_[A-Z0-9_]*DEMO[A-Z0-9_]*)/g)) names.add(m[1])
  return Object.fromEntries([...names].map((n) => [n, '1']))
}

module.exports = { usesReactNavigation, discoverNavigation, applyShim, demoEnv, screenPath, PREFIX, SHIM }
