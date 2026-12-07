// 화면 이름과 시안 제목의 낱말 점수. 2단계 화면 확인(start.js)의 자동 짝짓기가 쓴다
(function (root) {
  // 화면 이름과 시안 제목으로 자동 짝짓기: 번호·기호를 떼고 낱말이 많이 겹치는 시안 하나(다른 화면이 이미 쓴 시안은 피한다)
  // skip: 모든 화면 제목(또는 모든 시안 제목)에 붙은 앱 이름 같은 공통 낱말
  const words = (t, skip) => String(t || '').normalize('NFC').replace(/\.dc\.html?$/i, '').replace(/[0-9.()+·,/·_-]+/g, ' ').split(/\s+/).filter(w => w && w !== '화면' && !(skip && skip.has(w)))
  const common = titles => { if (titles.length < 2) return new Set(); const lists = titles.map(t => new Set(words(t))); return new Set([...lists[0]].filter(w => lists.every(l => l.has(w)))) }
  function matchScore (a, b, skipA, skipB) {
    const A = words(a, skipA); const B = words(b, skipB); if (!A.length || !B.length) return 0
    const hit = A.filter(w => B.some(x => x === w || (w.length >= 2 && x.length >= 2 && (x.includes(w) || w.includes(x))))).length
    // 화면 이름의 낱말을 시안 제목이 얼마나 덮는지(시안 제목에 상태 설명이 더 붙어 있어도 된다). 같으면 군더더기가 적은 쪽
    return hit / A.length - (B.length - hit) * 0.01
  }
  const value={matchScore,common}
  if(typeof module!=='undefined')module.exports=value
  else root.DqaTarget=value
})(typeof window!=='undefined'?window:null)
