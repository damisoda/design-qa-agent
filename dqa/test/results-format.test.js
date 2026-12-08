// 결과 화면 값 표시: 대비는 100배 정수로 기록되므로(contrast_x100, placeholder_contrast_x100) "1.51:1"로 보인다
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const ctx = { window: {} }
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui/results.js'), 'utf8'), ctx)
const { fmt } = ctx.window.DqaResults

test('글자 대비와 안내 글자 대비는 비율로, 나머지 단위는 그대로 보인다', () => {
  assert.equal(fmt('contrast_x100', 312), '3.12:1')
  assert.equal(fmt('placeholder_contrast_x100', 151), '1.51:1')
  assert.equal(fmt('lines', 2), '2줄')
  assert.equal(fmt('contrast_x100', null), '—')
})
