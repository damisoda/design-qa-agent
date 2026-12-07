// A linked run freezes the Figma version and the Git commit before local verification.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { execFile, spawn } = require('node:child_process')
const { promisify } = require('node:util')
const { RUNS, STATE, readJSON, writeJSON, loadConfig } = require('../core/util')
const figma = require('../design/figma-mcp')
const { routePath, dynamic, hash } = require('../targets/discover')
const isolation = require('../targets/isolated-build')

const exec = promisify(execFile)
const modes = ['inspect', 'model', 'hybrid']
const MAX_FRAMES = 20
const authentication = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential']
const cleanEnv = () => Object.fromEntries(['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'DQA_CHROME', 'DQA_DESIGNS_DIR', 'DQA_SCREEN_STATE_DIR',
  'DQA_HOSTED', 'DQA_BUILD_IMAGE', 'DOCKER_HOST', 'DOCKER_CONTEXT']
  .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]))

async function command (program, args, options = {}) {
  try {
    const { stdout } = await exec(program, args, {
      timeout: 120000, maxBuffer: 4 * 1024 * 1024, ...options
    })
    return stdout.trim()
  } catch (error) {
    if (error.code === 'ENOENT') throw Error(`${program}를 설치한 뒤 DQA를 다시 실행해 주세요.`)
    throw Error(`${program} 실행에 실패했습니다. ${String(error.stderr || error.message).trim().slice(-500)}`)
  }
}

// 저장소 링크 또는 PR 링크(https://github.com/owner/repo/pull/12). PR이면 그 PR에서 바뀐 화면만 검사한다
function githubLink (input) {
  let url
  try { url = new URL(input) } catch { throw Error('GitHub 저장소 HTTPS 링크를 넣어 주세요.') }
  const parts = url.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/pull\/(\d{1,7})(?:\/(?:files|commits|checks)?)?)?\/?$/)
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port ||
      url.username || url.password || !parts || ['.', '..'].includes(parts[2])) {
    throw Error('github.com의 저장소 또는 PR 링크를 넣어 주세요. 예: https://github.com/owner/repo/pull/12')
  }
  const repo = { repo: `${parts[1]}/${parts[2]}`, url: `https://github.com/${parts[1]}/${parts[2]}` }
  return parts[3] ? { ...repo, pr: Number(parts[3]) } : repo
}

async function pullRequest (repository) {
  const { repo, pr } = repository
  let data
  try {
    data = JSON.parse(await command('gh', ['pr', 'view', String(pr), '--repo', repo, '--json',
      'number,title,state,headRefName,headRefOid,baseRefName,mergeCommit,files,url'], { timeout: 30000 }))
    data.files = (data.files || []).map(f => f.path)
  } catch {
    const get = async (p) => {
      const reply = await fetch('https://api.github.com/repos/' + repo + p, {
        headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'dqa' }, redirect: 'error', signal: AbortSignal.timeout(15000)
      })
      if (!reply.ok) throw Error('GitHub PR에 접근하지 못했습니다. 링크와 gh auth login 상태를 확인해 주세요.')
      return reply.json()
    }
    const p = await get('/pulls/' + pr)
    const files = await get('/pulls/' + pr + '/files?per_page=100')
    data = { number: p.number, title: p.title, state: p.merged_at ? 'MERGED' : String(p.state).toUpperCase(), headRefName: p.head.ref,
      headRefOid: p.head.sha, baseRefName: p.base.ref, mergeCommit: p.merge_commit_sha && p.merged_at ? { oid: p.merge_commit_sha } : null,
      files: files.map(f => f.filename), url: p.html_url }
  }
  // 병합된 PR은 병합 커밋, 열린 PR은 PR의 마지막 커밋을 검사한다
  const sha = data.state === 'MERGED' && data.mergeCommit?.oid ? data.mergeCommit.oid : data.headRefOid
  if (!/^[a-f0-9]{40}$/.test(sha || '')) throw Error('PR의 커밋을 확인하지 못했습니다.')
  return { number: data.number, title: data.title, state: data.state, head: data.headRefName, base: data.baseRefName, sha, files: data.files, url: data.url }
}

async function githubStatus (input) {
  const repository = githubLink(input)
  let data
  try {
    data = JSON.parse(await command('gh', ['repo', 'view', repository.repo, '--json', 'nameWithOwner,defaultBranchRef,viewerPermission'], { timeout: 20000 }))
  } catch {
    const reply = await fetch('https://api.github.com/repos/' + repository.repo, {
      headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'dqa' },
      redirect: 'error', signal: AbortSignal.timeout(15000)
    })
    if (!reply.ok) throw Error('GitHub 저장소에 접근하지 못했습니다. 링크와 gh auth login 상태를 확인해 주세요.')
    const publicRepo = await reply.json()
    data = { nameWithOwner: publicRepo.full_name, defaultBranchRef: { name: publicRepo.default_branch } }
  }
  if (data.nameWithOwner?.toLowerCase() !== repository.repo.toLowerCase() || !data.defaultBranchRef?.name) {
    throw Error('GitHub에서 기본 브랜치를 확인하지 못했습니다. 저장소 링크를 다시 확인해 주세요.')
  }
  const status = { ...repository, branch: data.defaultBranchRef.name, can_publish: ['ADMIN', 'MAINTAIN', 'WRITE'].includes(data.viewerPermission) }
  if (repository.pr) {
    status.pull = await pullRequest(repository)
    // PR 검사는 바뀐 화면을 보는 일이라 PR 브랜치 위에 새 PR을 올리지 않는다
    status.can_publish = false
  }
  return status
}

// 저장해 둔 시안(Claude 아티팩트 등) 목록을 Figma 프레임과 같은 모양으로 바꾼다
function libraryInventory (names) {
  if (!Array.isArray(names) || !names.length || names.length > MAX_FRAMES * 3 || names.some(n => typeof n !== 'string')) throw Error('비교할 시안을 골라 주세요.')
  const library = require('../design/library')
  const rows = new Map(library.list().map(row => [row.name, row]))
  const frames = names.map(name => {
    const row = rows.get(name)
    if (!row || !row.png) throw Error(`저장한 시안을 찾지 못했습니다: ${name}`)
    const [width, height] = String(row.base || '').split('x').map(Number)
    return { key: 'library', id: name, name: row.frame || name, width: width || null, height: height || null, page: row.file || null, file: row.file || null, source: 'library', group: row.group || null }
  })
  return { url: null, files: [...new Set(frames.map(f => f.group || 'library'))].map(name => ({ key: 'library', name })), frames, source: 'library' }
}

const direction = (value) => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const frameTitle = (name) => String(name).trim().replace(/(?:[\s/_-]+(?:desktop|mobile|tablet|web|pc|모바일|태블릿|데스크톱|\d{3,4}(?:px)?))+$/i, '')
const frameKey = (frame) => `${frame.key}:${frame.id}`

function matchScreens (frames, screens, overrides = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw Error('프레임별 화면 주소가 올바르지 않습니다.')
  const validKeys = new Set(frames.map(frameKey))
  if (Object.keys(overrides).some(key => !validKeys.has(key))) throw Error('Figma 프레임 목록이 바뀌었습니다. 연결을 새로 확인해 주세요.')
  const candidates = screens.filter(row => !row.dynamic && !dynamic(row.path))
  const proposed = []
  const missing = []
  for (const frame of frames) {
    const id = frameKey(frame)
    const exact = Object.hasOwn(overrides, id) ? overrides[id] : null
    const normalized = frameTitle(frame.name)
    // 「01.1 기존 계정 로그인」처럼 번호로 시작하는 프레임은 같은 번호를 단 화면과 먼저 짝짓는다
    const number = (String(frame.name).trim().match(/^(\d+(?:\.\d+)*)(?=\s|$)/) || [])[1]
    if (exact !== null && (typeof exact !== 'string' || !routePath(exact) || dynamic(routePath(exact)))) {
      throw Error(`실제로 열 수 있는 화면 주소를 넣어 주세요. ${frame.name}`)
    }
    const pathHint = exact !== null ? routePath(exact) : normalized.startsWith('/') ? routePath(normalized) : null
    const name = direction(normalized)
    const numbered = !pathHint && number ? candidates.filter(row => (row.labels || []).some(label => String(label).split(/[,\s]+/).includes(number))) : []
    const matches = pathHint
      ? candidates.filter(row => row.path === pathHint)
      : numbered.length ? numbered : candidates.filter(row => {
        const leaf = new URL(row.path.replace('/#/', '/'), 'http://localhost').pathname.split('/').filter(Boolean).at(-1)
        const aliases = [row.title, row.path, leaf, ...(row.labels || []), row.screen_name]
        if (row.path === '/') aliases.push('홈', '메인', 'home', 'index')
        return name && aliases.some(alias => direction(alias) === name)
      })
    if (matches.length === 1) proposed.push({ frame, screen: matches[0] })
    else if (matches.length === 0 && exact !== null) proposed.push({
      frame, screen: { id: 'manual-' + hash(pathHint), path: pathHint, title: frame.name, manual: true }
    })
    else missing.push({ frame, choices: matches.map(row => row.path), reason: matches.length ? 'ambiguous' : 'unmatched' })
  }

  // Multiple Figma designs at the same route need distinct viewport references or explicit state URLs.
  const duplicate = new Map()
  for (const row of proposed) {
    const key = `${row.screen.path}\n${row.frame.width || 0}`
    duplicate.set(key, (duplicate.get(key) || 0) + 1)
  }
  const pairs = proposed.filter(row => {
    if (duplicate.get(`${row.screen.path}\n${row.frame.width || 0}`) === 1) return true
    missing.push({ frame: row.frame, choices: [row.screen.path], reason: 'duplicate' })
    return false
  })
  return { pairs, missing }
}

function appFolder (root, input) {
  const { detectProject } = require('../targets/local')
  const supported = (dir) => {
    try {
      if (fs.lstatSync(dir).isSymbolicLink()) return false
      detectProject(dir)
      return true
    } catch { return false }
  }
  if (input) {
    if (typeof input !== 'string' || path.isAbsolute(input)) throw Error('저장소 안의 상대 경로를 넣어 주세요.')
    const dir = fs.realpathSync(path.resolve(root, input))
    if (!(dir === root || dir.startsWith(root + path.sep)) || !supported(dir)) throw Error('프런트 프로젝트 폴더를 확인해 주세요.')
    return dir
  }
  if (supported(root)) return root
  const children = dir => fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !['node_modules', 'vendor', 'dist'].includes(entry.name))
    .slice(0, 40).map(entry => path.join(dir, entry.name))
  const first = children(root)
  const candidates = first.filter(supported)
  if (!candidates.length) for (const dir of first) candidates.push(...children(dir).filter(supported))
  if (candidates.length !== 1) throw Error(candidates.length
    ? '프런트 프로젝트가 여러 개입니다. 폴더 경로를 지정해 주세요. ' + candidates.map(dir => path.relative(root, dir)).join(', ')
    : '이 저장소에서 자동 실행이 가능한 프런트 프로젝트를 찾지 못했습니다.')
  return candidates[0]
}

function runDir (id) {
  if (!require('./local-repair').validRunId(id)) throw Error('실행 ID가 올바르지 않습니다.')
  return path.join(RUNS, id)
}

function checkoutPath (id) {
  return path.join(STATE, 'linked-checkouts', path.basename(runDir(id)))
}

function start (input) {
  const repo = githubLink(input.github_url)
  if (isolation.hosted()) require('../server/hosted').assertRepository(repo.repo)
  const library = Array.isArray(input.designs)
  const design = library ? null : figma.designLink(input.figma_url)
  if (library) libraryInventory(input.designs)
  const mode = input.mode ?? 'model'
  if (!modes.includes(mode)) throw Error('검사 방식이 올바르지 않습니다.')
  if (input.publish === true && mode === 'inspect') throw Error('검사만 실행할 때는 PR을 올릴 수 없습니다.')
  const id = 'repair-' + randomUUID()
  const dir = runDir(id)
  const file = path.join(dir, 'linked-review.json')
  writeJSON(file, {
    run_id: id, state: 'queued', mode, github_url: repo.pr ? `${repo.url}/pull/${repo.pr}` : repo.url,
    ...(library ? { designs: input.designs, design_label: String(input.design_label || '저장한 시안').slice(0, 80) } : { figma_url: design.url }),
    ...(isolation.hosted() && { hosted: true }),
    started_at: new Date().toISOString(),
    app_dir: input.app_dir || '', mappings: input.mappings || {}, publish: input.publish === true
  })
  let log
  try {
    log = fs.openSync(path.join(dir, 'linked-review.log'), 'a')
    const worker = spawn(process.execPath, [__filename, 'worker', id], {
      detached: true, stdio: ['ignore', log, log], cwd: __dirname, env: process.env
    })
    worker.once('error', () => writeJSON(file, { ...readJSON(file), state: 'failed', error: 'DQA 실행 프로세스를 시작하지 못했습니다.' }))
    worker.unref()
    writeJSON(path.join(dir, 'linked-worker.json'), { pid: worker.pid })
  } finally {
    if (log !== undefined) fs.closeSync(log)
  }
  return { run_id: id, state: 'queued' }
}

function status (id) {
  const dir = runDir(id)
  const job = readJSON(path.join(dir, 'linked-review.json'), null)
  if (!job) throw Error('링크로 시작한 실행을 찾지 못했습니다.')
  const { mappings, ...result } = job
  result.report_url = `/reports/${id}`
  const repair = readJSON(path.join(dir, 'local-repair.json'), null)
  if (repair) result.repair = Object.fromEntries(['state', 'before', 'fixed', 'regressions', 'journeys', 'model', 'model_repairs', 'rule_repairs'].filter(key => repair[key] !== undefined).map(key => [key, repair[key]]))
  if (fs.existsSync(path.join(dir, 'manifest.json'))) result.review_url = `#/runs/${id}`
  if (['queued', 'preparing', 'comparing', 'publishing'].includes(job.state)) {
    const owner = readJSON(path.join(dir, 'linked-worker.json'), {})
    if (owner.pid) {
      try { process.kill(owner.pid, 0) } catch (error) {
        if (error.code === 'ESRCH') return { ...result, state: 'failed', error: '실행이 중단됐습니다. 연결한 링크로 다시 실행해 주세요.' }
      }
    }
  }
  return result
}

function registerScreens (folder, pairs, images, dir, cfg) {
  const selection = require('../server/local-selection')
  const registered = selection.connect({
    local: folder,
    screens: pairs.map(({ frame, screen }) => ({
      id: screen.id,
      path: screen.path,
      manual: screen.manual,
      source: screen.source,
      variant: frame.source === 'library' ? 'library:' + hash(frame.id) : frameKey(frame),
      viewport_width: frame.width,
      viewport_height: frame.height
    }))
  }, cfg, { designRequired: false, variants: true })
  const file = path.join(dir, 'linked-profile.json')
  const names = Object.fromEntries(registered.recipes.map((id, index) => [id, images.get(frameKey(pairs[index].frame))]))
  const appConfig = readJSON(path.join(folder, '.dqa.json'), {})
  const pkg = readJSON(path.join(folder, 'package.json'), {})
  const verificationScripts = appConfig.verification_scripts ?? ['lint', 'typecheck', 'test'].filter(name => typeof pkg.scripts?.[name] === 'string')
  writeJSON(file, {
    local: folder, recipes: registered.recipes, designs: names,
    verification_scripts: verificationScripts,
    // 저장한 시안은 프레임 번호가 없어 이름(designs)으로만 고정한다
    frame_ids: Object.fromEntries(registered.recipes.flatMap((id, index) => pairs[index].frame.source === 'library' ? [] : [[id, pairs[index].frame.id]])),
    ollama: { url: 'http://127.0.0.1:11434', model: process.env.DQA_MCP_MODEL || 'qwen3.5:4b', num_ctx: 16384 }
  })
  return file
}

// 저장소별 검사 준비 단계: 앱 폴더의 .dqa.json "prepare"가 있으면 그것, 없으면 dqa에 둔 파일
function preparationFor (repo, app) {
  const own = readJSON(path.join(app, '.dqa.json'), {}).prepare
  if (own && typeof own === 'object') return own
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) return null
  const file = path.join(__dirname, '..', 'recipes', 'prepare', repo.replace('/', '__') + '.json')
  return fs.existsSync(file) ? readJSON(file, null) : null
}

async function run (id, services = {}) {
  const dir = runDir(id)
  const file = path.join(dir, 'linked-review.json')
  const job = readJSON(file)
  const cfg = loadConfig()
  const save = (state, fields) => writeJSON(file, Object.assign(job, fields, { state },
    !['preparing', 'comparing', 'publishing'].includes(state) ? { finished_at: new Date().toISOString() } : {}))
  try {
    save('preparing')
    const [repository, inventory] = await Promise.all([
      (services.githubStatus || githubStatus)(job.github_url),
      job.designs ? libraryInventory(job.designs) : (services.inventory || figma.inventory)(job.figma_url)
    ])
    if (!repository.pull && inventory.frames.length > MAX_FRAMES) throw Error(`한 번에 ${MAX_FRAMES}개까지 검사합니다. Figma 디자인 파일 또는 화면 범위를 줄여 주세요.`)
    if (job.publish && !repository.can_publish) throw Error('현재 GitHub 계정에 이 저장소의 브랜치를 올릴 권한이 없습니다.')
    const clone = checkoutPath(id)
    fs.mkdirSync(path.dirname(clone), { recursive: true })
    const sha = await (services.clone || cloneRepository)(repository, clone)
    if (repository.pull && sha !== repository.pull.sha) throw Error('PR 커밋을 가져오지 못했습니다.')
    if (isolation.hosted()) {
      require('../server/hosted').assertRepository(repository.repo)
      isolation.checkTree(clone, undefined, true)
    }
    const app = appFolder(fs.realpathSync(clone), job.app_dir)
    const info = require('../server/local-selection').inspect(app, cfg)
    // 검사용 빌드에만 쓰는 예시 모드 값. dqa가 만든 작업 사본에만 적고 저장소에는 올리지 않는다
    const demo = info.demo_env || {}
    // 화면을 열기 전 준비 단계(예시 계정 로그인, 방 만들기 등). 저장소의 .dqa.json이 먼저고,
    // 저장소를 바꾸지 않을 때는 dqa 쪽 recipes/prepare/<소유자>__<저장소>.json을 쓴다
    const prepare = preparationFor(repository.repo, app)
    if (Object.keys(demo).length || prepare) {
      const conf = path.join(app, '.dqa.json')
      const current = readJSON(conf, {})
      writeJSON(conf, { ...current, ...(Object.keys(demo).length && { env: { ...demo, ...(current.env || {}) } }), ...(prepare && { prepare }) })
    }
    // PR 링크면 PR에서 바뀐 화면 파일만 검사한다
    const appRel = path.relative(fs.realpathSync(clone), app).split(path.sep).join('/')
    const changed = repository.pull ? new Set(repository.pull.files) : null
    const inScope = row => !changed || (row.source && changed.has(appRel ? `${appRel}/${row.source}` : row.source))
    const screens = info.screens.filter(inScope)
    const matched = matchScreens(inventory.frames, screens, job.mappings)
    const pairs = matched.pairs
    // PR 범위 밖 프레임은 빠진 것이 아니라 이번 검사 대상이 아니다
    const missing = changed ? matched.missing.filter(row => row.reason !== 'unmatched') : matched.missing
    const skipped = changed ? matched.missing.filter(row => row.reason === 'unmatched').map(row => row.frame.name) : []
    const paired = new Set(pairs.map(row => row.screen.path))
    const without = changed ? screens.filter(row => !paired.has(row.path)).map(row => ({ path: row.path, title: row.title, source: row.source })) : []
    if (pairs.length > MAX_FRAMES) throw Error(`한 번에 ${MAX_FRAMES}개까지 검사합니다. 시안 범위를 줄여 주세요.`)
    save(pairs.length ? 'comparing' : 'needs_mapping', {
      repository, sha, figma_files: inventory.files, figma_source: inventory.source,
      routes: screens.filter(row => !row.dynamic).map(row => row.path),
      linked: pairs.map(({ frame, screen }) => ({ frame, path: screen.path, source: screen.source })), missing,
      ...(changed && { pull: repository.pull, skipped_frames: skipped, screens_without_design: without }),
      ...(Object.keys(demo).length && { build_env: demo })
    })
    if (!pairs.length) return job
    const images = job.designs
      ? new Map(pairs.map(({ frame }) => [frameKey(frame), 'library:' + frame.id]))
      : await (services.snapshotFrames || figma.snapshotFrames)(pairs.map(row => row.frame), path.join(dir, 'designs'))
    const target = require('../targets/local').detectProject(app)
    if (!isolation.hosted() && target.kind !== 'static' && !fs.existsSync(path.join(app, 'node_modules'))) {
      if (target.lock !== 'package-lock.json') throw Error('자동 설치에는 프런트 폴더의 npm package-lock.json이 필요합니다.')
      await (services.install || command)('npm', ['ci', '--no-audit', '--no-fund'], {
        cwd: app, env: cleanEnv(), timeout: 900000
      })
    }
    const profile = registerScreens(app, pairs, images, dir, cfg)
    const repair = await (services.repair || runRepair)(profile, job.mode, id)
    const result = { error: repair.error, checked_state: repair.state }
    if (repair.state === 'failed' || repair.state === 'interrupted') save(repair.state, result)
    else if (missing.length) save('needs_mapping', result)
    else if (job.publish && repair.state === 'verified') {
      save('publishing', result)
      const published = await (services.publish || publishDraft)(job, dir, app)
      save('published', { pr: published })
    } else save(repair.state, result)
    // 검사만 한 실행은 사람이 결과를 보는 동안 수정 전 기준을 미리 잰다(수정 버튼을 누르면 그 측정을 쓴다)
    if (job.mode === 'inspect' && repair.state === 'inspected' && cfg.performance?.prewarm_baseline && !services.repair) {
      try {
        spawn(process.execPath, [path.join(__dirname, '..', 'cli.js'), 'fix', '--run', id, '--baseline-only', '--llm', 'off'], {
          cwd: path.join(__dirname, '..'), env: { ...cleanEnv(), DQA_QUIET: '1' }, detached: true, stdio: 'ignore'
        }).unref()
      } catch (error) { console.error('수정 전 기준 미리 재기 실패', error.message) }
    }
  } catch (error) {
    save(job.state === 'publishing' ? 'publish_failed' : 'failed', { error: error.message })
  } finally {
    try { require('../server/final-report').save(dir) } catch (error) { console.error('최종 보고서 저장 실패', error.message) }
  }
  return job
}

async function cloneRepository (repository, dest) {
  const git = (args, cwd) => command('git', [...authentication, ...args], {
    cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  })
  if (repository.pull) {
    // PR 커밋 하나만 받는다(병합된 PR은 병합 커밋)
    // 같은 커밋은 GitHub에서 한 번만 받는다(로컬 보관소에 커밋별 ref로 남겨 다음 실행은 디스크에서 가져온다)
    const sha = repository.pull.sha
    const cache = path.join(STATE, 'git-cache', String(repository.repo || 'repo').replace(/[^\w.-]+/g, '__') + '.git')
    let source = repository.url + '.git'; let ref = sha
    try {
      if (!fs.existsSync(cache)) { fs.mkdirSync(cache, { recursive: true }); await git(['init', '--bare', '-q'], cache) }
      const have = await git(['cat-file', '-e', sha + '^{commit}'], cache).then(() => true, () => false)
      if (!have) await git(['fetch', '-q', '--depth', '1', '--', repository.url + '.git', `${sha}:refs/dqa/${sha}`], cache)
      source = 'file://' + cache; ref = `refs/dqa/${sha}`
    } catch (error) { console.error('커밋 보관소를 쓰지 못해 GitHub에서 바로 받습니다:', error.message) }
    fs.mkdirSync(dest, { recursive: true })
    await git(['init', '-q'], dest)
    await git(['fetch', '--depth', '1', '--', source, ref], dest)
    await git(['checkout', '-q', '--detach', 'FETCH_HEAD'], dest)
    return git(['rev-parse', 'HEAD'], dest)
  }
  await git(['clone', '--depth', '1', '--single-branch', '--branch', repository.branch, '--', repository.url + '.git', dest])
  return git(['rev-parse', 'HEAD'], dest)
}

async function runRepair (profile, mode, id) {
  const talk = path.join(runDir(id), 'local-repair.json')
  try {
    await command(process.execPath, [path.join(__dirname, '..', 'cli.js'), 'local-repair', '--profile', profile,
      '--mode', mode, '--run-id', id], { env: cleanEnv(), timeout: 3600000 })
  } catch (error) {
    if (!fs.existsSync(talk)) throw error
  }
  return require('./local-repair').status(id)
}

async function publishDraft (job, dir, app, execute = command) {
  const { branch, repo, url } = job.repository
  const clone = fs.realpathSync(checkoutPath(job.run_id))
  const git = (args) => execute('git', [...authentication, ...args], { cwd: clone, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  const gh = (args) => execute('gh', args, { cwd: clone })
  const repair = require('./local-repair').status(job.run_id)
  if (repair.state !== 'verified' || job.missing.length) throw Error('전체 검사 범위에서 재검증을 통과한 수정만 PR로 올릴 수 있습니다.')
  const fixes = readJSON(path.join(dir, 'fix', 'fixes.json'))
  const assessment = require('../fix/validation').assertVerifiedCombined(fixes.combined)
  const head = await git(['ls-remote', '--exit-code', url + '.git', 'refs/heads/' + branch])
  if (head.split(/\s+/)[0] !== job.sha) throw Error('GitHub 기본 브랜치에 새 변경이 있습니다. 최신 코드로 검사를 다시 실행해 주세요.')
  if (await git(['rev-parse', 'HEAD']) !== job.sha) throw Error('검사한 Git 커밋과 수정 대상이 달라졌습니다.')

  const topic = 'dqa/fix-' + job.run_id.slice('repair-'.length)
  await git(['switch', '-c', topic])
  const patch = path.join(dir, 'fix', 'fix_all.patch')
  const rel = path.relative(clone, app)
  const options = rel ? ['--directory=' + rel] : []
  await git(['apply', '--check', '--index', ...options, patch])
  await git(['apply', '--index', ...options, patch])
  const checked = await git(['diff', '--cached', '--name-only'])
  if (!checked) throw Error('PR에 올릴 코드가 없습니다.')
  const title = 'fix(frontend): Figma 검수에서 확인한 결함 수정'
  const body = path.join(dir, 'fix', 'pr_body.md')
  fs.writeFileSync(body, [
    '## 바꾼 내용', '', `DQA가 찾은 결함 ${assessment.fixed.length}건을 수정했습니다.`,
    `검사 기준 커밋 \`${job.sha}\``, '', '## 다시 검사한 화면', '',
    ...job.linked.map(({ frame, path: screen }) => `- \`${String(frame.name).replace(/[`\r\n]/g, ' ')}\` / \`${screen.replace(/`/g, '')}\``),
    '', '## 검증 결과', '',
    `- 새 회귀 ${assessment.regress.length}건`,
    `- 사용자 흐름 ${repair.journeys.after ?? 0}/${repair.journeys.total} 통과`,
    `- DQA 실행 \`${job.run_id}\``, '', 'Figma 스냅샷과 전후 캡처는 로컬 실행 기록에 있습니다.'
  ].join('\n') + '\n')
  await git(['-c', 'user.name=DQA', '-c', 'user.email=dqa@localhost', 'commit', '-m', title])
  const commit = await git(['rev-parse', 'HEAD'])
  writeJSON(path.join(dir, 'fix', 'linked-commit.json'), { branch: topic, base: branch, commit })
  const remote = url + '.git'
  const ref = 'refs/heads/' + topic
  try {
    await git(['push', '--', remote, 'HEAD:' + ref])
  } catch (error) {
    const pushed = await git(['ls-remote', remote, ref]).catch(() => '')
    if (pushed.split(/\s+/)[0] !== commit) throw error
  }
  let pr
  try {
    pr = await gh(['pr', 'create', '--draft', '--repo', repo, '--base', branch,
      '--head', topic, '--title', title, '--body-file', body])
  } catch (error) {
    const existing = await gh(['pr', 'list', '--repo', repo, '--state', 'open', '--base', branch,
      '--head', topic, '--json', 'url,isDraft,headRefOid']).then(JSON.parse).catch(() => [])
    pr = existing.find(item => item.isDraft && item.headRefOid === commit)?.url
    if (!pr) throw error
  }
  const link = new URL(pr.split('\n').at(-1))
  const [, owner, name, section, number, extra] = link.pathname.toLowerCase().split('/')
  if (link.origin !== 'https://github.com' || `${owner}/${name}` !== repo.toLowerCase() ||
      section !== 'pull' || !/^\d+$/.test(number || '') || extra !== undefined) {
    throw Error('GitHub 초안 PR 주소를 확인하지 못했습니다.')
  }
  return { url: link.href, branch: topic, base: branch, commit }
}

async function main () {
  const action = process.argv[2]
  if (action === 'worker') return run(process.argv[3])
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (action === 'start') return start(input)
  if (action === 'status') return status(input.run_id)
  throw Error('지원하지 않는 링크 검사 작업입니다.')
}

if (require.main === module) main().then(data => console.log(JSON.stringify(data))).catch(error => {
  console.log(JSON.stringify({ error: error.message }))
  process.exitCode = 1
})

module.exports = { start, status, run, githubLink, githubStatus, matchScreens, checkoutPath, publishDraft, libraryInventory }
