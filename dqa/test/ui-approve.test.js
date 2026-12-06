const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

// 승인 화면 스크립트를 브라우저 없이 읽어 패치 나누기만 확인한다
function load () {
  const window = { DqaResults: {} }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui/approve.js'), 'utf8'), { window })
  return window.DqaApprove
}

test('승인 화면: 묶음 패치를 파일별로 나눈다', () => {
  const patch = [
    'diff --git a/src/A.tsx b/src/A.tsx', 'index 1..2 100644', '--- a/src/A.tsx', '+++ b/src/A.tsx', '@@ -1,2 +1,2 @@', '-old', '+new',
    'diff --git a/src/B.tsx b/src/B.tsx', '--- a/src/B.tsx', '+++ b/src/B.tsx', '@@ -5 +5 @@', '-x', '+y'
  ].join('\n')
  const out = JSON.parse(JSON.stringify(load().splitPatch(patch)))
  assert.deepStrictEqual(Object.keys(out), ['src/A.tsx', 'src/B.tsx'])
  assert.deepStrictEqual(out['src/A.tsx'], ['@@ -1,2 +1,2 @@', '-old', '+new'])
  assert.deepStrictEqual(out['src/B.tsx'], ['@@ -5 +5 @@', '-x', '+y'])
})

test('승인 화면: 빈 패치는 빈 결과', () => {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(load().splitPatch(""))), {})
})
