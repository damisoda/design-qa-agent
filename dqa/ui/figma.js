// Figma 플러그인 연결 상태 문구와 직접 실행 안내. 1단계 프로젝트 연결(start.js)이 쓴다
(function (root) {
  function connectionMessage (st, files, hasDesign) {
    if (st.figmaError) return st.figmaError
    if (st.figmaOpening) return 'Figma 앱과 dqa 플러그인을 연결하고 있습니다…'
    if (st.figmaImporting) return '선택한 Figma 프레임을 가져오고 있습니다…'
    if (!st.figmaSelecting && hasDesign) return ''
    if (!files.length && st.figmaLaunch?.message) return st.figmaLaunch.message
    if (!files.length && st.figmaLaunch?.status === 'requested') return Date.now() - st.figmaLaunch.requested_at < 15000 ? '플러그인 실행을 요청했습니다. 실제 연결 응답을 기다리고 있습니다…' : '플러그인 연결이 끊겼습니다. Figma에서 비교할 파일을 열고 ‘Figma 연결하기’를 다시 누르세요.'
    if (!files.length) return st.figmaOpenRequested ? '앱 열기 요청을 보냈습니다. 아직 dqa 플러그인이 연결되지 않았습니다.' : 'Figma의 dqa 플러그인 연결을 기다리고 있습니다.'
    return files.some(f => f.frames.length) ? '프레임이 연결됐습니다. 아래 이름을 확인하고 가져오세요.' : '플러그인이 연결됐습니다. Figma 캔버스나 왼쪽 레이어에서 프레임을 선택하세요.'
  }
  function guide (st, files) {
    if (!st.figmaSelecting || files.length) return ''
    if (!files.length && (st.figmaOpening || (st.figmaLaunch?.status === 'requested' && Date.now() - st.figmaLaunch.requested_at < 15000))) return '<div class="figma-connection-guide"><b>Figma에서 비교할 파일을 열어 두세요</b><p class="hint">플러그인이 연결되면 Figma에서 선택한 프레임이 아래에 나타납니다.</p></div>'
    return `<div class="figma-connection-guide"><b>${files.length ? 'Figma에서 선택한 프레임을 가져옵니다' : '자동 연결이 안 될 때 직접 실행하는 방법'}</b>
      ${!files.length ? `<ol><li>Figma 앱에서 비교할 디자인 파일을 여세요.</li><li>상단 메뉴 <strong>플러그인 → 개발 → dqa 시안 내보내기</strong>를 실행하세요.</li><li>캔버스나 왼쪽 레이어에서 프레임을 선택하세요.</li></ol><p class="hint">플러그인 창을 열어 두면 이 화면에 선택한 프레임과 가져오기 버튼이 나타납니다. 앱이 보이지 않으면 Dock의 Figma 아이콘을 눌러 주세요.</p>` : '<p class="hint">Figma에서 선택을 바꾸면 아래 목록도 바뀝니다. 플러그인 창은 열어 두세요.</p>'}
      <p class="hint">자동 연결을 켜두면 다른 파일을 열 때도 플러그인을 연결합니다. 연결되지 않을 때만 ‘Figma 연결하기’를 눌러 다시 시도하세요.</p></div>`
  }
  const value = { connectionMessage, guide }
  if (typeof module !== 'undefined') module.exports = value
  else root.DqaFigma = value
})(typeof window !== 'undefined' ? window : null)
