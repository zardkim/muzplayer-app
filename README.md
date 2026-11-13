# muzplayer for Windows

NAS에서 돌아가는 [muzplayer](https://gitea.nurilab.pe.kr/nuricom/muzplayer) 서버에 접속하는 Windows 클라이언트 앱(Electron).
창 안에는 서버의 웹 앱을 그대로 띄우고, 브라우저로는 안 되는 Windows 기능을 더한다.

- **트레이:** 창을 닫아도 트레이에서 계속 재생. 트레이 메뉴(재생·일시정지·다음·이전·열기·서버 바꾸기·종료), 툴팁에 지금 곡
- **전역 단축키:** 다른 프로그램을 쓰는 중에도 Ctrl+Alt+Space(재생/일시정지), Ctrl+Alt+→/←(다음/이전). 연결 화면에서 바꾸거나 끔
- **미디어 키·Windows 미디어 카드:** 키보드의 ⏯ ⏭ ⏮, 작업 표시줄의 미디어 카드
- **작업 표시줄 진행 막대:** 지금 곡의 재생 위치
- **서버:** 하나만 등록. 등록되면 연결 화면에 큰 서버 타일로 보이고 누르면 접속(바꾸기·삭제는 그 아래). NAS가 직접 만든 https 인증서는 확인 후 그 인증서만 신뢰
- **한 번만 실행:** 두 번 열면 기존 창이 앞으로
- **업데이트:** 서버 설정 → 홈 화면에 추가의 '지금 업데이트'를 누르면 최신 설치 파일을 받아 조용히 설치(`/S --updated --force-run`)하고 새 버전으로 다시 열림. 0.3.0부터(그 전 버전은 한 번 직접 설치)
- 로그인·다운로드는 앱 전용으로 보관(PC의 크롬·엣지와 따로)

서버는 0.16.1 이상이어야 트레이·단축키가 재생을 조작한다(서버 웹 앱의 `src/native.ts`). 그 아래 버전에서도 창에서 쓰는 것은 그대로 된다.

## 설치

릴리스의 `muzplayer-<버전>-x64.exe`를 받아 실행한다(관리자 권한 불필요, 사용자 폴더에 설치).
코드 서명을 하지 않아 처음 실행할 때 "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**을 누른다.
설치하지 않고 쓰려면 `muzplayer-<버전>-x64.zip`을 풀어 `muzplayer.exe`를 실행한다.

설정 파일: `%APPDATA%\muzplayer\settings.json`

## 개발

```bash
npm install
npm run typecheck
npm run build          # dist/ (main, preload, 연결 화면)
npm start              # 이 PC(리눅스·Windows)에서 실행
```

### Windows 설치 파일 만들기 (리눅스에서)

wine이 든 electron-builder 이미지로 만든다. 결과는 `release/`.

```bash
docker run --rm -v "$PWD":/project -w /project electronuserland/builder:wine \
  bash -c "npm ci && npm run dist"
```

## 구조

| 파일 | 하는 일 |
|---|---|
| `src/main/main.ts` | 창·트레이·단축키·메뉴·이동 제한·IPC |
| `src/main/server.ts` | 서버 연결 확인, 인증서 신뢰, 앱 전용 세션(`persist:muzplayer`) |
| `src/main/settings.ts` | 설정 저장(서버 목록, 창 위치, 단축키…) |
| `src/preload/preload.ts` | 서버 페이지에 `window.muzNative`, 연결 화면에 `window.muzConnect` |
| `src/renderer/connect.html` | 서버 주소·인증서·트레이·단축키 설정 화면 |

보안: `contextIsolation`·`sandbox` 켜짐, Node는 페이지에 노출하지 않음. 창은 연결한 서버의 페이지만 열고, 다른 링크(유튜브 등)는 기본 브라우저로 연다.

계획서: muzplayer 저장소의 `docs/windows_app_plan.md`.
