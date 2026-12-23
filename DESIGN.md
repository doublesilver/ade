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
- 줄 이름은 은석님이 붙이신 이름 → 카드 제목 → 첫 지시 → 등록부 이름 차례로 고른다. 등록부 이름은 「ㄱㄱ (Branch 8)」처럼 쓸모없는 것이 많다.
- `other_<sid>`: 다른 앱(오르카)에서 돌다가 닫힌 세션. 「닫은 세션」에 올려 두고 고르시면 여기서 이어 연다. ⇧⌘T 는 여기서 닫은 것만 되연다.

## 서버 안의 자리

| 파일 | 맡은 일 |
|---|---|
| `hub.ts` | 여럿을 하나로 모은다: 탭·줄·카드·우편·자동 처리. 화면에 보낼 `View` 와 `Board` 를 만든다 |
| `terms.ts` | 상주 프로세스들과 잇는 줄 |
| `live.ts` `sources.ts` | 세션 등록부, 대화 기록, 오르카에서 읽어 오는 것 |
| `transcript.ts` `cards.ts` `judge.ts` `check.ts` | 대화 기록 → 마지막 보고 → 판정 → 카드. 물음은 원문에 있는 문장만 쓴다 |
| `prompt.ts` | Claude 의 입력 칸을 읽는다. **Claude 화면 모양에 기대는 곳은 여기뿐이다.** Claude 판이 오르면 여기부터 본다 |
| `send.ts` | 카드의 답을 입력 칸에 넣고, 대화 기록에 적힌 것을 보고서야 「보냄」이라 한다 |
| `mail.ts` `cli.ts` `desk.ts` | 세션 사이 편지와 대역 명령 |
| `auto.ts` | 때맞춰 살피다가 할 일이 있으면 세션을 띄워 맡긴다(Buzz 티켓) |
| `git.ts` | 폴더의 브랜치. git 을 부르지 않고 HEAD 파일만 읽는다 |

`POST /api/` 가 받는 것: `new` `close` `reopen` `revive` `name` `resize` `order` `send` `put` `orca` `auto` `ticket` `picture`.
`/ws` 로 받는 것: `watch` `unwatch` `type` `size` `ack` `look`. 보내는 것: `hello` `view` `board` `snap` `out` `size` `exit` `gone`.

## 터미널 안의 환경변수

`PATH` 맨 앞에 `<저장소>/bin`, `ORCA_CLI_COMMAND=<저장소>/bin/orca`(정품 orca 를 불러도 대역으로 넘어온다), `ORCA_TERMINAL_HANDLE=term_…`,
`ORCA_PANE_KEY=<탭 uuid>:<터미널 uuid>`(danger-guard 가 Claude 세션을 알아보는 표시), `ADE_SOCK=<상태 폴더>/cli.sock`. 물려받은 나머지 `ORCA_*`·`CLAUDE_CODE_*` 는 지운다.

## 대역 명령과 서버 (`cli.sock`, HTTP over unix socket)

`POST /cli` 본문 `{"argv":[…],"cwd":"…","from":"term_…"|"","stdin":"…"|null}` → `application/x-ndjson` 한 줄에 하나씩
`{"out":"…"}`(표준출력), `{"err":"…"}`(표준오류), 마지막에 `{"code":0}`. 연결이 끊기면 서버는 기다림을 거두고 편지를 읽은 것으로 치지 않는다.
표준입력은 `--body-file -` 처럼 실제로 필요할 때만 읽어 보낸다. 파일 경로는 부른 쪽 폴더를 기준으로 `bin/orca` 가 읽는다.

- `src/cli.ts`: `serveCli(path: string, desk: Desk): Promise<{ mail: Mail; close(): void }>`. 서버가 켜질 때 한 번 부른다.
- `src/mail.ts`: 편지함(SQLite, `mail.db`)과 도착 알림. `Desk`(`src/desk.ts`)만 보고 돈다.
  쓰다 만 글이 있으면 알림을 미룬다. 3분 동안 자판을 안 치셨으면 Ctrl+S 로 글을 치워 두고 알린다(알림이 나가면 Claude 가 되돌려 놓는다).
  치워 둔 글이 이미 있거나 `!` 로 시작하는 글이면 기다린다. 물음 창이 떠 있어도 기다린다.
- 우리가 맡는 묶음: `orchestration`(check·send·reply·inbox), `terminal`(list·read·send), `skills get orchestration`.
  그 밖(`computer`·`automations`·`worktree` …)은 정품 오르카가 깔려 있는 동안 `ORCA_*` 를 지운 환경으로 정품을 부른다. 없으면 까닭을 적고 실패한다.

## 서버와 맥 앱 (contract 1)

- `conn.json` 0600: `{"url":"http://127.0.0.1:4417","token":"…"}`. 서버가 켜질 때 쓴다(다른 이름으로 쓴 뒤 rename).
- 맥 앱은 요청마다 `Authorization: Bearer <token>` 을 붙인다. 브라우저는 한 번짜리 주소로 쿠키를 받는다. 서버는 Host·Origin 도 본다.
- `GET /shell/events` 는 text/event-stream. 붙자마자 지금 숫자를 한 번 준다.
  `{"type":"badge","count":3}` · `{"type":"notify","id":"…","title":"…","body":"…","path":"/s/term_…"}` · `{"type":"reload"}`
- 화면이 쓰는 것: `window.ade?.contract`, `ade.hide()`, `ade.onGoto((path) => …)`, `ade.openExternal(url)`, `ade.pathOf(file)`. 없으면 보통 브라우저로 보고 그대로 돈다.
- 단축키는 화면이 잡는다. 메뉴는 ⌘C ⌘V ⌘X ⌘A ⌘Z ⌘H ⌘M ⌘Q ⌃⌘F 만 갖는다.
- 서버가 안 떠 있으면 맥 앱이 `src/boot.ts` 의 `startServer()` 와 같은 길로 띄운다. 이미 떠 있으면 붙기만 한다.
- 상주 프로세스는 `src/boot.ts` 의 `startHost(소켓 경로)` 로 띄운다. `~/Applications/ADE Host.app` 이 있으면 launchd 로(권한이 창 앱이 아니라 Host 에 붙게), 없으면 그냥 띄운다(시험·개발).

## 자동 처리

`autos.json` 에 적힌 것을 `every` 분마다 살핀다(`check` 를 돌려 끝난 코드 0 = 할 일 있음, 1 = 없음, 그 밖 = 살피지 못함).
할 일이 있으면 세션을 하나 띄워 지침을 건넨다. 앞 세션이 일하거나 확인창에서 기다리는 동안은 또 띄우지 않는다.
처음 켰을 때 오르카의 자동화를 **꺼진 채로** 옮겨 적는다. 켤 때는 오르카 쪽을 끄고, 꺼진 것을 다시 읽어 확인한 뒤에만 켠다.
세 번 잇달아 못 살피면 한 번 알리고, 두 시간에 여섯 번을 띄웠는데도 할 일이 남으면 스스로 멈추고 알린다.

## 지키는 것

1. 앱·서버를 껐다 켜도 세션은 산다. 앱이 스스로 세션을 닫거나 재우지 않는다.
2. 카드의 물음·근거·추천은 원문 문장 그대로다. 못 찾으면 못 찾았다고 보인다.
3. 답은 은석님이 누르셨을 때만 나간다. 물음 하나에 한 번이고, 접수됐는지 모르면 「모름」이라 하고 다시 보내지 않는다.
4. 확인창이 떠 있는 터미널에는 기계가 Enter 를 치지 않는다.
5. 다른 세션의 편지·알림은 은석님 말로 세지 않는다.
6. 비밀값은 가린 뒤에만 카드와 판정 모델로 나간다.
7. 모르는 것을 0 이나 「끝남」으로 보이지 않는다. 하던 일을 끝맺지 못하고 멈춘 세션은 「손이 필요한 것」에 올린다.
