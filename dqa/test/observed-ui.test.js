const { test } = require('node:test')
const assert = require('node:assert/strict')
const { compareUI } = require('../diff/observed-ui')

test('paired screen observations track added, missing and restyled elements without a recipe assertion', () => {
  const row = (label, tag, color) => ({ label, tag, style: { color } })
  const side = rows => [{ recipe: { id: 'screen' }, res: [{ ok: true, w: 375, h: 812, observed_ui: rows }] }]
  const before = side([row('Guide', 'svg', 'black'), row('Other', 'div', 'red'), row('Same', 'div', 'black')])
  const after = side([row('Guide', 'div', 'blue'), row('New', 'div', 'black'), row('Same', 'div', 'black')])
  assert.deepEqual(compareUI(before, after).map(({ label, before, after }) => [label, before.length, after.length]), [
    ['Guide', 1, 1], ['Other', 1, 0], ['New', 0, 1]
  ])
})
