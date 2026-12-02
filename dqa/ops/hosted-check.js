const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const isolation = require('../targets/isolated-build')
const { launch } = require('../measure/browser')
const { preflight } = require('../judge/ollama')
const { validate } = require('../server/hosted')

const exec = promisify(execFile)

async function chromiumReady () {
  const browser = await launch({ sandbox: true, timeout: 15000 })
  try {
    const page = await browser.newPage()
    await page.setContent('<title>DQA</title>', { timeout: 3000 })
    if (await page.title() !== 'DQA') throw Error('브라우저 실행 확인 실패')
  } finally {
    await browser.close()
  }
}

async function doctorHosted (args, cfg) {
  const model = process.env.DQA_MCP_MODEL || 'qwen3.5:4b'
  const checks = [
    ['배포 인증과 저장소', validate, '팀 접속 계정과 허용 저장소를 설정해 주세요.'],
    ['Docker 빌드 이미지', isolation.preflight, 'Docker를 시작하고 빌드 이미지를 내려받아 주세요.'],
    ['Chromium 샌드박스', chromiumReady, 'Chromium 경로와 호스트의 브라우저 샌드박스 지원을 확인해 주세요.'],
    ['로컬 Ollama', async () => {
      const result = await preflight({
        ...cfg, mac_mini: null,
        ollama: { ...cfg.ollama, url: 'http://127.0.0.1:11434', model, local_only: true }
      })
      if (!result.ok) throw Error('로컬 추론 준비 실패')
    }, `127.0.0.1:11434에서 ${model} 모델을 사용할 수 있는지 확인해 주세요.`],
    ['GitHub 로그인', () => exec('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 10000 }),
      '서비스 계정에서 gh auth login으로 GitHub를 연결해 주세요.']
  ]
  const rows = await Promise.all(checks.map(async ([name, check, detail]) => {
    try { await check(); return { name, ok: true } } catch { return { name, ok: false, detail } }
  }))
  if (args.json) console.log(JSON.stringify(rows, null, 2))
  else for (const row of rows) console.log(`${row.ok ? '통과' : '실패'} ${row.name}${row.detail ? '   ' + row.detail : ''}`)
  return rows.every(row => row.ok) ? 0 : 1
}

module.exports = { doctorHosted, chromiumReady }
