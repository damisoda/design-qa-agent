// A2 색 구조 수정(rn_color): 측정색을 정하는 소스 자리 추적, 같은 색조의 가장 가까운 통과 색, 토큰은 지역 값으로
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { colorEdit, colorRepairText, nearestCompliant, ratio, parseColor } = require('../code/color-context')
const { actionSchema } = require('../fix/agent')
const { applyRanges, ast } = require('../fix/source-edit')

function project (t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-color-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text) }
  return root
}
const a2 = (label, fg, bg, file, { metric = 'contrast_x100', value = 295 } = {}) => ({
  id: 'a', rule: 'A2', labels: [label],
  elements: [{ label, style: { color: `rgb(${fg})`, backgroundColor: 'rgba(0, 0, 0, 0)' } }],
  evidence: [{ metric, value, threshold: 450, text: bg ? `글자 대비 ${value / 100}:1로 기준(4.5:1) 미만(글자 rgb(${fg}), 배경 rgb(${bg}))` : `placeholder 대비 (글자 rgb(${fg}))` }],
  causes: { candidates: file ? [{ file, line: 1 }] : [] }
})
const apply = (root, p) => { const text = fs.readFileSync(path.join(root, p.file), 'utf8'); const out = applyRanges(text, p.edits); ast(out); return out }

const TOKENS = `export const color = {
  brand: '#328E6E',
  guardian: '#67AE6E',
  figmaGray: '#909090',
}
`
const AUTH = `import { View, Text, TextInput, Pressable, StyleSheet } from 'react-native'
import { color } from '../theme/tokens'
export default function Auth ({ step, role }) {
  return (
    <View style={styles.body}>
      <SeparatorLabel label={step === 'signup' ? '이메일 주소로 가입해 주세요' : '로그인해 주세요'} />
      <TextInput placeholder="이메일 주소" placeholderTextColor="#909090" style={styles.input} />
      <Pressable style={({ pressed }) => [styles.submit, { backgroundColor: role === 'guardian' ? color.guardian : color.brand }]}>
        <Text style={styles.submitText}>{step === 'signup' ? '가입하고 시작하기' : '로그인'} 〉</Text>
      </Pressable>
    </View>
  )
}
function SeparatorLabel ({ label }) {
  return <View style={styles.row}><Text style={styles.separatorText}>{label}</Text></View>
}
const styles = StyleSheet.create({
  body: { flex: 1, backgroundColor: '#ECFAE5' },
  row: { height: 22 },
  separatorText: { fontSize: 15, color: '#909090' },
  input: { height: 46, color: '#525253' },
  submit: { height: 50 },
  submitText: { fontSize: 17, color: '#FFFFFF' },
})
`

test('WCAG 대비 계산과 같은 색조의 가장 가까운 통과 색', () => {
  assert.equal(ratio([255, 255, 255], [0, 0, 0]).toFixed(1), '21.0')
  assert.equal(ratio([144, 144, 144], [236, 250, 229]).toFixed(2), '2.95')
  const next = nearestCompliant([103, 174, 110], [255, 255, 255], 4.65)
  assert.ok(ratio(next, [255, 255, 255]) >= 4.65)
  assert.ok(next[1] > next[0] && next[1] > next[2], '초록 색조를 유지한다')
  assert.deepEqual(parseColor('#fff').rgb, [255, 255, 255])
  assert.equal(parseColor('rgba(255,255,255,0.9)').a, 0.9)
})

test('컴포넌트로 넘긴 라벨은 그 컴포넌트가 쓰는 StyleSheet 키의 글자색을 바꾼다', (t) => {
  const root = project(t, { 'src/theme/tokens.ts': TOKENS, 'src/screens/Auth.tsx': AUTH })
  const made = colorEdit(a2('이메일 주소로 가입해 주세요', '144, 144, 144', '236, 250, 229', 'src/screens/Auth.tsx'), { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(made.proposal, made.reason)
  assert.equal(made.proposal.mode, 'text')
  const out = apply(root, made.proposal)
  const value = out.match(/separatorText: \{ fontSize: 15, color: '(#[0-9A-F]{6})' \}/)[1]
  assert.ok(ratio(parseColor(value).rgb, [236, 250, 229]) >= 4.5)
  assert.match(out, /placeholderTextColor="#909090"/, '같은 색의 다른 자리는 건드리지 않는다')
})

test('흰 글자가 색 있는 버튼 위에 있으면 버튼 배경의 조건 갈래만 지역 값으로 바꾸고 토큰 파일은 둔다', (t) => {
  const root = project(t, { 'src/theme/tokens.ts': TOKENS, 'src/screens/Auth.tsx': AUTH })
  const made = colorEdit(a2('가입하고 시작하기 〉', '255, 255, 255', '103, 174, 110', null, { value: 267 }), { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(made.proposal, made.reason)
  assert.equal(made.proposal.mode, 'background')
  assert.equal(made.proposal.token, 'color.guardian')
  const out = apply(root, made.proposal)
  assert.match(out, /role === 'guardian' \? '#[0-9A-F]{6}' : color\.brand/)
  assert.equal(fs.readFileSync(path.join(root, 'src/theme/tokens.ts'), 'utf8'), TOKENS)
  assert.equal(made.proposal.edits.every(e => !/theme/.test(e.file)), true)
})

test('placeholder 대비는 그 입력칸의 placeholderTextColor만 바꾼다', (t) => {
  const root = project(t, { 'src/theme/tokens.ts': TOKENS, 'src/screens/Auth.tsx': AUTH })
  const made = colorEdit(a2('이메일 주소', '144, 144, 144', null, 'src/screens/Auth.tsx', { metric: 'placeholder_contrast_x100', value: 317 }), { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(made.proposal, made.reason)
  const out = apply(root, made.proposal)
  assert.match(out, /placeholderTextColor="#[0-9A-F]{6}"/)
  assert.doesNotMatch(out, /placeholderTextColor="#909090"/)
  assert.match(out, /separatorText: \{ fontSize: 15, color: '#909090' \}/)
})

test('다른 파일 컴포넌트와 지역 상수를 따라간다', (t) => {
  const root = project(t, {
    'src/theme/tokens.ts': TOKENS,
    'src/components/Metric.tsx': `import { View, Text, StyleSheet } from 'react-native'
import { color } from '../theme/tokens'
export function Metric ({ label }) { return <View><Text style={styles.label}>{label}</Text></View> }
const styles = StyleSheet.create({ label: { fontSize: 11, color: color.figmaGray } })
`,
    'src/components/Tabs.tsx': `import { Text } from 'react-native'
import { color } from '../theme/tokens'
export function Tabs ({ guardian }) {
  const accent = guardian ? color.guardian : color.brand
  return [{ label: '홈' }].map(i => <Text key={i.label} style={{ color: accent }}>{i.label}</Text>)
}
`,
    'src/screens/Walk.tsx': `import { View } from 'react-native'
import { Metric } from '../components/Metric'
export default function Walk () { return <View><Metric label="산책한 시간" /></View> }
`
  })
  const metric = colorEdit(a2('산책한 시간', '144, 144, 144', '255, 255, 255', 'src/screens/Walk.tsx', { value: 319 }), { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(metric.proposal, metric.reason)
  assert.equal(metric.proposal.file, 'src/components/Metric.tsx')
  assert.match(apply(root, metric.proposal), /label: \{ fontSize: 11, color: '#[0-9A-F]{6}' \}/)
  const tab = colorEdit(a2('홈', '103, 174, 110', '255, 255, 255', 'src/components/Tabs.tsx', { value: 267 }), { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(tab.proposal, tab.reason)
  assert.match(apply(root, tab.proposal), /guardian \? '#[0-9A-F]{6}' : color\.brand/)
})

test('소스에 라벨이 접근성 라벨로만 있으면(그림 안 글자) 수정하지 않고 이유를 돌려준다', (t) => {
  const root = project(t, { 'src/components/Logo.tsx': `export default function Logo () { return <Wordmark accessibilityLabel="돌아오길 보호자 안심 모드" /> }\n` })
  const made = colorEdit(a2('보호자 안심 모드', '142, 142, 147', '255, 255, 255', 'src/components/Logo.tsx', { value: 326 }), { srcRoot: root, srcDir: 'src' }, {})
  assert.equal(made.proposal, undefined)
  assert.match(made.reason, /결정이 필요/)
})

test('rn_color는 A2에서만 고를 수 있고 단서에 측정값과 권장 value가 있다', () => {
  const d = a2('가입하고 시작하기 〉', '255, 255, 255', '103, 174, 110', null, { value: 267 })
  assert.ok(actionSchema(d, [], false, false, 0).properties.action.enum.includes('rn_color'))
  assert.ok(!actionSchema({ ...d, rule: 'K2' }, [], false, false, 0).properties.action.enum.includes('rn_color'))
  const hint = colorRepairText(d)
  assert.match(hint, /2\.67:1/)
  assert.match(hint, /Suggested: "background"/)
})

test('placeholder 대비는 입력칸을 감싼 요소의 실제 배경색으로 계산한다', (t) => {
  const root = project(t, { 'src/screens/Search.tsx': `import { View, TextInput, StyleSheet } from 'react-native'
export default function Search () {
  return <View style={styles.field}><TextInput placeholder="주소 검색" placeholderTextColor="#9A9A9B" style={styles.input} /></View>
}
const styles = StyleSheet.create({ field: { height: 30, backgroundColor: '#F8F8F8' }, input: { flex: 1, color: '#525253' } })
` })
  const made = colorEdit(a2('주소 검색', '154, 154, 155', null, 'src/screens/Search.tsx', { metric: 'placeholder_contrast_x100', value: 280 }), { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(made.proposal, made.reason)
  const value = apply(root, made.proposal).match(/placeholderTextColor="(#[0-9A-F]{6})"/)[1]
  assert.ok(ratio(parseColor(value).rgb, [248, 248, 248]) >= 4.5, `${value}는 #F8F8F8 위에서도 기준을 넘어야 한다`)
  assert.match(made.proposal.why, /입력칸 배경 #F8F8F8/)
})

test('라벨이 배열 데이터에 있고 색이 컴포넌트 속성으로 넘어오면 넘기는 자리마다 수정안을 만들고 시험한 것은 건너뛴다', (t) => {
  const root = project(t, {
    'src/theme/tokens.ts': `export const g = { primary: '#67AE6E', gray: '#909090' }\n`,
    'src/components/Flow.tsx': `import { Text } from 'react-native'
import { g } from '../theme/tokens'
const items = [{ label: '홈' }, { label: '알림' }]
export default function Flow () { return items.map(i => <Text key={i.label} style={{ color: g.primary }}>{i.label}</Text>) }
`,
    'src/components/GuardianBar.tsx': `import { Text } from 'react-native'
import { g } from '../theme/tokens'
const tabs = [{ label: '홈' }, { label: '알림' }]
function Item ({ label, focused, accent }) {
  const tint = focused ? accent : g.gray
  return <Text style={{ color: tint }}>{label}</Text>
}
export function Bar () { return tabs.map(t => <Item key={t.label} {...t} focused accent={g.primary} />) }
`
  })
  const d = { ...a2('홈', '103, 174, 110', '255, 255, 255', null, { value: 267 }), labels: ['홈', '알림'] }
  const { colorProposals, proposalKey } = require('../code/color-context')
  const all = colorProposals(d, { srcRoot: root, srcDir: 'src' }, {}).proposals
  assert.ok(all.some(p => p.file === 'src/components/GuardianBar.tsx' && p.token === 'g.primary'), JSON.stringify(all.map(p => p.file)))
  const first = colorEdit(d, { srcRoot: root, srcDir: 'src' }, {})
  const second = colorEdit(d, { srcRoot: root, srcDir: 'src' }, { skip: new Set([proposalKey(first.proposal)]) })
  assert.notEqual(proposalKey(second.proposal), proposalKey(first.proposal))
  const bar = all.find(p => p.file === 'src/components/GuardianBar.tsx')
  assert.match(apply(root, bar), /accent=\{'#[0-9A-F]{6}'\}/)
})

test('탭 내비게이터의 tabBarActiveTintColor도 글자색 자리로 본다', (t) => {
  const root = project(t, {
    'src/theme/tokens.ts': `export const color = { brand: '#328E6E', caption: '#909090' }\n`,
    'src/navigation/Tabs.tsx': `import { color } from '../theme/tokens'
export default function Tabs () {
  return <Tab.Navigator screenOptions={{ tabBarActiveTintColor: color.brand, tabBarInactiveTintColor: color.caption }}>
    <Tab.Screen name="Walk" options={{ tabBarLabel: '산책하기' }} />
  </Tab.Navigator>
}
`
  })
  const made = colorEdit(a2('산책하기', '50, 142, 110', '255, 255, 255', null, { value: 420 }), { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(made.proposal, made.reason)
  assert.match(apply(root, made.proposal), /tabBarActiveTintColor: '#[0-9A-F]{6}'/)
})

test('한 결함에 색 쌍이 여럿이면(선택된 탭과 선택되지 않은 탭) 같은 컴포넌트의 두 자리를 한 번에 고친다', (t) => {
  const root = project(t, {
    'src/theme/tokens.ts': `export const g = { primary: '#67AE6E', gray: '#909090' }\n`,
    'src/components/Bar.tsx': `import { Text } from 'react-native'
import { g } from '../theme/tokens'
const tabs = [{ label: '홈' }, { label: '사전등록' }]
function Item ({ label, focused, accent }) {
  const tint = focused ? accent : g.gray
  return <Text style={{ color: tint }}>{label}</Text>
}
export function Bar () { return tabs.map(t => <Item key={t.label} {...t} focused={t.label === '홈'} accent={g.primary} />) }
`
  })
  const el = (label, rgb) => ({ label, style: { color: `rgb(${rgb})`, backgroundColor: 'rgba(0, 0, 0, 0)' } })
  const d = { id: 't', rule: 'A2', labels: ['홈', '사전등록'], elements: [el('홈', '103, 174, 110'), el('사전등록', '144, 144, 144')],
    evidence: [{ metric: 'contrast_x100', value: 267, threshold: 450, text: '글자 대비 2.67:1로 기준(4.5:1) 미만(글자 rgb(103, 174, 110), 배경 rgb(255, 255, 255))' },
      { metric: 'contrast_x100', value: 319, threshold: 450, text: '글자 대비 3.19:1로 기준(4.5:1) 미만(글자 rgb(144, 144, 144), 배경 rgb(255, 255, 255))' }],
    causes: { candidates: [] } }
  const made = colorEdit(d, { srcRoot: root, srcDir: 'src' }, {})
  assert.ok(made.proposal, made.reason)
  assert.equal(made.proposal.edits.length, 2)
  const out = apply(root, made.proposal)
  const [, active] = out.match(/accent=\{'(#[0-9A-F]{6})'\}/)
  const [, inactive] = out.match(/focused \? accent : '(#[0-9A-F]{6})'/)
  for (const v of [active, inactive]) assert.ok(ratio(parseColor(v).rgb, [255, 255, 255]) >= 4.5, v)
})

test('여러 화면을 묶은 결함은 화면마다 레시피 소스에 닿는 수정안을 골라 한 번에 고친다', (t) => {
  const root = project(t, {
    'src/theme/tokens.ts': `export const color = { guardian: '#67AE6E', gray: '#909090' }\n`,
    'src/navigation/HomeTabs.tsx': `import { color } from '../theme/tokens'
export default function HomeTabs () {
  return <Tab.Navigator screenOptions={{ tabBarActiveTintColor: color.guardian, tabBarInactiveTintColor: color.gray }}>
    <Tab.Screen name="Home" options={{ tabBarLabel: '홈' }} />
    <Tab.Screen name="Reg" options={{ tabBarLabel: '사전등록' }} />
  </Tab.Navigator>
}
`,
    'src/components/FlowBar.tsx': `import { Text, StyleSheet } from 'react-native'
import { color } from '../theme/tokens'
const items = [{ label: '홈' }, { label: '사전등록' }]
export default function FlowBar ({ active }) {
  const accent = color.guardian
  return items.map(i => <Text key={i.label} style={[styles.label, active === i.label && { color: accent }]}>{i.label}</Text>)
}
const styles = StyleSheet.create({ label: { fontSize: 10, color: color.gray } })
`,
    'src/screens/Report.tsx': `import FlowBar from '../components/FlowBar'
export default function Report () { return <FlowBar active="홈" /> }
`
  })
  const el = (label, rgb) => ({ label, style: { color: `rgb(${rgb})`, backgroundColor: 'rgba(0, 0, 0, 0)' } })
  const d = { id: 'home-A2-x', rule: 'A2', labels: ['홈', '사전등록'], elements: [el('홈', '103, 174, 110'), el('사전등록', '144, 144, 144')],
    evidence: [{ metric: 'contrast_x100', value: 267, threshold: 450, text: '글자 대비 2.67:1로 기준(4.5:1) 미만(글자 rgb(103, 174, 110), 배경 rgb(255, 255, 255))' },
      { metric: 'contrast_x100', value: 319, threshold: 450, text: '글자 대비 3.19:1로 기준(4.5:1) 미만(글자 rgb(144, 144, 144), 배경 rgb(255, 255, 255))' }],
    causes: { candidates: [] } }
  // 레시피 source_hints는 저장소 뿌리 기준(frontend/...)이어도 된다. Report.tsx는 FlowBar를 import한다
  const screenHints = { home: ['frontend/src/screens', 'frontend/src/navigation/HomeTabs.tsx'], report: ['frontend/src/screens/Report.tsx'] }
  const made = colorEdit(d, { srcRoot: root, srcDir: 'src', screenHints }, {})
  assert.ok(made.proposal, made.reason)
  assert.deepEqual([...new Set(made.proposal.edits.map(e => e.file))].sort(), ['src/components/FlowBar.tsx', 'src/navigation/HomeTabs.tsx'])
  assert.equal(made.proposal.edits.length, 4)
  // 화면 정보가 하나뿐이면 예전처럼 파일 하나 단위로 고친다
  const single = colorEdit(d, { srcRoot: root, srcDir: 'src', screenHints: { report: screenHints.report } }, {})
  assert.equal(new Set(single.proposal.edits.map(e => e.file)).size, 1)
})
