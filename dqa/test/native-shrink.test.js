// R2 잘림 중 adjustsFontSizeToFit 글자(기기에서는 글자를 줄여 맞춤)는 웹 화면의 말줄임이라 결함에서 뺀다
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { filterNativeShrink, shrinkTexts } = require('../core/native-shrink')

const SRC = `export default function Room ({ room }) {
  return (
    <View>
      <Text style={styles.code} adjustsFontSizeToFit numberOfLines={1}>{room.invite_code}</Text>
      <Text style={styles.title} numberOfLines={1}>{room.name}</Text>
    </View>
  )
}
const styles = StyleSheet.create({
  code: { fontSize: 56, fontWeight: '900', lineHeight: 62 },
  title: { fontSize: 20 },
})
`
const r2 = (id, fontSize, whiteSpace = 'nowrap') => ({ id, rule: 'R2', screen: 's', screen_title: '방 대기', labels: ['3ZHH-QJVR'], elements: [{ style: { fontSize: `${fontSize}px`, whiteSpace } }] })

test('styles 참조와 인라인 fontSize에서 adjustsFontSizeToFit 글자 크기를 읽는다', () => {
  assert.deepEqual(shrinkTexts(SRC), [{ line: 4, fontSize: 56, style: 'code' }])
  assert.deepEqual(shrinkTexts('<Text style={{ fontSize: 30 }} adjustsFontSizeToFit numberOfLines={1}>x</Text>'), [{ line: 1, fontSize: 30 }])
  assert.deepEqual(shrinkTexts('<Text style={styles.code} adjustsFontSizeToFit={false}>x</Text>'), [])
})

test('같은 글자 크기의 한 줄 R2만 빼고, 다른 크기·여러 줄·다른 규칙은 남긴다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dqa-shrink-'))
  fs.mkdirSync(path.join(dir, 'src/screens'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src/screens/RoomScreen.jsx'), SRC)
  const defects = [r2('a', 56), r2('b', 20), r2('c', 56, 'normal'), { id: 'd', rule: 'A2', labels: [] }]
  const { kept, shrunk } = filterNativeShrink(defects, dir)
  assert.deepEqual(kept.map((d) => d.id), ['b', 'c', 'd'])
  assert.deepEqual(shrunk.map((s) => [s.id, s.source.file, s.source.line]), [['a', path.join('src', 'screens', 'RoomScreen.jsx'), 4]])
  assert.deepEqual(filterNativeShrink(defects, path.join(dir, 'none')).kept.length, 4, '소스가 없으면 그대로')
})
