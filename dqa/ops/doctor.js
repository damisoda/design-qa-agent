// dqa doctor: 검수에 필요한 것들이 준비됐는지 표로 보여 준다(바꾸는 것 없음).
// dqa up: 맥미니 터널(18434 Ollama, 18080 임베딩)이 닫혀 있으면 열고, Dify 보고서 에이전트용 생각 끔 중계기(18435)를 띄운다.
const fs = require('fs')
const net = require('net')
const { execFileSync, spawnSync } = require('child_process')
const { findChrome, home, RUNS } = require('../core/util')

const portOpen = (port) => new Promise((resolve) => { const s = net.connect({ port, host: '127.0.0.1' }); s.setTimeout(1500); s.on('connect', () => { s.destroy(); resolve(true) }); s.on('error', () => resolve(false)); s.on('timeout', () => { s.destroy(); resolve(false) }) })
async function getJSON (url, ms = 3000) { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); try { const r = await fetch(url, { signal: c.signal }); return r.ok ? await r.json() : null } catch (e) { return null } finally { clearTimeout(t) } }
const sh = (cmd, args, ms = 15000) => { try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: ms, stdio: ['ignore', 'pipe', 'pipe'] }).trim() } catch (e) { return null } }

async function checks (cfg) {
  const rows = []
  const add = (name, ok, detail, fix) => rows.push({ name, ok, detail, fix: ok ? '' : (fix || '') })
  add('Node', Number(process.versions.node.split('.')[0]) >= 18, process.version, 'Node 18 이상 필요')
  const chrome = findChrome()
  add('크롬(Playwright 캐시)', !!chrome, chrome || '없음', 'npx playwright install chromium-headless-shell (다운로드라 승인 필요)')
  let pw = null; try { pw = require('playwright-core/package.json').version } catch (e) {}
  add('playwright-core', !!pw, pw || '없음', 'dqa/node_modules가 필요하다(tools/node_modules를 cp -c로 복제)')
  add('rg(원인 찾기)', !!sh('rg', ['--version']), (sh('rg', ['--version']) || '없음').split('\n')[0], 'brew install ripgrep')
  const o = cfg.ollama
  const tunnel = await portOpen(Number(new URL(o.url).port))
  add('맥미니 터널(Ollama)', tunnel, `${o.url} ${tunnel ? '열림' : '닫힘'}`, 'dqa up')
  if (tunnel) {
    const tags = await getJSON(`${o.url}/api/tags`)
    const has = tags && (tags.models || []).some((m) => m.name === o.model)
    add('판정 모델', !!has, has ? o.model : `${o.model} 없음`, `맥미니에서 ollama 태그 확인`)
    const ps = await getJSON(`${o.url}/api/ps`)
    add('맥미니에 올라간 모델', true, ps ? ((ps.models || []).map((m) => `${m.name} ${(m.size / 1e9).toFixed(1)}GB`).join(', ') || '없음') : '확인 불가')
    const ver = await getJSON(`${o.url}/api/version`)
    add('Ollama 버전', true, ver ? ver.version : '확인 불가')
  }
  const free = sh('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', cfg.mac_mini.ssh, 'memory_pressure | tail -1'], 15000)
  const pct = free && free.match(/(\d+)%/)
  add('맥미니 여유 메모리', !!pct && Number(pct[1]) >= o.min_free_pct, pct ? `${pct[1]}% (LLM 호출 기준 ${o.min_free_pct}%)` : 'SSH 확인 불가', pct ? '다른 모델이나 작업을 먼저 내린다' : 'Tailscale·SSH 연결 확인')
  const gh = sh('gh', ['auth', 'status'])
  add('GitHub(gh) 로그인', gh !== null, gh !== null ? '로그인됨' : '로그인 안 됨 또는 gh 없음', 'gh auth login (PR 모드에만 필요)')
  for (const [name, r] of Object.entries(cfg.repos || {})) {
    const dir = home(r.clone)
    const exists = fs.existsSync(dir)
    let detail = exists ? dir : `${dir} 없음`
    let ok = exists
    if (exists) {
      const remote = sh('git', ['-C', dir, 'remote', 'get-url', 'origin'])
      const alt = fs.existsSync(`${dir}/.git/objects/info/alternates`) ? fs.readFileSync(`${dir}/.git/objects/info/alternates`, 'utf8') : ''
      const bad = (cfg.forbidden_paths || []).some((f) => (remote || '').includes(home(f)) || alt.includes(home(f)))
      ok = !bad; detail = `${dir} (origin ${remote || '?'})${bad ? ' — 사용자 작업본을 가리킨다' : ''}`
    }
    add(`저장소 클론: ${name}`, ok, detail, exists ? '독립 클론을 다시 만든다' : `PR 모드 전에 GitHub에서 클론(승인 필요): gh repo clone ${r.github} ${r.clone}`)
  }
  for (const [name, d] of Object.entries(cfg.dists || {})) add(`빌드: ${name}`, fs.existsSync(home(d.dir) + '/index.html'), home(d.dir), '빌드가 없다')
  const df = sh('df', ['-g', home('~/design-qa-cases')])
  const avail = df && df.split('\n')[1] && Number(df.split('\n')[1].split(/\s+/)[3])
  add('디스크 여유(빌드 캐시)', !avail || avail >= 10, avail ? `${avail}GB` : '확인 불가', '빌드 캐시를 정리한다')
  add('생각 끔 중계기(Dify LLM용 :18435)', await portOpen(18435), (await portOpen(18435)) ? '열림' : '닫힘', 'dqa up')
  add('도구 서버(4주차 Dify용 :8791)', await portOpen(8791), (await portOpen(8791)) ? '열림' : '닫힘(4주차 앱을 쓸 때만 필요)')
  add('dqa 웹 화면(:' + cfg.serve.port + ')', await portOpen(cfg.serve.port), (await portOpen(cfg.serve.port)) ? `http://127.0.0.1:${cfg.serve.port}` : '닫힘(dqa serve)')
  add('실행 기록', true, fs.existsSync(RUNS) ? `${fs.readdirSync(RUNS).length}개 (${RUNS})` : '없음')
  return rows
}

// 사용자 화면용 진단(GET /api/doctor?profile=user). 개발용 checks와 따로 둔다.
// 맥미니 터널, Dify 중계기, SSH 메모리, 저장소 클론처럼 이 팀 개발 환경에만 있는 항목은 넣지 않는다.
// 행: { id, group, name, ok, detail, fix, commands, verify, optional, blocked_by }. optional이 참인 행은 실패해도 검사를 막지 않는다.
// commands는 고칠 때 터미널에 넣을 명령, verify는 [확인 명령, 기대하는 결과]. 둘 다 실패한 행에만 붙인다
async function userChecks (cfg) {
  const rows = []
  const add = (row) => rows.push({ optional: false, blocked_by: null, fix: '', ...row, fix: row.ok ? '' : (row.fix || ''), commands: row.ok ? [] : (row.commands || []), verify: row.ok ? null : (row.verify || null) })
  const chrome = findChrome()
  add({ id: 'browser', group: '화면 측정', name: '화면을 띄울 브라우저', ok: !!chrome, detail: chrome ? '찾음' : '찾지 못함', fix: '터미널에서 npx playwright install chromium-headless-shell 을 실행하세요. 브라우저를 내려받습니다.', commands: ['npx playwright install chromium-headless-shell'] })
  let pw = null; try { pw = require('playwright-core/package.json').version } catch (e) {}
  add({ id: 'driver', group: '화면 측정', name: '브라우저 제어 모듈', ok: !!pw, detail: pw ? `버전 ${pw}` : '없음', fix: 'dqa 폴더에서 npm install 을 실행하세요.', commands: ['npm install'] })
  const rg = sh('rg', ['--version'])
  add({ id: 'rg', group: '원인 찾기', name: '코드 검색 도구(ripgrep)', ok: !!rg, detail: rg ? rg.split('\n')[0] : '없음', fix: 'brew install ripgrep 으로 설치하세요. 없으면 원인 파일 후보를 찾지 못합니다.', commands: ['brew install ripgrep'], verify: ['rg --version', '버전 번호가 나오면 됩니다.'], optional: true })
  const o = cfg.ollama || {}
  let host = ''; try { host = new URL(o.url).hostname } catch (e) {}
  const tags = o.url ? await getJSON(`${o.url}/api/tags`, 4000) : null
  add({ id: 'ollama', group: '문제 설명 모델', name: '로컬 모델 서버(Ollama) 응답', ok: !!tags, detail: `${o.url || '주소 없음'} ${tags ? '응답함' : '응답 없음'}(설정: ${cfg.ollama_from || 'config/default.json'})`, fix: 'Ollama 앱을 켜거나 터미널에서 ollama serve 를 실행하세요. 다른 주소의 Ollama를 쓰려면 dqa/config/local.json에 {"ollama": {"url": "http://127.0.0.1:11434", "model": "모델 이름"}}을 쓰거나 DQA_OLLAMA_URL을 지정한 뒤 서버를 다시 켜세요.', commands: ['ollama serve'], verify: ['ollama --version', '버전 번호가 나오면 됩니다.'], optional: true })
  const selected = tags && (tags.models || []).find(m => m.name === o.model || m.model === o.model)
  add({ id: 'model', group: '문제 설명 모델', name: '설명에 쓸 모델', ok: !!selected, detail: !tags ? '서버 응답을 기다림' : selected ? o.model : `${o.model} 없음`, fix: `ollama pull ${o.model} 로 모델을 받으세요.`, commands: [`ollama pull ${o.model}`], verify: ['ollama list', `목록에 ${o.model}이 있으면 됩니다.`], optional: true, blocked_by: tags ? null : 'ollama' })
  const ps = selected ? await getJSON(`${o.url}/api/ps`, 4000) : null
  const others = ps ? (ps.models || []).map(m => m.name).filter(n => n !== o.model) : []
  add({ id: 'others', group: '문제 설명 모델', name: '다른 모델이 메모리를 쓰는지', ok: !!ps && !others.length, detail: !selected ? '모델 확인을 기다림' : !ps ? '확인하지 못함' : others.length ? `올라간 모델: ${others.join(', ')}` : '없음', fix: '다른 모델을 내린 뒤 다시 확인하세요.', commands: others.map(n => `ollama stop ${n}`), verify: ['ollama ps', `목록이 비거나 ${o.model}만 남으면 됩니다.`], optional: true, blocked_by: selected ? null : 'model' })
  const local = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)
  const remote = !!(selected && (selected.remote_model || selected.remote_host))
  add({ id: 'remote', group: '문제 설명 모델', name: '모델이 이 컴퓨터 밖에서 돌지 않는지', ok: !!selected && !remote && (local || !o.local_only), detail: !selected ? '모델 확인을 기다림' : remote ? '외부에서 추론하는 모델' : local ? '이 컴퓨터의 주소' : `원격 주소(${host})로 연결됨`, fix: remote ? '외부 추론 모델 대신 로컬 모델을 고르세요.' : '설정의 Ollama 주소를 확인하세요.', optional: true, blocked_by: selected ? null : 'model' })
  const gh = sh('gh', ['auth', 'status'])
  add({ id: 'github', group: 'GitHub', name: 'GitHub 로그인', ok: gh !== null, detail: gh !== null ? '로그인됨' : '로그인 안 됨 또는 gh 없음', fix: '터미널에서 gh auth login 을 실행하세요. 초안 PR을 만들 때만 필요합니다.', commands: ['gh auth login'], verify: ['gh auth status', 'Logged in이 보이면 됩니다.'], optional: true })
  return rows
}

async function doctor (args, cfg) {
  if (args.hosted) return require('./hosted-check').doctorHosted(args, cfg)
  const rows = await checks(cfg)
  if (args.json) { console.log(JSON.stringify(rows, null, 1)); return 0 }
  const w = Math.max(...rows.map((r) => r.name.length))
  for (const r of rows) console.log(`${r.ok ? '정상' : '확인'}  ${r.name.padEnd(w)}  ${r.detail}${r.fix ? `  → ${r.fix}` : ''}`)
  const bad = rows.filter((r) => !r.ok)
  console.log(bad.length ? `\n확인할 것 ${bad.length}개. LLM 없이도 측정·보고서는 동작한다(--llm off).` : '\n모두 정상')
  return 0
}

async function up (args, cfg) {
  const port = Number(new URL(cfg.ollama.url).port)
  let ok = await portOpen(port)
  if (ok) console.log(`터널이 이미 열려 있다(${port})`)
  else {
    const fw = cfg.mac_mini.forwards.flatMap((f) => ['-L', f])
    const r = spawnSync('ssh', ['-fN', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes', ...fw, cfg.mac_mini.ssh], { encoding: 'utf8', timeout: 30000 })
    ok = await portOpen(port)
    console.log(ok ? `터널을 열었다(${cfg.mac_mini.forwards.join(', ')})` : `터널을 열지 못했다: ${(r.stderr || '').trim() || '원인 불명'}`)
  }
  // Dify LLM 노드가 생각하기를 끄도록 거치는 중계기(모델 이름 끝 -nothink). 이미 떠 있으면 그대로 둔다
  if (await portOpen(18435)) console.log('생각 끔 중계기가 이미 떠 있다(18435)')
  else {
    const child = require('child_process').spawn('python3', [require('path').join(__dirname, 'nothink_proxy.py')], { detached: true, stdio: 'ignore' })
    child.unref()
    await new Promise((r) => setTimeout(r, 800))
    console.log((await portOpen(18435)) ? '생각 끔 중계기를 띄웠다(127.0.0.1:18435 → 18434)' : '생각 끔 중계기를 띄우지 못했다')
  }
  return ok ? 0 : 2
}

module.exports = { userChecks, doctor, up, checks, portOpen }
