// Reuse the same screen discovery and Figma library as the local web setup.
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const selection = require('../server/local-selection')
const library = require('../design/library')
const { dynamic, hash, routePath } = require('../targets/discover')
const { loadConfig, readJSON, assertAllowedPath } = require('../core/util')

function designChoices () {
  return library.list().filter(row => row.png && row.frame_id && row.source !== 'figma-batch').map(row => ({
    id: row.name,
    frame: row.frame,
    file: row.file,
    imported_at: row.saved_at,
    frame_id: row.frame_id,
    size: row.base
  }))
}

function options (local, cfg) {
  const designs = designChoices()
  if (local === undefined) return { designs }
  const info = selection.inspect(local, cfg)
  return {
    project: info.name,
    build_error: info.build_error || undefined,
    screens: info.screens.slice(0, 50).map(row => ({
      path: row.path,
      title: row.title,
      needs_concrete_path: !!row.dynamic,
      choices: info.bindings.filter(binding => binding.path === row.path && binding.design).map(binding => binding.design)
    })),
    designs
  }
}

function profileFor (input, cfg) {
  const { local, model } = input
  const designRequired = input.design_required !== false
  const info = selection.inspect(local, cfg)
  if (info.build_error) throw Error(info.build_error)
  const screens = input.screens ?? (designRequired ? [] : info.screens.filter(row => !row.dynamic).map(row => ({ path: row.path, discovered: row.id })))
  if (!Array.isArray(screens) || !screens.length || screens.length > 20) {
    throw Error('한 실행에 연결할 실제 화면 경로를 1~20개 지정해 주세요.')
  }
  const available = new Map(designChoices().map(row => [row.id, row]))
  const paths = new Set()
  const pairs = screens.map(row => {
    const route = routePath(row?.path)
    if (!route || dynamic(route)) throw Error('브라우저에서 실제로 열 수 있는 경로를 지정해 주세요. 예: /products/123')
    const key = row.discovered || route
    if (paths.has(key)) throw Error('화면 경로를 한 번씩 연결해 주세요.')
    paths.add(key)
    const design = available.get(row?.design)
    if (!design && (row?.design || designRequired)) throw Error('가져온 Figma 시안 목록에서 프레임을 선택해 주세요.')
    const screen = info.screens.find(candidate => candidate.path === route && (!row.discovered || candidate.id === row.discovered))
    return { id: screen?.id || 'manual-' + hash(route), path: route, design: design?.id, manual: !screen || !!screen.manual }
  })
  const verificationScripts = require('../fix/project-checks').projectScripts(input.verification_scripts, info.local)
  const connected = selection.connect({ local, screens: pairs }, cfg, { designRequired })
  return {
    local: connected.local,
    ...(designRequired ? {} : { design_required: false }),
    recipes: connected.recipes,
    designs: Object.fromEntries(Object.entries(connected.design).map(([id, design]) => [id, 'library:' + design])),
    frame_ids: Object.fromEntries(Object.entries(connected.design).map(([id, design]) => [id, available.get(design).frame_id])),
    verification_scripts: verificationScripts,
    ollama: { url: 'http://127.0.0.1:11434', model, num_ctx: 16384 }
  }
}

async function figmaRequest (endpoint, body) {
  let response
  try {
    response = await fetch('http://127.0.0.1:8792/api/figma/' + endpoint, {
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DQA': '1' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(5000), redirect: 'error'
    })
  } catch {
    throw Error('로컬 DQA 서버를 실행한 후 Figma 페이지에서 DQA 플러그인을 열어 주세요.')
  }
  const result = await response.json()
  if (!response.ok || result.ok === false) throw Error(result.error || result.message || 'Figma 내보내기 요청이 실패했습니다.')
  return result
}

async function refreshProfile (input, cfg) {
  const { profileConfig } = require('./local-repair')
  const original = readJSON(input.profile)
  const resolved = profileConfig(input.profile, cfg)
  if (Object.keys(resolved.design).length !== resolved.recipes.length) throw Error('최신 Figma 검사에 모든 화면의 시안을 연결해 주세요.')
  const entries = Object.entries(resolved.design).map(([recipe, file]) => {
    const dir = path.dirname(file)
    const saved = readJSON(file)
    if (path.dirname(dir) !== path.resolve(library.DIR) || !saved.figma?.client_id) {
      throw Error('전체 검사 전에 Figma 플러그인으로 화면을 가져와 프로젝트에 연결해 주세요.')
    }
    return { recipe, design: path.basename(dir), frame: saved.frame.id }
  })
  const { session, scope } = await figmaRequest('refresh-batch', {
    designs: entries.map(row => row.design), use_current_page: input.use_current_page === true
  })
  if (!session?.id || !scope) throw Error('일괄 내보내기를 지원하는 DQA 서버를 실행해 주세요.')
  const deadline = Date.now() + 61000
  while (Date.now() < deadline) {
    const { session: current } = await figmaRequest('session')
    if (current?.id !== session.id) throw Error('Figma 내보내기 요청이 바뀌었습니다. 전체 검사를 다시 요청해 주세요.')
    if (current.state === 'error') throw Error(current.error)
    if (current.state === 'ready') {
      const names = new Map(current.saved.map(row => [row.frame_id, row.name]))
      if (names.size !== entries.length || entries.some(row => !names.get(row.frame))) {
        throw Error('연결한 프레임 일부를 가져오지 못했습니다. Figma에서 페이지를 확인해 주세요.')
      }
      return { scope, profile: {
        ...original,
        local: resolved.local,
        designs: Object.fromEntries(entries.map(row => [row.recipe, 'library:' + names.get(row.frame)])),
        frame_ids: Object.fromEntries(entries.map(row => [row.recipe, row.frame]))
      } }
    }
    await pause(500)
  }
  throw Error('Figma에서 프레임을 가져오는 시간이 초과됐습니다.')
}

async function main () {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  const cfg = loadConfig()
  const action = process.argv[2]
  if (action === 'options') return options(input.local, cfg)
  if (action === 'connect') return profileFor(input, cfg)
  if (action === 'refresh-all') return refreshProfile(input, cfg)
  if (action === 'import-figma-mcp') {
    if (typeof input.snapshot_path !== 'string') throw Error('Figma MCP 스냅샷 파일 경로가 필요합니다.')
    return require('../design/figma-mcp').importSnapshot(readJSON(assertAllowedPath(input.snapshot_path, cfg)))
  }
  if (action === 'review-links') return require('./linked-review').start(input)
  if (action === 'review-link-status') return require('./linked-review').status(input.run_id)
  throw Error('Unknown DQA setup action')
}

if (require.main === module) {
  main().then(result => console.log(JSON.stringify(result))).catch(error => {
    console.log(JSON.stringify({ error: error.message }))
    process.exitCode = 1
  })
}

module.exports = { options, profileFor }
