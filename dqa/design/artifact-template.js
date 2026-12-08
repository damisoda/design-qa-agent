// Resolve the initial state of a local design board before measuring it.
function renderArtifactTemplate () {
  const root = document.querySelector('x-dc')
  const script = document.querySelector('script[type="text/x-dc"][data-dc-script]')
  if (!root || !script) return

  const props = Object.fromEntries(Object.entries(JSON.parse(script.getAttribute('data-props') || '{}'))
    .filter(([, option]) => option && Object.hasOwn(option, 'default'))
    .map(([name, option]) => [name, option.default]))

  class BoardLogic {
    constructor (input) {
      this.props = input
      this.state = {}
    }

    setState (patch) {
      Object.assign(this.state, typeof patch === 'function' ? patch(this.state) : patch)
    }
  }

  const Component = new Function('DCLogic', script.textContent + '\nreturn Component')(BoardLogic)
  const values = { true: true, false: false, ...new Component(props).renderVals() }
  const binding = /\{\{\s*([\w$.]+)\s*\}\}/g
  const fullBinding = /^\{\{\s*([\w$.]+)\s*\}\}$/

  function lookup (key, scope) {
    let value = scope
    for (const part of key.split('.')) {
      if (value == null || !Object.hasOwn(value, part)) return undefined
      value = value[part]
    }
    return value
  }

  const substitute = (text, scope) => text.replace(binding, (_, key) => {
    const value = lookup(key, scope)
    return typeof value === 'function' || value == null ? '' : String(value)
  })

  function directiveValue (element, attribute, scope) {
    const source = element.getAttribute(attribute)?.trim() || ''
    const key = fullBinding.exec(source)?.[1]
    if (!key) throw Error(`지원하지 않는 시안 조건 또는 목록: ${source}`)
    return lookup(key, scope)
  }

  function render (node, scope) {
    if (node.nodeType === Node.TEXT_NODE) {
      node.textContent = substitute(node.textContent, scope)
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    if (node.localName === 'sc-if') {
      const children = [...node.childNodes]
      if (directiveValue(node, 'value', scope)) {
        for (const child of children) render(child, scope)
        node.replaceWith(...node.childNodes)
      } else node.remove()
      return
    }
    if (node.localName === 'sc-for') {
      const list = directiveValue(node, 'list', scope)
      const item = node.getAttribute('as')
      if (!Array.isArray(list) || !item) throw Error('시안 반복 목록을 렌더링할 수 없습니다.')
      const output = document.createDocumentFragment()
      for (const entry of list) {
        const itemScope = { ...scope, [item]: entry }
        const row = document.createDocumentFragment()
        for (const child of node.childNodes) row.append(child.cloneNode(true))
        for (const clone of [...row.childNodes]) render(clone, itemScope)
        output.append(row)
      }
      node.replaceWith(output)
      return
    }
    if (['script', 'style'].includes(node.localName)) return
    for (const attr of [...node.attributes]) {
      if (attr.value.includes('{{')) node.setAttribute(attr.name, substitute(attr.value, scope))
    }
    for (const child of [...node.childNodes]) render(child, scope)
  }

  render(root, values)
}

module.exports = { renderArtifactTemplate }
