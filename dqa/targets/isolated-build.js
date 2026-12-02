// Hosted repository code runs in disposable containers. Only build output is
// returned to the trusted process. Browser checks, Ollama and Git stay on host.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { STATE } = require('../core/util')

const exec = promisify(execFile)
const hosted = () => process.env.DQA_HOSTED === '1'
const image = () => process.env.DQA_BUILD_IMAGE || 'node:22-bookworm'
const credentials = /^\.env(?:\.|$)|^\.npmrc$|^\.git$/

function checkTree (root, maxBytes = 512 * 1024 * 1024, ignoreGit = false) {
  let bytes = 0
  let count = 0
  function walk (dir) {
    for (const name of fs.readdirSync(dir)) {
      if (ignoreGit && name === '.git' && dir === root) continue
      if (++count > 50000) throw Error('배포 검사에서 사용할 파일 수가 한도를 넘었습니다.')
      const file = path.join(dir, name)
      const stat = fs.lstatSync(file)
      if (stat.isDirectory()) walk(file)
      else if (stat.isFile() && stat.nlink === 1) bytes += stat.size
      else throw Error('배포 검사에서는 연결 파일이나 특수 파일을 사용할 수 없습니다.')
      if (bytes > maxBytes) throw Error('배포 검사에서 사용할 파일 용량이 한도를 넘었습니다.')
    }
  }
  walk(root)
}

function prepareMetadata (source, metadata) {
  const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'))
  const lock = JSON.parse(fs.readFileSync(path.join(source, 'package-lock.json'), 'utf8'))
  if (!lock.packages || ![2, 3].includes(lock.lockfileVersion) || pkg.workspaces) {
    throw Error('배포 빌드는 단일 앱의 npm 잠금 파일 v2 또는 v3가 필요합니다.')
  }
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name) continue
    let url
    try { url = new URL(entry.resolved) } catch {}
    if (entry.link || !url || url.origin !== 'https://registry.npmjs.org' || url.username || url.password ||
        !/^sha(256|384|512)-[\w+/=]+$/.test(entry.integrity || '')) {
      throw Error('배포 빌드의 의존성은 공개 npm 레지스트리 URL과 무결성 해시로 고정해야 합니다.')
    }
  }
  fs.copyFileSync(path.join(source, 'package.json'), path.join(metadata, 'package.json'))
  fs.copyFileSync(path.join(source, 'package-lock.json'), path.join(metadata, 'package-lock.json'))
}

function mount (source, target, readOnly = false) {
  if (source.includes(',')) throw Error('배포 빌드 경로에 쉼표를 사용할 수 없습니다.')
  return ['--mount', `type=bind,source=${source},target=${target}${readOnly ? ',readonly' : ''}`]
}

async function container (mounts, network, script, args, timeout, projectEnv = {}) {
  const name = 'dqa-build-' + randomUUID()
  const env = Object.entries(projectEnv)
    .filter(([key, value]) => /^(?:CI|BROWSER|EXPO_[A-Z0-9_]+|NEXT_PUBLIC_[A-Z0-9_]+|VITE_[A-Z0-9_]+|REACT_APP_[A-Z0-9_]+)$/.test(key) && typeof value === 'string')
    .flatMap(([key, value]) => ['--env', key + '=' + value])
  try {
    return await exec('docker', [
      'run', '--rm', '--pull', 'never', '--name', name, '--network', network,
      '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--pids-limit', '192', '--memory', '5g', '--cpus', '2',
      '--user', `${process.getuid?.() || 1000}:${process.getgid?.() || 1000}`,
      '--tmpfs', '/work:rw,nodev,nosuid,exec,mode=1777,size=3g',
      '--tmpfs', '/tmp:rw,nodev,nosuid,exec,mode=1777,size=1g',
      '--env', 'HOME=/tmp', '--env', 'npm_config_cache=/tmp/npm-cache', ...env,
      '--workdir', '/work', ...mounts, '--entrypoint', '/bin/sh', image(),
      '-ec', script, 'dqa', ...args
    ], { timeout, maxBuffer: 512 * 1024 })
  } finally {
    // Killing the CLI alone does not stop a timed-out container.
    await exec('docker', ['rm', '-f', name], { timeout: 5000 }).catch(() => {})
  }
}

async function isolatedBuild (source, config, outDir, timeout, check) {
  const start = Date.now()
  const root = path.join(STATE, 'hosted-builds')
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const temp = fs.mkdtempSync(path.join(root, 'job-'))
  try {
    const input = path.join(temp, 'input')
    const metadata = path.join(temp, 'npm')
    const deps = path.join(temp, 'deps')
    const output = path.join(temp, 'output')
    for (const dir of [metadata, deps, output]) fs.mkdirSync(dir)
    fs.cpSync(source, input, {
      recursive: true, verbatimSymlinks: true,
      filter: item => item === source || (!credentials.test(path.basename(item)) &&
        !['node_modules', '.next', '.expo'].includes(path.basename(item)) && !path.basename(item).startsWith('dist-dqa-'))
    })
    checkTree(input)
    if (fs.existsSync(path.join(input, 'package.json'))) {
      prepareMetadata(input, metadata)
      await container([...mount(metadata, '/npm', true), ...mount(deps, '/deps')], 'bridge',
        'cp /npm/*.json .; npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org; mkdir -p node_modules; cp -a node_modules /deps/', [], timeout)
    }
    const init = 'cp -RP /input/. .; if [ -d /deps/node_modules ]; then cp -RP /deps/node_modules .; npm rebuild --offline --no-audit --no-fund; npm --offline run --if-present postinstall; fi; '
    let mounts = [...mount(input, '/input', true), ...mount(deps, '/deps', true)]
    let script = init + 'npm --offline --ignore-scripts run "$1"'
    let args = [check]
    if (!check) {
      mounts = [...mounts, ...mount(output, '/output')]
      args = config.build_args.map(arg => arg === '{out}' ? '/work/dqa-output' : arg)
      script = init + 'npx --offline --no-install -- "$@"; for candidate in dqa-output out dist build; do if [ -f "$candidate/index.html" ]; then cp -RP "$candidate/." /output/; exit 0; fi; done; echo "정적 빌드에 index.html이 없습니다" >&2; exit 1'
    }
    const result = await container(mounts, 'none', script, args, timeout, config.build_env)
    if (!check) {
      checkTree(output)
      fs.rmSync(outDir, { recursive: true, force: true })
      fs.cpSync(output, outDir, { recursive: true })
    }
    return { ok: true, ms: Date.now() - start, log: (result.stdout || '').slice(-1800) }
  } catch (error) {
    return { ok: false, ms: Date.now() - start, log: (error.stderr || error.stdout || error.message).trim().slice(-1800) }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

async function preflight () {
  await exec('docker', ['image', 'inspect', image()], { timeout: 10000 })
}

module.exports = { hosted, preflight, isolatedBuild, checkTree, prepareMetadata }
