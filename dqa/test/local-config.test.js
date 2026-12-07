// 이 컴퓨터만의 설정(config/local.json, 환경 변수)이 저장소 공통 값을 덮는다. 웹 화면의 검사 환경 확인도 이 값을 쓴다
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mergeConfig } = require('../core/util')

const base = () => ({ ollama: { url: 'http://127.0.0.1:18434', model: 'gemma4:e4b-16k', max_calls: 6 }, serve: { port: 8792 } })

test('config/local.json의 ollama는 주소와 모델만 바꾸고 나머지 값은 둔다', () => {
  const cfg = mergeConfig(base(), { ollama: { url: 'http://127.0.0.1:11434', model: 'qwen3.5:4b' } }, {})
  assert.deepEqual(cfg.ollama, { url: 'http://127.0.0.1:11434', model: 'qwen3.5:4b', max_calls: 6 })
  assert.equal(cfg.ollama_from, 'config/local.json')
  assert.equal(cfg.serve.port, 8792)
})

test('환경 변수가 가장 우선이고, 아무것도 없으면 공통 값을 쓴다', () => {
  const cfg = mergeConfig(base(), { ollama: { url: 'http://127.0.0.1:11434' } }, { DQA_OLLAMA_URL: 'http://127.0.0.1:11500', DQA_OLLAMA_MODEL: 'm' })
  assert.equal(cfg.ollama.url, 'http://127.0.0.1:11500')
  assert.equal(cfg.ollama.model, 'm')
  assert.equal(cfg.ollama_from, 'DQA_OLLAMA_URL')
  const plain = mergeConfig(base(), {}, {})
  assert.equal(plain.ollama.url, 'http://127.0.0.1:18434')
  assert.equal(plain.ollama_from, 'config/default.json')
})
