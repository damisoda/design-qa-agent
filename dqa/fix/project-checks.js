const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { readJSON } = require('../core/util')
const isolation = require('../targets/isolated-build')

const exec = promisify(execFile)

function projectScripts (value, appDir) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 8 || new Set(value).size !== value.length ||
    value.some(name => typeof name !== 'string' || !/^[a-zA-Z0-9][\w:.-]*$/.test(name))) {
    throw Error('verification_scripts에는 중복 없이 package.json 스크립트 이름을 최대 8개 넣어 주세요.')
  }
  const scripts = readJSON(path.join(appDir, 'package.json'), {}).scripts || {}
  const missing = value.find(name => !Object.hasOwn(scripts, name) || typeof scripts[name] !== 'string' || !scripts[name].trim())
  if (missing) throw Error(`package.json에 팀 검증 스크립트가 없습니다. ${missing}`)
  return value
}

async function verifyProjectScripts (appDir, scripts, timeout = 60000) {
  const results = []
  for (const name of scripts) {
    const start = Date.now()
    if (isolation.hosted()) {
      results.push({ name, ...await isolation.isolatedBuild(appDir, {}, null, timeout, name) })
      if (!results.at(-1).ok) break
      continue
    }
    try {
      // An explicit npm run still runs the named script with lifecycle hooks disabled.
      await exec('npm', ['--ignore-scripts', 'run', name], { cwd: appDir, timeout, maxBuffer: 512 * 1024 })
      results.push({ name, ok: true, ms: Date.now() - start })
    } catch (error) {
      const log = (error.stderr || error.stdout || error.message).slice(-1800)
      results.push({ name, ok: false, ms: Date.now() - start, log })
      break
    }
  }
  return results
}

function assertProjectChecks (results, scripts = []) {
  if (scripts.length && !scripts.every((name, index) => results?.[index]?.name === name && results[index].ok === true)) {
    throw Error('팀 검증 스크립트가 모두 통과한 수정만 적용할 수 있습니다.')
  }
}

module.exports = { projectScripts, verifyProjectScripts, assertProjectChecks }
