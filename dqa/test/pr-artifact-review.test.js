// PR 링크와 저장한 시안(Claude 아티팩트 등)으로 하는 저장소 검사, React Navigation 화면 열기
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')

const designs = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-pr-designs-'))
process.env.DQA_DESIGNS_DIR = designs // 시안 목록 모듈을 부르기 전에 정한다
const { RUNS, writeJSON } = require('../core/util')
const library = require('../design/library')
const { githubLink, matchScreens, checkoutPath, run, libraryInventory } = require('../workflow/linked-review')
const { discoverNavigation, applyShim, demoEnv } = require('../targets/native-nav')
const { discover } = require('../targets/discover')

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64').toString('base64')
const html = (title) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body><h1>${title}</h1></body></html>`

function nativeApp (t, linked = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-rn-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'rn', dependencies: { expo: '1', '@react-navigation/native': '7' } }))
  fs.mkdirSync(path.join(dir, 'src', 'screens'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src', 'screens', 'Login.jsx'), 'export default function Login () { return null }\n')
  fs.writeFileSync(path.join(dir, 'src', 'screens', 'Room.jsx'), 'export default function Room () { return null }\n')
  fs.writeFileSync(path.join(dir, 'src', 'routes.js'), `import Login from './screens/Login';
import Room from './screens/Room';
export const routes = [
  { name: 'Login', wireframe: '01.1', title: '기존 계정 로그인', component: Login },
  { name: 'Room', wireframe: '03', title: '방 대기', component: Room, devParams: { roomId: 'r1' } },
];
const DEMO = process.env.EXPO_PUBLIC_DEMO === '1';
`)
  fs.writeFileSync(path.join(dir, 'App.jsx'), `'use strict';
import { NavigationContainer } from '@react-navigation/native';
export default function App () { return <NavigationContainer${linked ? ' linking={x}' : ''}><Nav /></NavigationContainer> }
`)
  return dir
}

test('GitHub PR 링크는 저장소와 PR 번호로 읽고, 다른 GitHub 주소는 받지 않는다', () => {
  assert.deepEqual(githubLink('https://github.com/o/r/pull/49'), { repo: 'o/r', url: 'https://github.com/o/r', pr: 49 })
  assert.deepEqual(githubLink('https://github.com/o/r/pull/49/files'), { repo: 'o/r', url: 'https://github.com/o/r', pr: 49 })
  assert.throws(() => githubLink('https://github.com/o/r/issues/49'))
  assert.throws(() => githubLink('https://github.com/o/r/pull/abc'))
})

test('React Navigation 화면 목록을 코드에서 읽고, 검사 사본에만 주소 연결을 넣는다', t => {
  const dir = nativeApp(t)
  const found = discover(dir)
  assert.deepEqual(found.screens.map(s => [s.path, s.source]), [['/dqa-screen/Login', 'src/screens/Login.jsx'], ['/dqa-screen/Room', 'src/screens/Room.jsx']])
  assert.deepEqual(found.navigation.screens.find(s => s.name === 'Room').params, { roomId: 'r1' })
  assert.deepEqual(found.demo_env, { EXPO_PUBLIC_DEMO: '1' })
  const before = fs.readFileSync(path.join(dir, 'App.jsx'), 'utf8')
  assert.deepEqual(applyShim(dir), { file: 'App.jsx', screens: 2 })
  const after = fs.readFileSync(path.join(dir, 'App.jsx'), 'utf8')
  assert.match(after, /^'use strict';\nimport \{ dqaLinking as __dqaLinking \} from '\.\/dqa-screen-linking';/)
  assert.match(after, /<NavigationContainer linking=\{__dqaLinking\}>/)
  assert.notEqual(before, after)
  assert.match(fs.readFileSync(path.join(dir, 'dqa-screen-linking.js'), 'utf8'), /"Room":\{"roomId":"r1"\}/)
  assert.deepEqual(applyShim(dir), { file: 'App.jsx', screens: 2 }) // 두 번 넣지 않는다
  assert.equal(fs.readFileSync(path.join(dir, 'App.jsx'), 'utf8'), after)
})

test('이미 linking이 있는 앱은 건드리지 않고 직접 주소를 받는다', t => {
  const dir = nativeApp(t, true)
  const nav = discoverNavigation(dir, [{ file: 'App.jsx', text: fs.readFileSync(path.join(dir, 'App.jsx'), 'utf8') }])
  assert.equal(nav.screens.length, 0)
  assert.equal(applyShim(dir), null)
  assert.deepEqual(demoEnv([{ text: 'process.env.VITE_DEMO_MODE && process.env.SECRET_DEMO' }]), { VITE_DEMO_MODE: '1' })
})

test('번호로 시작하는 시안 이름은 같은 번호를 단 화면과 짝짓는다', () => {
  const frame = (id, name) => ({ key: 'library', id, name, width: 390 })
  const screens = [
    { id: 'a', path: '/dqa-screen/Start', title: '로그인', labels: ['01', '로그인'] },
    { id: 'b', path: '/dqa-screen/Login', title: '기존 계정 로그인', labels: ['01.1', '기존 계정 로그인'] },
    { id: 'c', path: '/dqa-screen/Home', title: '홈', labels: ['02, 08', '홈, 앨범 목록'] }
  ]
  const result = matchScreens([frame('x', '01 로그인'), frame('y', '01.1 기존 계정 로그인'), frame('z', '08 앨범 목록')], screens)
  assert.deepEqual(result.pairs.map(row => row.screen.path), ['/dqa-screen/Start', '/dqa-screen/Login', '/dqa-screen/Home'])
})

test('PR 검사는 바뀐 화면만 저장한 시안과 비교하고, 범위 밖 시안은 빼며 PR을 올리지 않는다', async t => {
  t.after(() => fs.rmSync(designs, { recursive: true, force: true }))
  const spec = name => ({ frame: { id: 'frame', name, w: 390, h: 844 }, base: '390x844', tokens: {}, nodes: [], source: 'claude-artifact' })
  const home = library.save({ name: 'Home', spec: spec('Home'), pngB64: png, group: 'artifact', source: 'claude-artifact' }).name
  const about = library.save({ name: 'About', spec: spec('About'), pngB64: png, group: 'artifact', source: 'claude-artifact' }).name
  assert.deepEqual(libraryInventory([home, about]).frames.map(f => [f.name, f.width]), [['Home', 390], ['About', 390]])
  assert.throws(() => libraryInventory(['없는-시안']))

  const id = 'repair-' + randomUUID()
  const dir = path.join(RUNS, id)
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(checkoutPath(id), { recursive: true, force: true }) })
  writeJSON(path.join(dir, 'linked-review.json'), { run_id: id, state: 'queued', mode: 'inspect', github_url: 'https://github.com/o/r/pull/7',
    designs: [home, about], design_label: 'Claude 아티팩트', app_dir: '', mappings: {}, publish: false })
  const sha = 'b'.repeat(40)
  const result = await run(id, {
    githubStatus: async () => ({ repo: 'o/r', url: 'https://github.com/o/r', branch: 'main', can_publish: false, pr: 7,
      pull: { number: 7, title: 'About 화면', state: 'OPEN', sha, files: ['about.html', 'README.md'] } }),
    clone: async (_, dest) => {
      fs.mkdirSync(dest)
      fs.writeFileSync(path.join(dest, 'index.html'), html('Home'))
      fs.writeFileSync(path.join(dest, 'about.html'), html('About'))
      return sha
    },
    publish: async () => assert.fail('PR 검사가 PR 게시로 넘어갔다')
  })
  assert.ok(['inspected', 'clean'].includes(result.state), JSON.stringify(result))
  assert.deepEqual(result.linked.map(row => row.path), ['/about.html'])
  assert.deepEqual(result.skipped_frames, ['Home'])
  assert.deepEqual(result.missing, [])
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')))
  assert.equal(manifest.status, 'done')
  assert.equal(Object.keys(manifest.design).length, 1)
})
