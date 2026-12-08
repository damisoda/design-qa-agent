// Only measured, paired captures are presented as repair evidence.
function coverage (before, after) {
  const errors = []
  const key = x => `${x.screen}|${x.w}x${x.h}`
  for (const b of before.measurements || []) {
    const a = (after.measurements || []).find(x => key(x) === key(b))
    if (!b.ok || !a?.ok) errors.push(`${key(b)} 측정 누락 또는 실패`)
    if (b.exploration && a) {
      const previous = b.exploration
      const next = a.exploration
      const remaining = [...(next?.fields || [])]
      if ((previous.fields || []).some(field => {
        const index = remaining.indexOf(field)
        if (index < 0) return true
        remaining.splice(index, 1)
        return false
      })) errors.push(`${key(b)} 기존 입력 항목을 다시 확인할 수 없습니다`)
      for (const field of previous.oversized_fields || []) {
        const height = next?.field_heights?.[field.field]
        if (Number.isFinite(height) && height < field.minimum_height) errors.push(`${key(b)} ${field.field} 높이가 ${height}px로 지나치게 줄었습니다`)
      }
      if (previous.action?.status === 'measured' &&
          (next?.action?.label !== previous.action.label || next.action.status !== 'measured' || next.action.feedback < previous.action.feedback ||
            (previous.action.feedback_labels || []).some(label => !next.action.feedback_labels?.includes(label)))) {
        errors.push(`${key(b)} 이전 제출 동작에서 나타난 검증 메시지를 다시 확인할 수 없습니다`)
      }
    }
    if (a && (a.page_errors || []).length > (b.page_errors || []).length) errors.push(`${key(b)} 실행 오류 증가`)
    if(a && Array.isArray(b.content) && Array.isArray(a.content)) {
      const counts=new Map();for(const c of a.content)counts.set(c,(counts.get(c)||0)+1)
      let missing=0;const lost=[];for(const c of b.content){const n=counts.get(c)||0;if(n)counts.set(c,n-1);else lost.push(c)}
      // 초대 코드처럼 실행마다 새로 만들어지는 값(대문자·숫자 코드)은 같은 모양의 값이 남아 있으면 같은 콘텐츠로 본다
      // 콘텐츠 항목은 '태그|역할|글자'다. 글자 부분만 모양으로 바꿔 비교한다
      const shape=c=>{const i=String(c).lastIndexOf('|');const head=String(c).slice(0,i+1);const t=String(c).slice(i+1);return /^(?=.*[\d-])[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(t)&&t.length>=6?head+t.replace(/[A-Z0-9]/g,'X'):null}
      const spare=[...counts].flatMap(([c,n])=>Array(n).fill(c)).map(shape)
      for(const c of lost){const s=shape(c);const k=s?spare.indexOf(s):-1;if(k>=0)spare.splice(k,1);else missing++}
      if(missing) errors.push(`${key(b)} 화면 콘텐츠 ${missing}개가 없어 삭제·숨김 여부 확인 필요`)
    } else if (a && Math.max(0, ...(a.steps || []).map(s => s.leaves || 0)) < Math.max(0, ...(b.steps || []).map(s => s.leaves || 0))) errors.push(`${key(b)} 화면 요소가 줄어 삭제·숨김 여부 확인 필요`)
  }
  for (const [screen, b] of Object.entries(before.designs || {})) {
    const a = (after.designs || {})[screen]
    if (!a || a.matched < b.matched) errors.push(`${screen} 시안 대응 요소 감소`)
    const measuredButtons = new Set((a?.button_positions || []).map(row => row.node))
    for (const button of b.button_positions || []) {
      if (!measuredButtons.has(button.node)) errors.push(`${screen} ${button.label} 버튼 위치 재측정 누락`)
    }
  }
  for (const b of before.interactions || []) {
    const a = (after.interactions || []).find(x => x.screen === b.screen && x.size === b.size)
    if (!a || a.clicked < b.clicked || a.prototype_matched < b.prototype_matched) errors.push(`${b.screen} ${b.size} 버튼 검사 누락`)
  }
  return errors
}

function comparison (before, after, manifest, verdict) {
  const frames = []; const remeasured = Array.isArray(after.measurements) && after.measurements.length > 0
  for (const b of before.measurements || []) {
    const a = (after.measurements || []).find(x => x.screen === b.screen && x.w === b.w && x.h === b.h)
    const reference = manifest.design?.[b.screen] || null
    for (const step of b.steps || []) {
      // Never pair a different scroll offset or substitute an old screenshot.
      const next = a?.steps?.find(s => s.y === step.y)
      frames.push({ screen: b.screen, title: reference?.frame || manifest.recipes?.find(r => r.id === b.screen)?.title || b.screen, size: `${b.w}x${b.h}`, scroll_y: step.y, before: step.shot || null,
        after: next?.shot || null, paired: !!(b.ok && a?.ok && step.shot && next?.shot),
        figma: reference?.png || null, figma_base: reference?.base || null,
        figma_same_size: reference?.base === `${b.w}x${b.h}` && !step.y,
        before_targets: step.targets || {}, after_targets: next?.targets || {}, before_issues: step.issues, after_issues: next?.issues ?? null })
    }
  }
  const designFrames = Object.entries(before.designs || {}).flatMap(([screen, a]) => {
    const b = after.designs?.[screen]
    const reference = manifest.design?.[screen]
    if (!a.shot || !b?.shot || !reference?.png || !a.base ||
        a.base !== b.base || a.base !== reference.base) return []
    return [{
      screen, title: reference.frame || screen, size: a.base, scroll_y: 0,
      before: a.shot, after: b.shot, paired: true, figma: reference.png,
      figma_base: reference.base, figma_same_size: true, before_issues: a.issues, after_issues: b.issues
    }]
  })
  const ignore = d => d.rule !== 'R5' && !d.accepted
  return { version: 1, created_at: new Date().toISOString(), verified: verdict.ok === true,
    before_count: before.filter(ignore).length, after_count: remeasured ? after.filter(ignore).length : null,
    fixed: verdict.fixed || [], regress: verdict.regress || [], coverage_errors: verdict.coverage_errors || [],
    // 검사 환경 탓으로 수정 전부터 실패해 회귀 판정에서 뺀 사용자 흐름. 회귀 없음과 '모든 흐름 검증'을 구분하려고 남긴다
    environment_journeys: verdict.environment_journeys || [],
    remaining: (remeasured ? after : before).filter(ignore).map(d => ({ id: d.id, rule: d.rule, labels: d.labels })),
    frames, design_frames: designFrames, journeys: after.journeys || [], before_journeys: before.journeys || [], interactions: after.interactions || [], before_interactions: before.interactions || [], designs: after.designs || {},
    note: '표시된 화면·크기·버튼의 재검증 결과입니다. 다른 화면 및 실기기 검증을 뜻하지 않습니다.' }
}
module.exports = { comparison, coverage }
