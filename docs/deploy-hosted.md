# DQA 팀 배포

배포 모드는 한 팀의 검사를 지원한다. 지정한 GitHub 저장소의 프런트 빌드는 격리 컨테이너에서 실행한다. 브라우저 검증과 Ollama 추론은 DQA 호스트에서 실행하고, GitHub 자격 증명도 호스트에 둔다.

## 호스트 준비

Node.js, Docker, Chromium, Ollama와 GitHub CLI를 준비한다. macOS의 Colima에서도 실행할 수 있다. 전용 서비스 계정에서 GitHub CLI 로그인을 완료하고, Ollama를 호스트의 `127.0.0.1:11434`에서 실행한다. 모델은 기본 `qwen3.5:4b`이며 `DQA_MCP_MODEL`로 변경할 수 있다.

```sh
npm ci --prefix dqa
docker pull node:22-bookworm
```

연결된 Figma MCP 클라이언트에서 디자인을 내보낸 뒤, DQA를 실행할 호스트에서 스냅샷을 가져온다.

```sh
node dqa/cli.js design import-mcp --file /path/to/figma-snapshot.json
```

서비스 계정의 환경에 아래 변수를 설정한다. 비밀번호는 서비스 관리자와 팀원이 사용하는 비밀 저장소에 둔다. Chromium 경로를 자동으로 찾지 못하는 호스트에서는 `DQA_CHROME`에 실행 파일을 지정한다.

| 환경 변수 | 값 |
| --- | --- |
| `DQA_HOSTED_REPOS` | 허용할 `owner/repo` 목록. 여러 개라면 쉼표로 구분 |
| `DQA_HOSTED_USER` | 팀 접속 계정 이름 |
| `DQA_HOSTED_PASSWORD` | 팀 접속 비밀번호 |
| `DQA_BUILD_IMAGE` | 선택 사항. 기본값 `node:22-bookworm`. 설치한 이미지 digest를 지정할 수 있음 |

```sh
node dqa/cli.js serve --hosted --port 8792
```

DQA는 루프백에 바인딩된다. 외부에서 접속할 때는 HTTPS 역방향 프록시를 연결한다. Caddy를 사용한다면 아래 예시의 도메인을 교체한다.

```caddyfile
dqa.example.com {
  reverse_proxy 127.0.0.1:8792
}
```

서비스 계정의 설치 디렉터리에서 `dqa/state`와 `dqa/runs`를 유지한다. 이 두 디렉터리에 연결 정보, 기준 시안, 브라우저 캡처와 검증 기록이 저장된다.

## 빌드 지원 범위

- 정적 HTML, Vite와 Expo 웹 출력, Create React App, 정적 내보내기를 사용하는 Next.js 앱을 지원한다. 정적 빌드에는 `index.html`이 포함되어야 한다.
- npm 프로젝트는 단일 앱의 `package-lock.json`을 사용한다. 공개 npm 레지스트리에 고정된 의존성만 설치하며, 설치 스크립트와 앱 빌드는 네트워크가 없는 별도 컨테이너에서 실행한다.
- 빌드와 팀 검증 스크립트에는 GitHub 인증 환경, 호스트 홈과 Docker 소켓을 전달하지 않는다. 브라우저 검사는 검증을 마친 정적 출력만 연다.
- 보고서와 실행 상태는 팀 접속 계정에 공개된다. 팀별 계정이나 고객별 데이터 영역이 필요한 경우 팀별 인스턴스를 운영한다.

## 배포 확인

팀 계정으로 접속한 뒤 파일 전체를 가져온 Figma 시안과 허용 목록의 저장소를 연결한다. 등록한 화면 수와 보고서에 표시된 검사 범위를 확인한다. 초안 PR 게시를 선택하면 모델 패치가 전체 브라우저 재검증과 팀 검증을 통과한 경우에 게시한다.
