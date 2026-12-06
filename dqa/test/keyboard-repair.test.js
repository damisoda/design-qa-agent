// K2 수정: 규칙 수정안(구조), 처리 코드 판정 강화, 원인 후보 순서, 수정 검증 재판정
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { keyboardStructuralEdits, keyboardSourceWindows } = require('../code/keyboard-context')
const { handlingIn, rankKeyboardCauses, keyboardRecheck } = require('../interact/keyboard')
const { applyRanges, ast } = require('../fix/source-edit')

function project (t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-kbfix-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text) }
  return root
}
const k2 = (file, code, labels = ['이메일', '비밀번호']) => ({ id: 'k', rule: 'K2', labels, diag: [{ code }], causes: { candidates: [{ file, line: 1 }] } })
const apply = (root, p) => { const text = fs.readFileSync(path.join(root, p.file), 'utf8'); const out = applyRanges(text, p.edits); ast(out); return out }

const ABSOLUTE = `import { SafeAreaView, View, TextInput, Pressable, Text, StyleSheet } from 'react-native'
export default function Auth ({ busy }) {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.body}>
        <TextInput accessibilityLabel="이메일" style={[styles.input, styles.email]} />
        <TextInput accessibilityLabel="비밀번호" style={[styles.input, styles.password]} />
        <Pressable style={[styles.submit, busy && styles.busy]}><Text>가입하기</Text></Pressable>
        <View style={styles.row}><Text>이미 계정이 있어요</Text></View>
      </View>
    </SafeAreaView>
  )
}
const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { flex: 1, position: 'relative' },
  input: { position: 'absolute', left: 16, right: 16, height: 46 },
  email: { top: 430 },
  password: { top: 486 },
  submit: { position: 'absolute', top: 575, height: 50 },
  busy: { opacity: 0.5 },
  row: { position: 'absolute', top: 643 }
})
`

test('K2 규칙 수정: 절대 위치 화면은 입력칸을 품은 flex 틀을 ScrollView로 감싸고 맨 아래 요소 높이를 최소 높이로 준다', (t) => {
  const root = project(t, { 'src/Auth.tsx': ABSOLUTE })
  const [p] = keyboardStructuralEdits(k2('src/Auth.tsx', 'keyboard_avoid_fails'), { srcRoot: root, srcDir: 'src' })
  assert.ok(p)
  const out = apply(root, p)
  assert.match(out, /import \{ SafeAreaView, View, TextInput, Pressable, Text, StyleSheet, ScrollView \} from 'react-native'/)
  assert.match(out, /<SafeAreaView style=\{styles.safe\}>\n {6}<ScrollView style=\{\{ flex: 1 \}\} contentContainerStyle=\{\{ flexGrow: 1, minHeight: 691 \}\} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"><View style=\{styles.body\}>/)
  assert.match(out, /<\/View><\/ScrollView>\n {4}<\/SafeAreaView>/)
  assert.equal(handlingIn(out), 'automaticallyAdjustKeyboardInsets')
})

test('K2 규칙 수정: 줄이면 피할 수 있는 화면은 가장 바깥 flex 틀을 behavior가 있는 KeyboardAvoidingView로 감싼다', (t) => {
  const root = project(t, { 'src/Auth.tsx': ABSOLUTE })
  const [p] = keyboardStructuralEdits(k2('src/Auth.tsx', 'keyboard_no_avoid'), { srcRoot: root, srcDir: 'src' })
  const out = apply(root, p)
  assert.match(out, /StyleSheet, KeyboardAvoidingView, Platform \} from 'react-native'/)
  assert.match(out, /\(\n {4}<KeyboardAvoidingView behavior=\{Platform.OS === 'ios' \? 'padding' : undefined\} style=\{\{ flex: 1 \}\}><SafeAreaView/)
  assert.equal(handlingIn(out), 'KeyboardAvoidingView')
})

test('K2 규칙 수정: 입력칸이 이미 ScrollView 안이면 그 스크롤 상자에 automaticallyAdjustKeyboardInsets만 켠다', (t) => {
  const root = project(t, { 'src/Edit.jsx': `import { ScrollView, TextInput, View } from 'react-native'
export default () => (
  <View style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <TextInput placeholder="제목" />
    </ScrollView>
  </View>
)
` })
  const [p] = keyboardStructuralEdits(k2('src/Edit.jsx', 'keyboard_no_avoid', ['제목']), { srcRoot: root, srcDir: 'src' })
  const out = apply(root, p)
  assert.match(out, /<ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle/)
  assert.equal(p.edits.length, 1)
})

test('K2 규칙 수정: 입력칸이나 react-native import를 못 찾거나 틀 스타일을 못 읽으면 만들지 않는다', (t) => {
  const root = project(t, {
    'src/NoInput.jsx': "import { View } from 'react-native'\nexport default () => <View style={{ flex: 1 }} />\n",
    'src/Dynamic.jsx': "import { View, TextInput } from 'react-native'\nexport default ({ s }) => <View style={s}><TextInput placeholder=\"이메일\" /></View>\n"
  })
  assert.deepEqual(keyboardStructuralEdits(k2('src/NoInput.jsx', 'keyboard_no_avoid'), { srcRoot: root, srcDir: 'src' }), [])
  assert.deepEqual(keyboardStructuralEdits(k2('src/Dynamic.jsx', 'keyboard_no_avoid'), { srcRoot: root, srcDir: 'src' }), [])
  assert.deepEqual(keyboardStructuralEdits({ ...k2('src/Dynamic.jsx', 'x'), rule: 'R4' }, { srcRoot: root, srcDir: 'src' }), [])
})

test('K2 모델 소스 창: import 줄, 입력칸을 품은 틀, 입력칸 줄을 읽게 한다', (t) => {
  const root = project(t, { 'src/Auth.tsx': ABSOLUTE })
  const windows = keyboardSourceWindows(k2('src/Auth.tsx', 'keyboard_avoid_fails'), { srcRoot: root, srcDir: 'src' })
  assert.deepEqual(windows, [{ file: 'src/Auth.tsx', start: 1, end: 14 }])
})

test('처리 코드 판정: 주석, import만, behavior 없는 KeyboardAvoidingView는 처리로 보지 않는다', () => {
  assert.equal(handlingIn("import { KeyboardAvoidingView } from 'react-native'\n// <KeyboardAvoidingView behavior=\"padding\">\n"), null)
  assert.equal(handlingIn('/* automaticallyAdjustKeyboardInsets */ <View />'), null)
  assert.equal(handlingIn('<KeyboardAvoidingView style={{ flex: 1 }}>'), null)
  assert.equal(handlingIn("<KeyboardAvoidingView\n  behavior={Platform.OS === 'ios' ? 'padding' : 'height'}\n>"), 'KeyboardAvoidingView')
  assert.equal(handlingIn('<ScrollView automaticallyAdjustKeyboardInsets={true}>'), 'automaticallyAdjustKeyboardInsets')
  assert.equal(handlingIn('<ScrollView automaticallyAdjustKeyboardInsets={false}>'), null)
  assert.equal(handlingIn("Keyboard.addListener('keyboardWillShow', fn)"), 'keyboardWillShow')
  assert.equal(handlingIn("const u = 'https://example.com'\n<KeyboardStickyView />"), 'KeyboardStickyView')
})

test('K2 원인 후보: 입력칸을 그리는 화면 파일을 앞에 두고 입력칸 없는 테마 파일은 뺀다', (t) => {
  const root = project(t, { 'src/screens/Auth.tsx': '<TextInput />', 'src/theme/tabBar.ts': 'export const x = 1', 'src/screens/Other.tsx': '<View />' })
  const d = { rule: 'K2', causes: { candidates: [{ file: 'src/theme/tabBar.ts' }, { file: 'src/screens/Other.tsx' }, { file: 'src/screens/Auth.tsx' }] } }
  rankKeyboardCauses([d], root)
  assert.deepEqual(d.causes.candidates.map((c) => c.file), ['src/screens/Auth.tsx', 'src/screens/Other.tsx'])
})

test('수정 검증 재판정: 고친 사본에 처리 코드가 생기고 줄인 화면에서 풀리면 K2를 빼고, 처리만 넣어 줄여도 가리면 남긴다', (t) => {
  const root = project(t, { 'src/A.tsx': "<ScrollView automaticallyAdjustKeyboardInsets>", 'src/B.tsx': '<View />' })
  const rows = [
    { id: 'a', rule: 'K2', diag: [{ code: 'keyboard_no_avoid' }] },
    { id: 'b', rule: 'K2', diag: [{ code: 'keyboard_no_avoid' }] },
    { id: 'c', rule: 'K2', diag: [{ code: 'keyboard_avoid_fails' }] },
    { id: 'r', rule: 'R1', diag: [] }
  ]
  rows.failed = 0; rows.measurements = ['m']
  const out = keyboardRecheck(rows, { root, causes: { a: ['src/A.tsx'], b: ['src/B.tsx'], c: ['src/A.tsx'] } })
  assert.deepEqual(out.map((r) => r.id), ['b', 'c', 'r'])
  assert.deepEqual(out.measurements, ['m'])
  assert.equal(keyboardRecheck(rows, null), rows)
})

test('모델 rn_keyboard 행동: 고른 방법으로 구조 수정을 만들고, 맞지 않는 방법이면 이유를 돌려준다', (t) => {
  const { keyboardEdit } = require('../code/keyboard-context')
  const root = project(t, { 'src/Auth.tsx': ABSOLUTE })
  const d = k2('src/Auth.tsx', 'keyboard_avoid_fails')
  const wrap = keyboardEdit(d, { srcRoot: root, srcDir: 'src' }, { mode: 'scroll_wrap', file: 'src/Auth.tsx' })
  assert.equal(wrap.proposal.mode, 'scroll_wrap')
  assert.match(apply(root, wrap.proposal), /minHeight: 691/)
  const kav = keyboardEdit(d, { srcRoot: root, srcDir: 'src' }, { mode: 'avoiding_view', file: 'src/Auth.tsx' })
  assert.match(apply(root, kav.proposal), /<KeyboardAvoidingView behavior=/)
  assert.match(keyboardEdit(d, { srcRoot: root, srcDir: 'src' }, { mode: 'scroll_insets', file: 'src/Auth.tsx' }).reason, /ScrollView/)
  assert.match(keyboardEdit(d, { srcRoot: root, srcDir: 'src' }, { mode: 'magic' }).reason, /scroll_insets/)
  assert.match(keyboardEdit(d, { srcRoot: root, srcDir: 'src' }, { mode: 'scroll_wrap', file: 'src/theme.ts' }).reason, /찾지 못했다/)
})

test('rn_keyboard는 K2 결함에만 행동 목록에 나온다', () => {
  const { actionSchema } = require('../fix/agent')
  assert.ok(actionSchema({ rule: 'K2' }, [], false, false, 0).properties.action.enum.includes('rn_keyboard'))
  assert.ok(!actionSchema({ rule: 'R1' }, [], false, false, 0).properties.action.enum.includes('rn_keyboard'))
})

test('모델 줄 편집: 앞 공백을 빠뜨린 교체 줄에 원래 들여쓰기를 붙이고, 직접 준 들여쓰기는 둔다', () => {
  const { keepIndent } = require('../fix/source-edit')
  assert.equal(keepIndent(['              placeholderTextColor="#909090"'], 'placeholderTextColor="#666666"'), '              placeholderTextColor="#666666"')
  assert.equal(keepIndent(['    a()', '    b()'], 'a2()\n      c()\nd()'), '    a2()\n      c()\n    d()')
  assert.equal(keepIndent(['const x = 1'], 'const x = 2'), 'const x = 2')
})
