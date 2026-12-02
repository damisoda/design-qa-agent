// An authorized Figma MCP client exports the design data. DQA consumes that
// snapshot without inheriting the client's Figma login or access token.
const fs = require('node:fs')
const path = require('node:path')
const { STATE, readJSON, writeJSON, sha1 } = require('../core/util')
const rest = require('./figma_rest')

const fileKey = /^[A-Za-z0-9]{1,128}$/
const nodeId = /^\d+:\d+$/
const pngHeader = '89504e470d0a1a0a'
const cache = () => process.env.DQA_FIGMA_MCP_DIR || path.join(STATE, 'figma-mcp')

function designLink (input) {
  const link = rest.designLink(input)
  if (!link.key) return link
  const node = new URL(input).searchParams.get('node-id')?.replace('-', ':')
  return nodeId.test(node || '')
    ? { ...link, node, url: link.url + '?node-id=' + node.replace(':', '-') }
    : link
}

function importSnapshot (input) {
  const { key, name, frames, scope = 'selection' } = input || {}
  if (typeof key !== 'string' || !fileKey.test(key) || !Array.isArray(frames) || !frames.length || frames.length > 20) {
    throw Error('Figma MCP에서 가져온 파일 키와 화면 1~20개를 지정해 주세요.')
  }
  if (!['file', 'selection'].includes(scope)) throw Error('Figma MCP 가져오기 범위가 올바르지 않습니다.')
  const ids = new Set()
  const exportedAt = new Date().toISOString()
  const items = frames.map(({ spec, png } = {}) => {
    const frame = spec?.frame
    if (!frame || typeof frame.id !== 'string' || !nodeId.test(frame.id) || ids.has(frame.id) ||
        typeof frame.name !== 'string' || ![frame.width, frame.height].every(value => Number.isInteger(value) && value > 0) ||
        !Array.isArray(spec.nodes) || (spec.figma?.file_key && spec.figma.file_key !== key)) {
      throw Error('Figma MCP 프레임 ID, 크기 또는 파일이 일치하지 않습니다.')
    }
    if (typeof png !== 'string' || png.length > 8 * 1024 * 1024 ||
        Buffer.from(png.slice(0, 16), 'base64').subarray(0, 8).toString('hex') !== pngHeader) {
      throw Error('각 Figma 프레임의 PNG 캡처가 필요합니다.')
    }
    ids.add(frame.id)
    return { spec: {
      ...spec, source: 'figma-mcp', figma: { file_key: key, capture_exported_at: spec.figma?.capture_exported_at ?? null },
      base: `${frame.width}x${frame.height}`,
      exported_at: exportedAt
    }, png }
  })
  const dir = path.join(cache(), key)
  const snapshot = { items, name, scope, exported_at: exportedAt }
  const version = sha1(JSON.stringify(snapshot))
  writeJSON(path.join(dir, version + '.json'), snapshot)
  writeJSON(path.join(dir, 'current.json'), { version })
  return { key, version, source: 'figma-mcp', scope, frames: items.length, exported_at: exportedAt }
}

async function inventory (input) {
  const link = designLink(input)
  if (link.key && fileKey.test(link.key)) {
    const dir = path.join(cache(), link.key)
    const current = readJSON(path.join(dir, 'current.json'), {})
    if (/^[a-f0-9]{40}$/.test(current.version || '')) {
      const saved = readJSON(path.join(dir, current.version + '.json'))
      if (saved.scope !== 'file' && !link.node) throw Error('MCP에서 일부 프레임을 가져왔습니다. 프레임 링크를 넣거나 파일 전체를 가져와 주세요.')
      const frames = saved.items.filter(({ spec }) => !link.node || spec.frame.id === link.node ||
        (saved.scope === 'file' && spec.page_id === link.node))
        .map(({ spec }) => ({
          ...spec.frame, key: link.key, page: spec.page, file: spec.file || saved.name, version: current.version, source: 'figma-mcp'
        }))
      if (!frames.length) throw Error('이 Figma 주소에 대응하는 프레임을 MCP에서 먼저 가져와 주세요.')
      return { url: link.url, files: [{ key: link.key, name: saved.name, version: current.version }],
        frames, source: 'figma-mcp', exported_at: saved.exported_at }
    }
  }
  if (process.env.FIGMA_TOKEN) return rest.inventory(input)
  throw Error('연결된 Figma MCP에서 이 파일의 프레임을 DQA로 가져온 다음 연결해 주세요.')
}

async function snapshotFrames (frames, dir) {
  if (frames.every(frame => frame.source !== 'figma-mcp')) return rest.snapshotFrames(frames, dir)
  const paths = new Map()
  const exports = new Map()
  for (const frame of frames) {
    if (frame.source !== 'figma-mcp' || typeof frame.key !== 'string' || !fileKey.test(frame.key) ||
        !nodeId.test(frame.id) || !/^[a-f0-9]{40}$/.test(frame.version)) {
      throw Error('저장된 Figma MCP 프레임을 확인할 수 없습니다.')
    }
    const bundle = path.join(cache(), frame.key, frame.version + '.json')
    if (!exports.has(bundle)) exports.set(bundle, readJSON(bundle))
    const item = exports.get(bundle).items.find(row => row.spec.frame.id === frame.id)
    if (!item) throw Error('저장된 Figma MCP 버전에 해당 프레임이 없습니다.')
    const output = path.join(dir, frame.key, frame.id.replace(':', '-'))
    const spec = path.join(output, 'design.json')
    writeJSON(spec, item.spec)
    fs.writeFileSync(path.join(output, 'design.png'), Buffer.from(item.png, 'base64'))
    paths.set(frame.key + ':' + frame.id, spec)
  }
  return paths
}

module.exports = { designLink, inventory, snapshotFrames, importSnapshot }
