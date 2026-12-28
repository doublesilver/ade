# ADE

은석님이 오르카 대신 쓰시는 맥 앱. 여러 Claude 세션을 터미널로 띄우고, 세션들이 묻는 것을 결재함에 모아 답한다.
앱을 껐다 켜도 세션은 산다. 짜임과 지키는 것은 `DESIGN.md` 에 있다.

## 켜기

    npm install                        # 처음 한 번. 고친 터미널 부품을 입히고 화면을 묶는다
    npm start                          # 앱 없이 브라우저로 연다(127.0.0.1:4417). 켜져 있으면 화면만 연다
    node scripts/app.mjs build         # ~/.cache/ade/app 에 ADE.app 과 ADE Host.app 을 만든다
    node scripts/app.mjs install       # ~/Applications 에 넣는다. 켜져 있는 앱은 건드리지 않는다

화면 조작(`orca computer`)의 도우미만 만들 때는 `node scripts/app.mjs computer`(`dist/` 에 생긴다. 쓰려면 `ADE_COMPUTER_APP` 로 가리킨다).
`build` 와 `install` 에는 함께 들어간다. Xcode 의 swift 가 있어야 하고, 처음 쓰기 전에 시스템 설정에서 「ADE Computer Use」에
손쉬운 사용과 화면 기록을 허락하셔야 한다(`orca computer permissions` 가 안내 창을 연다).

서명은 `build --sign "Developer ID Application: …"` 로 한다. 이름을 안 주면 이 맥에서만 도는 서명이 붙고,
그 상태로 다시 만들면 맥이 준 권한(파일·네트워크)을 새로 물을 수 있다.

앱이 켜지면 서버를, 첫 터미널이 열리면 상주 프로세스를 스스로 띄운다. 맥의 권한을 창 앱이 아니라 ADE Host 에 붙이려면
`~/.local/state/gyeoljae/launchd` 라는 빈 파일을 둔다(그리고 ADE Host.app 이 `~/Applications` 에 있어야 한다).

## 손에 익힐 키

| 키 | 하는 일 |
|---|---|
| ⌥⌘T · ⌘N · ⌘T | 새 Claude · 폴더 골라 새 터미널 · 지금 폴더에 새 터미널 |
| ⌘I | 결재함과 보던 터미널을 오간다 |
| ⌘J | 터미널 옆에 그 세션의 카드를 연다 |
| ⌘⏎ · Esc · ↑ ↓ | 답 보내기 · 답 칸에서 나오기 · 카드 옮겨 다니기 |
| ⌘K | 세션·폴더 찾아가기. 「오르카」를 치면 옮겨 오기 |
| ⇧⌘[ · ⇧⌘] · ⌃1~9 · ⌃Tab | 세션 옮겨 다니기 |
| ⌘D · ⇧⌘D · ⌘[ · ⌘] · ⇧⌘⏎ | 나누기 · 칸 옮기기 · 한 칸만 크게 |
| ⌘W · ⇧⌘T | 닫기 · 닫은 세션 되살리기 |
| ⌘F · ⌘+ · ⌘- · ⌘0 | 찾기 · 글자 크기. 결재함과 터미널 가운데 보고 계신 쪽에 듣는다 |
| ⌘R · ⌘B | 이름 · 목록 접기 |

## 고칠 때

    npx tsc                            # 타입 검사
    node --test test/hub.test.ts       # 고친 자리의 시험만
    npm test                           # 전부. 진짜 크롬과 맥 앱까지 띄우므로 몇 분 걸리고 맥이 바빠진다
    npm run build                      # 화면만 다시 묶는다. 켜져 있는 화면은 알아서 다시 읽는다

- 화면(`web/`)은 묶기만 하면 바로 바뀐다.
- 서버(`src/`)는 서버 프로세스를 끄면 앱이 새 코드로 다시 띄운다. 세션은 그대로다.
- 상주 프로세스(`src/host.ts`)를 고치면 **그 뒤에 여는 세션부터** 새 프로세스로 간다. 도는 세션은 옛 프로세스가 끝까지 붙든다. 그래서 되도록 고치지 않는다.
- 맥 앱(`shell/`)은 다시 만들어 넣어야 바뀐다.
- 시험은 가짜 Claude(`test/fake-claude.mjs`)로 돈다. 진짜의 행동을 잘못 흉내 내면 시험은 초록인데 앱은 틀린다. 보내기를 고치면 진짜 Claude 로도 한 번 본다.

**Claude Code 판이 오르면** 먼저 볼 곳: 입력 칸 모양(`src/prompt.ts`), 뜨기 전에 막아서는 창(`src/hub.ts` 의 `GATES`), 대화 기록의 꼴(`src/transcript.ts`), 세션 등록부(`src/live.ts`). 2.1.358 에서 확인했다. 판이 오르면 `node test/real.ts` 로 진짜 Claude 를 띄워 한 번에 확인한다(1~3분).

## 탈이 났을 때

| 무엇이 | 어디를 |
|---|---|
| 화면이 안 뜬다 | `~/.local/state/gyeoljae/server.log`. 4417 을 다른 것이 쓰면 앱의 대기 화면에 그렇게 나온다 |
| 터미널이 안 열린다 | `~/.local/state/gyeoljae/host.log` |
| 세션이 끊겼다(맥이 꺼짐) | 목록 위의 「모두 되살리기」. 대화는 Claude 의 기록에 남아 있어 이어진다 |
| 배치·이름이 사라졌다 | 같은 폴더의 `tabs.json.broken-<때>` 와 `tabs.json.spare`. 깨진 파일은 지우지 않고 옆에 두고, 5분에 한 번 적어 둔 사본으로 되돌린다 |
| 열쇠를 새로 내고 싶다 | `token` 파일을 지우고 서버를 끈다. 앱은 새 열쇠를 스스로 읽고, 브라우저로 여신 화면은 다시 여셔야 한다 |

남기는 것은 전부 `~/.local/state/gyeoljae/`(본인만 읽기)에 있다. 보고 전문은 저장하지 않는다. 판정 결과(가린 물음 문장)와 붙이신 그림은 7일, 답하고 치운 표시·닫은 세션 목록·세션끼리의 편지는 30일, 아직 정하지 않으신 물음의 목록은 60일 둔다.

## 아는 한계

- 답이 접수됐는지는 대화 기록을 보고 안다. 3초 안에 안 보이면 「모름」이라 하고 다시 보내지 않는다.
- 대화를 이어 띄우면 Claude 가 추론 강도를 기본값으로 떨어뜨려, 기록에서 읽어 다시 넣어 준다. Ultracode 를 켜 두셨던 것까지 이어지는지는 모른다.
- 물음은 작은 모델(haiku)이 고르고 코드가 원문과 대조한다. 돌려 말한 물음은 놓칠 수 있어 보고 원문을 늘 함께 보인다.
- 하신 말씀으로 정해진 물음인지도 같은 모델이 가린다(지어낸 어려운 말씨 118건에서 114건 맞음). 정해진 것으로 본 물음은 카드에 적히니, 틀렸으면 그 카드의 답 칸에 쓰시면 된다.
- 비밀값 가리기는 완전하지 않다. 처음 보는 꼴은 지나갈 수 있다.
- 다른 세션이 이미 처리한 물음은 모른다. 「이미 처리함」으로 치우시면 된다.
- 앱이 꺼져 있거나 판정이 실패하는 동안 말씀을 세 차례 넘게 주고받으시면, 그 앞 보고에서 물은 것은 결재함에 다시 올라오지 않는다.

## 오르카를 걷어낼 때

옮겨 오기(`src/orca.ts`)와 그것을 부르는 곳, `src/auto.ts` 의 오르카 확인, `web/windows.ts` 의 옮겨 오기 창, `bin/orca` 의 `pass()` 를 지운다.
`src/bots.ts` 의 「오르카에서 옮겨 오기」 아래도 지운다. 봇은 옮길 때 복사해 왔으므로 `~/.orca/bots` 에 기대지 않는다. 지우기 전에 아직 옮기지 않은 봇이 없는지 본다.
`~/orca/workspaces`(진짜 저장소가 들어 있다)와 `~/.claude/themes/orca.json`(테마) 은 앱을 지워도 남겨 둔다.
`bin/orca` 자체는 남긴다. 세션들이 쓰는 `orca …` 명령이 이것으로 돈다(정품 없이 도는 것은 `test/crew-live.test.ts` 가 본다).

이 저장소 밖에서 함께 고칠 것(2026-12-22 에 찾은 것이라, 지우기 전에 한 번 더 찾는다):

- `~/.claude/skills` 의 orca-cli · orca-computer-use · orchestration · orca-per-workspace-env, 본문이 orca 명령인 `/team` · `/team-status`
- `~/.zshrc` 의 orca-* 함수들(ow · ot 포함)
- `~/.config/dev-tools/danger-guard.sh` 의 `ORCA_PANE_KEY` 안내. 이 앱도 같은 이름의 변수를 넣으므로 당장 깨지지는 않는다
- `/usr/local/bin/orca` 링크(끊긴 링크가 된다)
- `ingstory-env` 에서 orca 를 부르는 스크립트: `docs/evidence/kait-sms-audit-2026-10/accel-2026-11-20/wake-timer/kait-wake.sh`, `.coord/tools/kait-sessions-peek.sh`, `docs/evidence/header-door-open-2026-10-02/e2e.sh`, `tools/codex-web-workers`
- 오르카가 심은 훅(Claude 18개 · Codex 9개)과 `~/.claude/keybindings.json` 의 ctrl+alt+g. 오르카가 켜져 있으면 다시 써 넣을 수 있으니 끈 뒤에 지운다
- ccr 의 「오르카가 1번 칸의 계정을 바꾼다」는 전제. 그 뒤로는 `/login` 이나 ccr 로 관리한다
- `orca computer`(맥 앱 화면 조작)의 대신할 것

터미널 부품의 고침(`patches/`)은 오르카(MIT, `patches/LICENSE-orca.txt`)에서 가져왔다.
