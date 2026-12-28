# 오르카에서 가져온 것

출처: <https://github.com/stablyai/orca> 태그 `v1.4.320`, MIT (`LICENSE`). `src/…`·`native/…` 는 원본과 같은 자리다.
`orca computer` 를 오르카 없이 돌리려는 것이고, 잇는 쪽은 `src/computer/` 다.
`computer-blocked-key-combos.ts` 의 목록은 원본 주석대로 vercel-labs/agent-desktop(Apache-2.0)에서 온 것이다.

## 원본과 다른 곳

모든 TS: 상대 import 에 `.ts` 를 붙였다(Node 가 빌드 없이 읽도록). 화면에 보이는 이름 `Orca` 를 `ADE` 로 바꿨다.
`cli/arguments/flags.ts` 는 안 쓰는 함수 셋을 뺐다. 스크린샷 폴더는 `ade-computer-use`, 바꾸는 변수는 `ADE_COMPUTER_SCREENSHOT_TMPDIR`.

원본이 아닌 대체 파일(첫 줄에 「ADE 대체」): `cli/runtime/*`, `cli/dispatch`, `cli/workspace-selection`, `cli/orchestration`,
`cli/discovery/command-suggestion.ts`, `cli/arguments/shell-command-quote.ts`, `cli/hosts/*`, `cli/browser`, `cli/output/cli-error.ts`,
`shared/remote-runtime`.

Swift(`native/computer-use-macos`):

- 부르는 쪽 확인: 오르카의 명령줄·번들 이름 대조 → 같은 사용자 + 토큰(0600). 도우미가 팀 서명이면 같은 팀(하드닝 런타임 조건은 뺐다).
  그래서 팀 서명한 판은 `orca computer` 가 같은 서명의 `ADE Host.app` 안 node 로 다시 돈다.
- `--idle-timeout <초>`: 연결이 끊겨도 살아 있다가, 조용하면 소켓·토큰 폴더를 치우고 꺼진다.
- 수동 접근성 모드를 켜는 앱에 `kr.ingstory.ade` 를 더했다. 권한 안내 창에 한국어를 더했다.
- 전역 비밀값 검사가 코드 선언을 비밀값으로 잘못 보는 두 줄만 모양을 바꿨다(`let token: String?`, typealias `AXElementFactory`).
- 시험은 `AgentPeerSigningPolicyTests.swift` 만 바꿨다. `swift test --package-path vendor/orca/native/computer-use-macos --scratch-path dist/swift`

가져오지 않은 것: 리눅스·윈도우 provider, 런타임 서버·사이드카, 팀 정책, 권한 초기화(`tccutil`).
