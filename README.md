# muzplayer for Windows (and macOS)

NAS에서 돌아가는 [muzplayer](https://gitea.nurilab.pe.kr/nuricom/muzplayer) 서버에 접속하는 Windows 클라이언트 앱(Electron).
창 안에는 서버의 웹 앱을 그대로 띄우고, 브라우저로는 안 되는 Windows 기능을 더한다.

- **트레이:** 창을 닫아도 트레이에서 계속 재생. 트레이 메뉴(재생·일시정지·다음·이전·열기·서버 바꾸기·종료), 툴팁에 지금 곡
- **전역 단축키:** 다른 프로그램을 쓰는 중에도 Ctrl+Alt+Space(재생/일시정지), Ctrl+Alt+→/←(다음/이전). 연결 화면에서 바꾸거나 끔
- **미디어 키·Windows 미디어 카드:** 키보드의 ⏯ ⏭ ⏮, 작업 표시줄의 미디어 카드
- **작업 표시줄 진행 막대:** 지금 곡의 재생 위치
- **서버:** 하나만 등록. 등록되면 연결 화면에 큰 서버 타일로 보이고 누르면 접속(바꾸기·삭제는 그 아래). NAS가 직접 만든 https 인증서는 확인 후 그 인증서만 신뢰
- **한 번만 실행:** 두 번 열면 기존 창이 앞으로
- **업데이트:** 서버 설정 → 홈 화면에 추가의 '지금 업데이트'를 누르면 최신 설치 파일을 받아 조용히 설치(`/S --updated --force-run`)하고 새 버전으로 다시 열림. 0.3.0부터(그 전 버전은 한 번 직접 설치). 맥은 0.5.0부터 같은 버튼으로 zip을 받아 바꿔 넣음
- **미니 플레이어:** 늘 위에 떠 있는 작은 창(커버·곡·⏮ ⏯ ⏭). 트레이 메뉴나 Ctrl+Alt+M. 커버는 서버 0.84 이상 (0.4.0)
- **로그인할 때 열기:** 트레이 메뉴. 켜면 트레이로만 열림 (0.4.0)
- 로그인·다운로드는 앱 전용으로 보관(PC의 크롬·엣지와 따로)

서버는 0.16.1 이상이어야 트레이·단축키가 재생을 조작한다(서버 웹 앱의 `src/native.ts`). 그 아래 버전에서도 창에서 쓰는 것은 그대로 된다.

## 설치

릴리스의 `muzplayer-<버전>-x64.exe`를 받아 실행한다(관리자 권한 불필요, 사용자 폴더에 설치).
코드 서명을 하지 않아 처음 실행할 때 "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**을 누른다.
설치하지 않고 쓰려면 `muzplayer-<버전>-x64.zip`을 풀어 `muzplayer.exe`를 실행한다.

설정 파일: `%APPDATA%\muzplayer\settings.json`

### 맥

릴리스의 `muzplayer-<버전>-mac-x64.zip`(인텔) 또는 `-mac-arm64.zip`(M 칩)을 받아 풀고, `muzplayer.app`을 응용 프로그램 폴더로 옮긴다.
**처음 실행하기 전에** 터미널에서 한 번 실행한다. 서명하지 않은 개인용 앱이라, 하지 않으면 "손상되었습니다"라며 열리지 않는다.

```bash
xattr -cr /Applications/muzplayer.app                      # 인터넷에서 받은 표시 지우기
codesign --force --deep -s - /Applications/muzplayer.app   # M 칩 맥만: 이 맥에서 서명
```

그 다음 버전부터는 서버의 설정 → 홈 화면에 추가 → **지금 업데이트**로 앱이 직접 받아 바꿔 넣고 다시 연다(0.5.0부터).
앱이 zip을 풀고, 받은 표시를 지우고, 이 맥에서 서명한 뒤 `muzplayer.app`을 바꾼다. 기록은 `~/Library/Logs/muzplayer-update.log`에 남는다.
응용 프로그램 폴더에 쓸 수 없거나, 위 명령 없이 다운로드 폴더에서 바로 연 경우에는 앱이 업데이트하지 않는다.

설정 파일: `~/Library/Application Support/muzplayer/settings.json`

## 개발

```bash
npm install
npm run typecheck
npm run build          # dist/ (main, preload, 연결 화면)
npm start              # 이 PC(리눅스·Windows)에서 실행
```

### macOS (0.4.0부터)

같은 코드가 맥에서도 돈다. 차이는 다음과 같다.
- 트레이 대신 메뉴 막대 아이콘(템플릿 이미지, 재생 중에는 곡 이름)
- 창을 닫으면 늘 숨김(⌘Q로 종료, Dock 아이콘으로 다시 열기)
- 앱·편집 메뉴(⌘C·⌘V)
- 단축키 기본값 ⌃⌥⌘Space / → / ← / M (⌃⌥Space는 입력 소스 전환)

릴리즈에 올리는 맥용 zip은 리눅스에서 만든다. 인텔과 M 칩용 두 개이며, 리눅스에서는 서명할 수 없어 서명이 없다.

```bash
docker run --rm -v "$PWD":/project -w /project electronuserland/builder:wine \
  bash -c "npm ci && npm run dist:mac-zip"
```

받은 사람은 `xattr -cr`을 실행하고, M 칩 맥이면 `codesign --force --deep -s -`도 한 번 실행한다(muzplayer 위키 macOS).
맥에서 직접 빌드하면(`npm ci && npm run dist:mac`) ad-hoc 서명까지 되어 바로 열린다.

그 맥에서 빌드한 앱은 바로 열린다. 다른 맥에서 받은 zip이 막히면 시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기(또는 `xattr -dr com.apple.quarantine muzplayer.app`). 설정 파일: `~/Library/Application Support/muzplayer/settings.json`.
사용법은 muzplayer 위키의 macOS 페이지에 있다.

### Windows 설치 파일 만들기 (리눅스에서)

wine이 든 electron-builder 이미지로 만든다. 결과는 `release/`.

```bash
docker run --rm -v "$PWD":/project -w /project electronuserland/builder:wine \
  bash -c "npm ci && npm run dist"
```

## 구조

| 파일 | 하는 일 |
|---|---|
| `src/main/main.ts` | 창·트레이(맥: 메뉴 막대)·단축키·메뉴·미니 플레이어·로그인 항목·이동 제한·IPC |
| `src/main/server.ts` | 서버 연결 확인, 인증서 신뢰, 앱 전용 세션(`persist:muzplayer`) |
| `src/main/settings.ts` | 설정 저장(서버 목록, 창 위치, 단축키…) |
| `src/preload/preload.ts` | 서버 페이지에 `window.muzNative`, 연결 화면에 `window.muzConnect`, 미니 플레이어에 `window.muzMini` |
| `src/renderer/mini.html` | 미니 플레이어(커버·곡·⏮ ⏯ ⏭) |
| `src/renderer/connect.html` | 서버 주소·인증서·트레이·단축키 설정 화면 |

보안: `contextIsolation`·`sandbox` 켜짐, Node는 페이지에 노출하지 않음. 창은 연결한 서버의 페이지만 열고, 다른 링크(유튜브 등)는 기본 브라우저로 연다.

계획서: muzplayer 저장소의 `docs/windows_app_plan.md`.
