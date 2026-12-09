# ZeroNote 웹사이트

ZeroNote 랜딩 페이지와 다운로드 페이지입니다. `main` 브랜치에 푸시하면 [Vercel](https://zeronote-app.vercel.app/)에 자동 배포됩니다.

- `index.html`: 랜딩 페이지
- `download.html`: 다운로드 페이지. 이 저장소의 최신 GitHub Release에 올라온 `.dmg`(macOS)와 `.exe`(Windows) 파일을 자동으로 연결합니다.

새 버전을 배포하려면 이 저장소에 Release를 만들고 설치 파일을 첨부하세요. 파일 이름에 `arm64`와 `.dmg`가 들어간 파일은 macOS 버튼에, `.exe` 파일은 Windows 버튼에 연결됩니다.

Vercel은 빌드할 때 공개 GitHub 릴리스로 변경 기록을 갱신합니다. 릴리스가 바뀌면 `Refresh release notes on Vercel` 워크플로가 `VERCEL_RELEASE_DEPLOY_HOOK` 저장소 시크릿으로 `main`을 다시 빌드합니다. 로컬에서는 `npm ci` 후 `npm run build`로 확인할 수 있습니다.

이전 Netlify 주소는 같은 페이지의 Vercel 주소로 이동합니다. 이전 주소의 규칙을 수정할 때만 `Update legacy Netlify routes`를 실행합니다.

Slack "로그인으로 연결" 콜백(`/oauth/slack/callback`)은 두 곳에 있습니다.
- Vercel: `api/slack-callback.js`. 새 버전 앱이 씁니다. Vercel 프로젝트 환경변수 `SLACK_CLIENT_SECRET`이 필요합니다.
- Netlify: `netlify/functions/slack-callback.mjs`. Netlify 주소를 쓰는 예전 앱을 위해 남겨 둡니다.
Slack 앱 설정의 Redirect URLs에는 두 주소가 모두 등록되어 있어야 합니다.

운영자 대시보드(`/dashboard`)는 PostHog와 GitHub 릴리스의 숫자를 한 화면에 모아 보여 줍니다. 검색에는 노출하지 않습니다.
- 화면: `dashboard.html`, `assets/dashboard.js`, `assets/dashboard.css`. GitHub 다운로드 수는 브라우저가 GitHub API에서 직접 받습니다.
- 데이터: `api/dashboard.js`. Vercel 프로젝트 환경변수 두 개가 필요합니다.
  - `DASHBOARD_PASSWORD`: 대시보드 비밀번호. 바꾸면 기존 로그인이 모두 풀립니다.
  - `POSTHOG_PERSONAL_API_KEY`: PostHog 개인 API 키. Query 읽기 권한만 주고 프로젝트 742110으로 한정합니다.
- 앱 지표에서는 PostHog 사람 속성 `$internal_or_test_user`가 `true`인 설치를 뺍니다. 새 테스트 기기도 PostHog에서 같은 속성을 붙이면 빠집니다.
