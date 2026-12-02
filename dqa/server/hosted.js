const { createHash, timingSafeEqual } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { RUNS, readJSON } = require('../core/util')

const validRepo = /^[\w.-]+\/[\w.-]+$/
const runId = /^repair-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const hash = value => createHash('sha256').update(value).digest()
const repositories = () => String(process.env.DQA_HOSTED_REPOS || '').split(',').map(repo => repo.trim().toLowerCase()).filter(Boolean)

function assertRepository (repo) {
  if (!repositories().includes(String(repo).toLowerCase())) throw Error('이 배포 환경에 등록한 GitHub 저장소를 사용해 주세요.')
}

function validate () {
  if (!repositories().length || repositories().some(repo => !validRepo.test(repo))) {
    throw Error('DQA_HOSTED_REPOS에 검사할 owner/repo를 설정해 주세요.')
  }
  if (!process.env.DQA_HOSTED_USER || !process.env.DQA_HOSTED_PASSWORD || process.env.DQA_HOSTED_USER.includes(':')) {
    throw Error('DQA_HOSTED_USER와 DQA_HOSTED_PASSWORD를 설정해 주세요.')
  }
}

function authorized (req) {
  const token = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.headers.authorization || '')?.[1]
  if (!token || token.length > 4096) return false
  const actual = Buffer.from(token, 'base64').toString('utf8')
  return timingSafeEqual(hash(actual), hash(process.env.DQA_HOSTED_USER + ':' + process.env.DQA_HOSTED_PASSWORD))
}

function allowed (method, uri) {
  const p = uri.pathname
  if (method === 'POST') return ['/api/linked-review/figma', '/api/linked-review/github', '/api/linked-review/start'].includes(p)
  if (method !== 'GET') return false
  if (p === '/' || p === '/health' || /^\/ui\/[\w-]+\.(css|js)$/.test(p)) return true
  const id = p === '/api/linked-review/status' ? uri.searchParams.get('run') : /^\/reports\/(.+)$/.exec(p)?.[1]
  if (!runId.test(id || '')) return false
  const record = path.join(RUNS, id, 'linked-review.json')
  return fs.existsSync(record) && readJSON(record, {}).hosted === true
}

module.exports = { allowed, authorized, validate, assertRepository }
