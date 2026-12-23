# ADE 짜임

오르카를 걷어내고 은석님이 매일 쓰실 맥 앱. 여러 Claude 세션을 띄우고, 지켜보고, 답하는 일을 한다.
세션 하나가 한 줄이고, 줄을 누르면 그 세션의 카드(묻는 것)와 터미널을 본다. 편집기·변경 비교·할 일·플러그인은 만들지 않는다.

## 조각

| 조각 | 자리 | 바뀌는 때 |
|---|---|---|
| 상주 프로세스 | `src/host.ts` | 거의 안 바뀐다. 터미널을 붙들고만 있다. 고치면 새 세션만 새 프로세스로 간다 |
| 서버 | `src/server.ts` 와 그 아래 | 자주. 다시 켜도 세션은 산다 |
| 화면 | `web/*.ts` → `public/app.js`(esbuild) | 매일 |
| 맥 앱 | `shell/` | 몇 달에 한 번. 창·메뉴·알림·Dock 숫자만 |
| 대역 명령 | `bin/orca` | 거의 안 바뀐다. 받은 인자를 서버에 넘기고 돌려받은 글을 찍는다 |

상태는 전부 `~/.local/state/gyeoljae/`(0700, 파일은 0600). 시험에서는 `GYEOLJAE_STATE` 로 바꾼다.

## 이름

- 터미널 번호: `term_<uuid>`. 상주 프로세스·서버·화면·대역 명령이 모두 같은 번호를 쓴다.
- 탭: 터미널 하나에서 넷까지를 나란히 놓은 것. 작업공간은 따로 없고 폴더가 곧 묶음이다.
- 세션 번호(sid)는 Claude 의 것이고, 터미널 번호와 다르다. ccr 이 계정을 바꾸거나 `/clear` 하면 sid 는 바뀌고 터미널 번호는 그대로다.

## 터미널 안의 환경변수

`PATH` 맨 앞에 `<저장소>/bin`, `ORCA_CLI_COMMAND=<저장소>/bin/orca`(정품 orca 를 불러도 대역으로 넘어온다), `ORCA_TERMINAL_HANDLE=term_…`,
`ORCA_PANE_KEY=<탭 uuid>:<터미널 uuid>`(danger-guard 가 Claude 세션을 알아보는 표시), `ADE_SOCK=<상태 폴더>/cli.sock`. 물려받은 나머지 `ORCA_*`·`CLAUDE_CODE_*` 는 지운다.

## 대역 명령과 서버 (`cli.sock`, HTTP over unix socket)

`POST /cli` 본문 `{"argv":[…],"cwd":"…","from":"term_…"|"","stdin":"…"|null}` → `application/x-ndjson` 한 줄에 하나씩
`{"out":"…"}`(표준출력), `{"err":"…"}`(표준오류), 마지막에 `{"code":0}`. 연결이 끊기면 서버는 기다림을 거두고 편지를 읽은 것으로 치지 않는다.
표준입력은 `--body-file -` 처럼 실제로 필요할 때만 읽어 보낸다. 파일 경로는 부른 쪽 폴더를 기준으로 `bin/orca` 가 읽는다.

- `src/cli.ts`: `serveCli(path: string, desk: Desk): Promise<{ mail: Mail; close(): void }>`. 서버가 켜질 때 한 번 부른다.
- `src/mail.ts`: 편지함(SQLite, `mail.db`)과 도착 알림. `Desk`(`src/desk.ts`)만 보고 돈다.
- 우리가 맡는 묶음: `orchestration`(check·send·reply·inbox), `terminal`(list·read·send), `skills get orchestration`.
  그 밖(`computer`·`automations`·`worktree` …)은 정품 오르카가 깔려 있는 동안 `ORCA_*` 를 지운 환경으로 정품을 부른다. 없으면 까닭을 적고 실패한다.

## 서버와 맥 앱 (contract 1)

- `conn.json` 0600: `{"url":"http://127.0.0.1:4417","token":"…"}`. 서버가 켜질 때 쓴다(다른 이름으로 쓴 뒤 rename).
- 맥 앱은 요청마다 `Authorization: Bearer <token>` 을 붙인다. 브라우저는 한 번짜리 주소로 쿠키를 받는다. 서버는 Host·Origin 도 본다.
- `GET /shell/events` 는 text/event-stream. 붙자마자 지금 숫자를 한 번 준다.
  `{"type":"badge","count":3}` · `{"type":"notify","id":"…","title":"…","body":"…","path":"/s/term_…"}` · `{"type":"reload"}`
- 화면이 쓰는 것: `window.ade?.contract`, `ade.hide()`, `ade.onGoto((path) => …)`, `ade.openExternal(url)`. 없으면 보통 브라우저로 보고 그대로 돈다.
- 단축키는 화면이 잡는다. 메뉴는 ⌘C ⌘V ⌘X ⌘A ⌘Z ⌘H ⌘M ⌘Q ⌃⌘F 만 갖는다.
- 서버가 안 떠 있으면 맥 앱이 `src/boot.ts` 의 `startServer()` 와 같은 길로 띄운다. 이미 떠 있으면 붙기만 한다.
- 상주 프로세스는 `src/boot.ts` 의 `startHost(소켓 경로)` 로 띄운다. `~/Applications/ADE Host.app` 이 있으면 launchd 로(권한이 창 앱이 아니라 Host 에 붙게), 없으면 그냥 띄운다(시험·개발).

## 지키는 것

1. 앱·서버를 껐다 켜도 세션은 산다. 앱이 스스로 세션을 닫거나 재우지 않는다.
2. 카드의 물음·근거·추천은 원문 문장 그대로다. 못 찾으면 못 찾았다고 보인다.
3. 답은 은석님이 누르셨을 때만 나간다. 물음 하나에 한 번이고, 접수됐는지 모르면 「모름」이라 하고 다시 보내지 않는다.
4. 확인창이 떠 있는 터미널에는 기계가 Enter 를 치지 않는다.
5. 다른 세션의 편지·알림은 은석님 말로 세지 않는다.
6. 비밀값은 가린 뒤에만 카드와 판정 모델로 나간다.
7. 모르는 것을 0 이나 「끝남」으로 보이지 않는다.
