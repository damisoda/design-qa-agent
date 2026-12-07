// 검사 환경이 막은 데이터 요청 때문에 수정 전부터 실패한 사용자 흐름(J1)은 고치지 않고 넘긴다
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { environmentBlocked, blockedApiCalls } = require('../recipes/journeys')

test('막힌 요청 중 데이터 요청(fetch, xhr, websocket)만 경로까지 남긴다', () => {
  const out = blockedApiCalls([
    { url: 'http://10.0.2.2:8000/geo/search?q=%EC%84%9C%EA%B0%95', type: 'fetch' },
    { url: 'http://10.0.2.2:8000/geo/search?q=other', type: 'fetch' },
    { url: 'https://fonts.example.com/a.woff2', type: 'font' },
    { url: 'wss://push.example.com/socket', type: 'websocket' }
  ])
  assert.deepEqual(out, ['http://10.0.2.2:8000/geo/search', 'wss://push.example.com/socket'])
})

test('실패한 흐름이 데이터 요청을 막혔으면 환경 탓으로 보고, 막힌 요청이 없거나 통과한 흐름은 고칠 대상으로 둔다', () => {
  const d = { kind: 'journey', rule: 'J1', screen: 'cbh/report_address', journey: { id: 'search-park-address' } }
  const row = { id: 'search-park-address', screen: 'cbh/report_address', size: '390x844', ok: false, blocked: ['http://10.0.2.2:8000/geo/search'] }
  assert.deepEqual(environmentBlocked(d, [row]), { scenario: 'search-park-address', size: '390x844', blocked: ['http://10.0.2.2:8000/geo/search'], unserved: [] })
  // 같은 출처 요청이 정적 서버의 대체 페이지나 404로 돌아온 경우도 환경 탓이다
  assert.deepEqual(environmentBlocked(d, [{ ...row, blocked: [], unserved: ['http://127.0.0.1:8792/api/geo/search'] }]).unserved, ['http://127.0.0.1:8792/api/geo/search'])
  assert.equal(environmentBlocked(d, [{ ...row, blocked: [] }]), null)
  assert.equal(environmentBlocked(d, [{ ...row, ok: true }]), null)
  assert.equal(environmentBlocked({ ...d, kind: undefined, rule: 'A2' }, [row]), null)
  assert.equal(environmentBlocked({ ...d, screen: 'cbh/report' }, [row]), null)
})
