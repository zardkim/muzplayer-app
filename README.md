# muzplayer 앱 (Windows · Mac)

[muzplayer](https://github.com/zardkim/muzplayer)는 NAS에 두는 셀프호스팅 음악 플레이어입니다. 이 앱은 그 서버에 접속하는 **Windows·Mac용 데스크톱 앱**입니다. 창 안에는 서버의 웹 화면을 그대로 띄우고, 브라우저로는 안 되는 기능을 더합니다.

> English: a desktop client (Electron) for a [muzplayer](https://github.com/zardkim/muzplayer) server — tray / menu bar, global shortcuts, a mini player with a seek bar, a floating lyrics window, keeps playing with the window closed. Download from [Releases](https://github.com/zardkim/muzplayer-app/releases).

<img src="docs/mini.png" width="420" alt="미니 플레이어와 가사 창">

## 기능

| | |
|---|---|
| **창을 닫아도 재생** | Windows는 트레이, Mac은 메뉴 막대에서 계속 재생합니다. 메뉴에서 재생·일시정지·다음·이전을 하고, 지금 곡이 보입니다(맥은 아이콘 옆에 곡 이름) |
| **전역 단축키** | 다른 프로그램을 쓰는 중에도 조작합니다. 설정에서 바꾸거나 끌 수 있습니다 |
| **미니 플레이어** | 늘 다른 창 위에 떠 있는 작은 창(커버·곡·⏮ ⏯ ⏭)으로, 재생 중인 곡의 커버 색(또는 테마 색)을 따르고 가장자리를 끌어 크기를 바꿉니다. 재생 시간과 진행바가 나오고, 진행바를 누르거나 끌어 위치를 옮깁니다(누른 뒤 방향키로 5초씩). 음악에 맞춰 막대가 움직입니다. 곡에 뮤직영상이 있으면 영상 버튼이 나옵니다. 가사는 따로 떠 있는 창에 1줄(지금), 2줄(지금·다음) 또는 3줄(이전·지금·다음)로 나오고, 긴 줄은 넘겨서 다 보여 줍니다. 미니 플레이어를 최소화해도 가사 창은 그대로 남습니다(가사 창 메뉴에서 글자만 떠 있게 바꿀 수 있음). 커버를 누르면 앨범 커버 → 도는 CD → 레코드판(톤암이 판 위에) → 카세트테이프로 바뀌고(재생 중에만 돎, 재생 페이지의 표지 모양과 함께 바뀜 — 서버 0.94.3 이상), 곡 제목을 누르면 앱 창이 열립니다 |
| **가사 창 설정** | 잠금(클릭이 뒤로 통과), 글자 크기·투명도·배경 투명도(95%·글자만까지)·최소화하면 글자만·강조색(단색·그라데이션), 가사 없거나 일시정지면 숨기기, 화면 아래 가로로. 배경을 투명하게 해도 부르는 줄은 밝은 색으로 나와 어두운 화면에서 읽힙니다. 가사 창 우클릭이나 트레이 메뉴의 "가사 창"에서 바꿉니다 |
| **Windows 작업 표시줄** | 플레이어를 최소화하면 미니 플레이어가 대신 작업 표시줄에 남고, 미리보기에 ⏮ ⏯ ⏭ 버튼이 있습니다(트레이 메뉴에서 끌 수 있음) |
| **복사·붙여넣기** | 입력칸·선택한 글자·링크에서 우클릭하면 잘라내기·복사·붙여넣기·모두 선택·링크 주소 복사가 나옵니다. Mac에서는 ⌘와 함께 ⌃C·⌃V·⌃X·⌃A·⌃Z도 됩니다(가상머신의 Windows 키보드) |
| **미디어 키** | 키보드의 ⏯ ⏭ ⏮, Windows 미디어 카드, 맥 제어 센터의 "지금 재생 중" |
| **로그인할 때 열기** | 컴퓨터를 켜면 창 없이 트레이·메뉴 막대에만 뜹니다 |
| **앱 안에서 업데이트** | 새 버전이 있으면 사이드바에 알림이 나옵니다. **지금 업데이트**를 누르면 받아서 바꿔 넣고 다시 엽니다. 설정 → 버전 정보 → **업데이트 확인**으로 직접 확인할 수도 있습니다 |
| **원격 재생** | 앱이 떠 있으면 휴대폰·Siri·AI 비서에서 이 컴퓨터로 음악을 틉니다([외부 연동](https://github.com/zardkim/muzplayer/wiki/외부-연동)) |
| **서버 하나** | 처음에 서버 주소(예: `192.168.0.10:18150`, `https://music.example.com`)를 넣습니다. NAS가 직접 만든 https 인증서는 확인 후 그 인증서만 신뢰합니다 |

단축키 기본값:

| | Windows | Mac |
|---|---|---|
| 재생 / 일시정지 | Ctrl+Alt+Space | ⌃⌥⌘Space |
| 다음 곡 / 이전 곡 | Ctrl+Alt+→ / ← | ⌃⌥⌘→ / ← |
| 미니 플레이어 | Ctrl+Alt+M | ⌃⌥⌘M |

맥은 ⌃⌥Space가 입력 소스(한/영) 전환이라 ⌘을 더했습니다.

## 설치

[Releases](https://github.com/zardkim/muzplayer-app/releases)에서 받습니다.

### Windows

- `muzplayer-<버전>-x64.exe`를 실행합니다(관리자 권한 불필요, 사용자 폴더에 설치).
- 코드 서명을 하지 않아서 "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**을 누릅니다.
- 설치하지 않고 쓰려면 `muzplayer-<버전>-x64.zip`을 풀어 `muzplayer.exe`를 실행합니다.

### Mac

1. 내 맥에 맞는 dmg를 받습니다. 애플 메뉴 → 이 Mac에 관하여에서 확인합니다.
   - 인텔 맥: `muzplayer-<버전>-mac-x64.dmg`
   - M 칩 맥(Apple M…): `muzplayer-<버전>-mac-arm64.dmg`
2. dmg를 열고, 창 안의 `muzplayer`를 옆의 **Applications**(응용 프로그램) 폴더로 끌어 놓습니다.
3. **처음 실행하기 전에** 터미널에서 한 번 실행합니다. Apple 인증을 받지 않은 개인용 앱이라, 하지 않으면 열리지 않습니다.

   ```bash
   xattr -cr /Applications/muzplayer.app   # 인터넷에서 받은 표시 지우기
   ```

   터미널 대신, 한 번 열어 본 뒤 **시스템 설정 → 개인정보 보호 및 보안**의 **그래도 열기**를 눌러도 됩니다.
4. 앱을 열고 서버 주소를 넣습니다.

<details>
<summary>zip으로 설치하기</summary>

`muzplayer-<버전>-mac-x64.zip`이나 `-mac-arm64.zip`을 풀어 `muzplayer.app`을 **응용 프로그램** 폴더로 옮기고, 처음 실행하기 전에 터미널에서 실행합니다(zip의 앱은 서명되어 있지 않습니다).

```bash
xattr -cr /Applications/muzplayer.app                      # 인터넷에서 받은 표시 지우기
codesign --force --deep -s - /Applications/muzplayer.app   # M 칩 맥만: 이 맥에서 서명
```

</details>

그 다음 버전부터는 앱 안의 **지금 업데이트**로 받습니다. 이때는 3의 명령도 앱이 알아서 합니다.

### 필요한 서버 버전

| 기능 | muzplayer 서버 |
|---|---|
| 트레이·단축키로 재생 조작 | 0.16.1 이상 |
| 앱 안에서 업데이트 (Windows) | 0.67.3 이상 |
| 미니 플레이어 커버 | 0.84.0 이상 |
| 앱 안에서 업데이트 (Mac) | 0.85.0 이상 |
| 미니 플레이어 가사·테마 색, 플레이어 바의 미니 플레이어 버튼 | 0.85.1 이상 |
| 미니 플레이어 3줄 가사의 이전 줄 | 0.85.2 이상 |
| 사이드바의 새 버전 알림 | 0.85.4 이상 |
| 미니 플레이어의 뮤직영상 버튼 | 0.85.5 이상 |
| 설정의 업데이트 확인 | 0.85.6 이상 |
| 원격 재생 받기가 처음부터 켜짐 | 0.85.9 이상 |
| 미니 플레이어의 움직이는 막대, 커버 색 | 0.89.0 이상 |
| 미니 플레이어 진행바로 위치 이동 | 0.89.2 이상 |

그보다 오래된 서버에서도 창에서 쓰는 것은 그대로 됩니다.

설정 파일:
- Windows: `%APPDATA%\muzplayer\settings.json`
- Mac: `~/Library/Application Support/muzplayer/settings.json`

## 개발

Electron + TypeScript입니다.

```bash
npm ci
npm run typecheck
npm run build          # dist/ (main, preload, 연결 화면, 미니 플레이어)
npm start              # 이 컴퓨터에서 실행 (Windows·Mac·Linux)
```

### 설치 파일 만들기

리눅스에서 wine이 든 electron-builder 이미지로 Windows와 Mac용을 함께 만듭니다. 결과는 `release/`에 생깁니다.

```bash
docker run --rm -v "$PWD":/project -w /project electronuserland/builder:wine \
  bash -c "npm ci && npm run dist && npm run dist:mac-zip"
```

- `npm run dist`: Windows 설치 파일(NSIS)과 zip
- `npm run dist:mac-zip`: Mac zip(인텔·M 칩). 리눅스에서는 서명할 수 없어서 서명 없이 만듭니다
- 맥에서 직접 빌드하면(`npm run dist:mac`) 인증서 없이 ad-hoc 서명까지 되어, 그 맥에서는 바로 열립니다
- Mac dmg(인텔·M 칩)는 GitHub의 macOS 빌드 서버가 만듭니다(`.github/workflows/mac-dmg.yml`, ad-hoc 서명). GitHub에 릴리즈를 올리면 그 릴리즈에 자동으로 붙고, 지난 릴리즈는 Actions → Mac dmg → Run workflow에 태그를 넣어 만듭니다

### 구조

| 파일 | 하는 일 |
|---|---|
| `src/main/main.ts` | 창, 트레이(맥: 메뉴 막대), 단축키, 메뉴, 미니 플레이어, 로그인 항목, 업데이트, 이동 제한, IPC |
| `src/main/server.ts` | 서버 연결 확인, 인증서 신뢰, 앱 전용 세션(`persist:muzplayer`) |
| `src/main/settings.ts` | 설정 저장(서버, 창 위치, 단축키…) |
| `src/preload/preload.ts` | 서버 페이지에 `window.muzNative`, 연결 화면에 `window.muzConnect`, 미니 플레이어에 `window.muzMini`, 가사 창에 `window.muzLyrics` |
| `src/renderer/connect.html` | 서버 주소·인증서·창·단축키 설정 화면 |
| `src/renderer/mini.html` | 미니 플레이어(커버·곡·⏮ ⏯ ⏭·시간과 진행바·움직이는 막대) |
| `src/renderer/lyrics.html` | 가사 창(줄 수, 잠금, 투명도, 강조색) |

서버 쪽 짝은 muzplayer 웹 앱의 `frontend/src/native.ts`입니다. 그곳에서 지금 곡과 재생 위치·가사·색(테마나 커버)·막대 높이를 보내고, 트레이·단축키·미니 플레이어의 명령(위치 이동 포함)을 실행합니다.

**보안:**
- `contextIsolation`과 `sandbox`가 켜져 있고, Node는 페이지에 노출하지 않습니다.
- 창은 연결한 서버의 페이지만 열고, 다른 링크(유튜브 등)는 기본 브라우저로 엽니다.
- 업데이트는 서버가 알려 준 릴리즈 주소의 설치 파일(`.exe`)이나 이 맥에 맞는 zip만 받습니다.

## 라이선스

[GPL-3.0-or-later](LICENSE). muzplayer와 같습니다. 설치 파일에는 Electron(MIT)과 Chromium의 라이선스 문서가 함께 들어 있습니다.
