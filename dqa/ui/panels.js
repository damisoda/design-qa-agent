// 결과 화면의 결함 목록과 상세 패널: 접기, 끌어서 너비 바꾸기, 키보드 조절. 너비와 접힘은 브라우저(localStorage)에 남긴다.
// 화면을 다시 그릴 때마다 mount를 부르면 같은 너비로 돌아온다. 좁은 화면(1100px 이하)에서는 쌓아서 보여 주고 패널을 쓰지 않는다
window.DqaPanels = (() => {
  const PK = 'dqa-panels'
  const LIM = { q: [220, 480], i: [280, 560] }
  const DEF = () => innerWidth <= 1400 ? { q: 264, i: 330 } : innerWidth >= 1800 ? { q: 320, i: 400 } : { q: 288, i: 356 }
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(PK) || '{}') } catch (e) {}
  const P = Object.assign({ ...DEF(), qc: false, ic: false }, saved)
  const save = () => { try { localStorage.setItem(PK, JSON.stringify(P)) } catch (e) {} }
  const clamp = (k, v) => Math.round(Math.max(LIM[k][0], Math.min(LIM[k][1], v)))
  function mount (grid, opts = {}) {
    if (!grid || matchMedia('(max-width: 1100px)').matches) return
    const queue = grid.querySelector(':scope > .queue'), inspect = grid.querySelector(':scope > .side')
    if (!queue || !inspect) return
    grid.classList.add('work-panels')
    const label = { q: `확인할 문제 ${opts.count != null ? opts.count : ''}`.trim(), i: '문제 정의와 원인' }
    queue.insertAdjacentHTML('afterbegin', `<button type="button" class="rail" data-expand="q" aria-label="${label.q} 펼치기">${Icon('chevron')}<span>${label.q}</span></button>`)
    const qhead = queue.querySelector('.qhead'); if (qhead) qhead.insertAdjacentHTML('beforeend', `<button type="button" class="pcol" data-collapse="q" aria-label="확인할 문제 목록 접기" title="접기">${Icon('chevron')}</button>`)
    inspect.insertAdjacentHTML('afterbegin', `<button type="button" class="rail" data-expand="i" aria-label="${label.i} 펼치기">${Icon('chevron')}<span>상세</span></button><div class="phead"><h2>${label.i}</h2><button type="button" class="pcol" data-collapse="i" aria-label="상세 패널 접기" title="접기">${Icon('chevron')}</button></div>`)
    queue.insertAdjacentHTML('afterend', `<div class="split" id="splitQ" role="separator" aria-orientation="vertical" aria-label="문제 목록 너비" tabindex="0" aria-valuemin="${LIM.q[0]}" aria-valuemax="${LIM.q[1]}"></div>`)
    inspect.insertAdjacentHTML('beforebegin', `<div class="split" id="splitI" role="separator" aria-orientation="vertical" aria-label="상세 패널 너비" tabindex="0" aria-valuemin="${LIM.i[0]}" aria-valuemax="${LIM.i[1]}"></div>`)
    const apply = () => {
      grid.style.setProperty('--qw', P.qc ? '44px' : P.q + 'px'); grid.style.setProperty('--iw', P.ic ? '44px' : P.i + 'px')
      grid.classList.toggle('qcol', P.qc); grid.classList.toggle('icol', P.ic)
      for (const [k, el] of [['q', grid.querySelector('#splitQ')], ['i', grid.querySelector('#splitI')]]) { el.setAttribute('aria-valuenow', P[k]); el.tabIndex = P[k + 'c'] ? -1 : 0; el.setAttribute('aria-hidden', String(P[k + 'c'])) }
      save()
    }
    const collapse = (k, on) => { P[k + 'c'] = on; apply(); const t = grid.querySelector(on ? `[data-expand="${k}"]` : `[data-collapse="${k}"]`); if (t) t.focus() }
    grid.querySelectorAll('[data-collapse]').forEach(b => { b.onclick = () => collapse(b.dataset.collapse, true) })
    grid.querySelectorAll('[data-expand]').forEach(b => { b.onclick = () => collapse(b.dataset.expand, false) })
    for (const [id, k, dir] of [['splitQ', 'q', 1], ['splitI', 'i', -1]]) {
      const el = grid.querySelector('#' + id)
      const set = v => { P[k] = clamp(k, v); apply() }
      el.addEventListener('pointerdown', e => {
        const x0 = e.clientX, v0 = P[k]; el.setPointerCapture(e.pointerId); el.classList.add('drag')
        el.onpointermove = ev => set(v0 + (ev.clientX - x0) * dir)
        el.onpointerup = () => { el.onpointermove = null; el.classList.remove('drag') }
      })
      el.addEventListener('keydown', e => {
        const d = { ArrowLeft: -16 * dir, ArrowRight: 16 * dir }[e.key]
        if (d) { e.preventDefault(); e.stopPropagation(); set(P[k] + d) }
        if (e.key === 'Home') set(LIM[k][0]); if (e.key === 'End') set(LIM[k][1])
        if (e.key === 'Enter') collapse(k, true)
      })
      el.addEventListener('dblclick', () => set(DEF()[k]))
    }
    apply()
  }
  return { mount, state: P }
})()
