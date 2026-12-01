// Run the installed Next.js CLI on a disposable project snapshot.
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { stripVTControlCharacters } = require('node:util')

function serveNext (dir, env, timeout = 30000) {
  const binary = path.join(dir, 'node_modules', 'next', 'dist', 'bin', 'next')
  if (!fs.existsSync(binary)) throw Error('Next.js 의존성을 프로젝트에 설치해 주세요.')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binary, 'dev', '-H', '127.0.0.1', '-p', '0'], {
      cwd: dir, env: { ...process.env, ...env, NEXT_TELEMETRY_DISABLED: '1', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'], detached: true
    })
    let log = ''
    let port
    let resolved = false
    let closed = false
    const finished = new Promise(done => child.once('close', () => { closed = true; done() }))
    const killGroup = (signal) => {
      if (child.pid && !closed) {
        try { process.kill(-child.pid, signal) } catch (error) { if (error.code !== 'ESRCH') throw error }
      }
    }
    const close = async () => {
      killGroup('SIGTERM')
      const timer = setTimeout(() => killGroup('SIGKILL'), 2500)
      try { await finished } finally { clearTimeout(timer) }
    }
    const timer = setTimeout(() => {
      close().catch(() => {})
      reject(Error('Next.js 사본을 시작하지 못했습니다. ' + log.slice(-600)))
    }, timeout)
    const read = chunk => {
      log = (log + stripVTControlCharacters(String(chunk))).slice(-12000)
      port ||= log.match(/Local:\s+http:\/\/127\.0\.0\.1:(\d+)/)?.[1]
      if (!resolved && port && Number(port) > 0 && Number(port) <= 65535 && /Ready in/.test(log)) {
        resolved = true
        clearTimeout(timer)
        resolve({ origin: 'http://127.0.0.1:' + port, close })
      }
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('close', code => {
      clearTimeout(timer)
      if (!resolved) reject(Error(`Next.js 사본 종료(${code}). ${log.slice(-800)}`))
    })
  })
}

module.exports = { serveNext }
