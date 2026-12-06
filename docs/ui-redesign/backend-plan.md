# DQA 새 UI: 기존 API 재사용과 백엔드 변경

2026-12-07. 대상은 `prototypes/ui-redesign-final/`(2차 다듬기)입니다. 아래 내용은 `dqa/server/http.js`, `dqa/fix/*.js`, `dqa/core/inspection.js`, `dqa/ops/doctor.js`를 직접 읽고 확인했습니다. 확인하지 못한 것은 "검증 필요"로 적었습니다.

## 1. 그대로 쓰는 API

| 화면 | 쓰는 API | 메모 |
|---|---|---|
| 새 검사 | `POST /api/linked-review/figma`, `/github`, `/start` | Figma 링크와 저장소 연결 |
| 새 검사(폴더) | `POST /api/local/inspect` | 폴더에서 화면 주소 목록을 찾음 |
| 새 검사(실행 중 주소) | `POST /api/check`의 `kind: 'url'` | 엔진이 자동 수정을 건너뜀. 고치기 안내를 함께 보여 줌 |
| 최근 검사 | `GET /api/runs?view=history` | 상태 문구는 `/reports/:id` 최종 상태와 같게(필드 이름은 검증 필요) |
| 화면 확인(폴더) | `POST /api/local/connect` | `:id` 같은 동적 주소는 거절, 화면마다 시안 필요 |
| 화면 확인(저장소) | `GET /api/linked-review/status`의 `needs_mapping` | 시작한 뒤에만 짝을 고칠 수 있음 |
| 검사 진행, 단계 | `GET /api/runs/:id/live` | `progress.json` 단계, `events.jsonl`, 임시 결함(`preview.json`) |
| 검사 진행, 화면과 측정 상자 | `GET /api/runs/:id/inspection-stream` (SSE) | `inspect` 행의 `shot`, `element.box`, `scroll_y`, `test`, `screen`, `size` |
| 검사 진행, 스크린샷 파일 | `GET /api/runs/:id/file/...` | `shot` 경로를 그대로 붙임 |
| 검사 멈추기 | `POST /api/stop` (`run_id`) | |
| 결과 전체 | `GET /api/runs/:id` | `defects`, `shots`, `fix`, `fix_comparison`, `fix_patch`, `fixable` |
| Figma에서 보기 | `POST /api/figma/focus` (`inspection_id`) | 새 UI에는 아직 버튼 없음. 상세 패널에 붙이기 좋음 |
| 의도한 것으로 표시 | `POST /api/accept`, `/api/unaccept` | `run_id`, `defect_id`, `note` |
| 한 결함 다시 고치기 | `POST /api/fix` (`run_id`, `defect`) | 아래 3절의 덮어쓰기 주의 |
| 묶음 적용, 하나만 적용, 되돌리기 | `POST /api/apply` (`defect`, `undo`, `confirm`) | 내 컴퓨터 폴더 검사에서만 됨 |
| 초안 PR | `POST /api/pr` | 묶음 전체만, 함께 적용 검증 통과가 필요 |

### 네 단계와 엔진 단계

| 화면의 단계 | `progress.json` 단계 |
|---|---|
| 화면 연결 | `prepare`, `design`, `interact`, `ios` |
| 문제 탐지 | `measure`, `journey`, `cause`, `judge` |
| 코드 수정 | 수정 실행의 `fix_pipeline` |
| 재검증 | 수정 실행의 다시 재기와 함께 적용(`fix/comparison.json`) |

이벤트가 오지 않는 동안에는 막대를 움직이지 않습니다. "기다리는 중"만 표시하고, 진행률을 시간으로 지어내지 않습니다.

## 2. 결함 상태 연결표

엔진에는 "결정 필요" 상태가 없습니다. UI는 아래 다섯 가지와 사용자 표시 하나만 씁니다.

| UI 상태 | 엔진 근거 |
|---|---|
| 수정 검증됨 | `fix/fixes.json` 항목의 `verified`가 시도 번호(null 아님) |
| 함께 적용으로 해결 | `verified`가 null이고 `resolved_by_combined`가 참. `comparison.verified`가 참일 때만 해결로 표시 |
| 수정 실패 | 수정을 시도해 `edits`가 있으나 `verified`가 null이고 묶음으로도 해결되지 않음 |
| 수정 안 함 | 시도 기록(`trail`)에 찾기와 읽기만 있고 수정이 없음. 이유는 `trail`에서 가져옴 |
| 측정 안 됨 | `comparison.coverage_errors` 또는 manifest 실패가 그 화면과 크기에 해당 |
| 의도한 것으로 표시 | 허용 목록(`/api/accept`)과 일치. 위 상태 위에 표시만 더함 |

묶음 규칙:

- `comparison.verified`가 거짓이면 묶음 적용과 PR을 막습니다. 이유는 `coverage_errors` 첫 줄로 보여 줍니다.
- 함께 적용 회귀 검증 결과는 묶음 전체의 결과입니다. 하나만 적용이나 다시 고친 결과의 근거로 쓰지 않습니다.
- 하나만 적용은 `verified`가 있는 결함만 고를 수 있습니다. 함께 적용으로만 해결된 결함은 고를 수 없습니다.

## 3. 필요한 백엔드 변경

우선순위 순입니다.

1. **결함 상태 필드.** 지금은 위 연결표를 프런트엔드가 `fixes.json`, `comparison.json`, `coverage_errors`, 허용 목록을 합쳐 계산해야 합니다. `GET /api/runs/:id`의 결함마다 `status`와 크기별 `status_by_size`를 붙이면, 화면마다 같은 판정 코드를 두지 않아도 됩니다.
2. **사용자용 환경 진단.** `GET /api/doctor`는 개발용 항목을 돌려줍니다: 맥미니 터널(18434), Dify 중계(18435, 8791), SSH 메모리, 저장소 클론. 행 모양 `{name, ok, detail, fix}`는 그대로 두고, 다음 항목만 내는 사용자 프로필(예: `?profile=user`)이 필요합니다.
   - 브라우저
   - 원인 찾기 도구(ripgrep)
   - Ollama 사전 확인 4단계: 응답, 모델, 다른 모델, 원격 여부(`dqa/judge/ollama.js`와 같은 순서)
   - GitHub 로그인
   - 각 행에 `group`, `optional`, `blocked_by`를 더합니다.
   - 브라우저 페이지에서는 Ollama를 직접 부를 수 없습니다(`Origin: null` 요청이 403). 그래서 서버가 확인해야 합니다.
3. **수정 기록 보관.** `POST /api/fix`에 `defect`를 넣으면 같은 실행의 `fix/`에 다시 씁니다. 이때 `comparison.json`을 지우고 `fixes.json`을 새로 씁니다. 이전 묶음 결과가 사라지므로 다음 중 하나가 필요합니다.
   - 시도마다 `fix/history/<n>/`에 보관
   - 일부 다시 고치기를 새 실행 ID로 분리
4. **여러 결함 다시 고치기.** `dqa fix --defect a,b`는 쉼표 목록을 받습니다(`fix/fix.js`). 하지만 HTTP 입력 검사 `/^[\w.-]+$/`가 쉼표를 거절합니다. 검사식만 넓히면 됩니다.
5. **저장소 검사의 시작 전 짝 미리 보기.** 폴더는 `/api/local/inspect`로 되지만, 저장소는 시작한 뒤 `needs_mapping`에서만 짝을 고칠 수 있습니다. 클론 뒤 화면 주소 목록과 짝 제안을 돌려주는 미리 보기 API가 필요합니다. 그때까지 프런트엔드는 프레임 이름과 주소의 글자 유사도로 제안하고 "이름으로 짝지음"이라고 표시합니다.
6. **화면 하나 다시 검사.** 고치지 않고 결함 하나만 다시 재는 API는 없습니다. 측정 안 됨 항목의 "이 화면 다시 검사"에는 화면과 크기를 골라 새 검사를 시작하는 입력이 필요합니다(`/api/check`에 해당 옵션이 있는지 검증 필요).
7. **재검증 중 측정 이벤트.** 측정 행은 `core/live.js`의 `inspectionStore`가 씁니다. 수정 실행의 다시 재기가 같은 행(`phase`가 다른 값)을 내는지는 검증 필요입니다. 내지 않으면 재검증 단계는 결함별 최종 결과만 차례로 보여 주게 됩니다.

## 4. 프런트엔드에서 지킬 것

- 예시 재생은 프로토타입에만 둡니다. 실제 화면은 받은 이벤트만 그립니다. 데이터가 없으면 빈 상태를 보여 줍니다.
- 로컬 모델을 쓴다는 이유만으로 "데이터가 밖으로 나가지 않는다"고 쓰지 않습니다. Figma와 GitHub 연결은 그 서비스와 데이터를 주고받습니다.
- API 이름과 함수 이름은 사용자 화면에 두지 않습니다. 상세 패널의 기술 정보와 개발자용 주석에만 둡니다.
- 적용 방식은 검사 대상에 따라 다릅니다.
  - 저장소 검사: 초안 PR만 됩니다.
  - 폴더 검사: 폴더 적용과 되돌리기가 됩니다(`m.local` 필요).
