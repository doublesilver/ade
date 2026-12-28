import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mask, MASKED } from '../src/mask.ts';

// 값은 전부 지어낸 것이다. 열쇠 꼴은 저장소 검사에 걸리지 않게 이어 붙여 만든다
const j = (...x: string[]) => x.join('');
const PEM = j('-----BEGIN ', 'PRIVATE KEY-----\nMIIEabcd1234\nWXYZ5678\n-----END ', 'PRIVATE KEY-----');
const LEAK: [string, string, string][] = [
  ['이름=값', 'password=Zebra7788!', 'Zebra7788!'],
  ['조사 뒤', '새 비밀번호는 Zebra7788입니다', 'Zebra7788'],
  ['다음 줄', '비밀번호\nZebra7788!', 'Zebra7788!'],
  ['빈 줄 건너', '비밀번호\n\nZebra7788!', 'Zebra7788!'],
  ['제목 아래 표', '## 비밀번호\n\n| 기기 | 값 |\n|---|---|\n| 1호 | Zebra7788! |', 'Zebra7788!'],
  ['표의 열', '| 계정 | 비밀번호 |\n|---|---|\n| admin | zebra |', 'zebra'],
  ['표의 줄', '| 항목 | 값 |\n|---|---|\n| 비밀번호 | 4821 |', '4821'],
  ['빗금 뒤', 'id/pw: admin/Zebra7788', 'Zebra7788'],
  ['DB 주소', '접속은 mysql://shop:Zebra7788@db.example/main 입니다', 'Zebra7788'],
  ['짧은 숫자', '기기 비번 482', '482'],
  ['PIN', 'PIN 4821 로 엽니다', '4821'],
  ['PASS=', 'PASS=zebrafish', 'zebrafish'],
  ['영문만', '비밀번호는 zebrafish 입니다', 'zebrafish'],
  ['짧은 섞임', '비번은 a1b2 예요', 'a1b2'],
  ['굵은 글씨', '비밀번호: **Zebra7788**', 'Zebra7788'],
  ['키 꼴', j('값은 sk', '-abcdefghijkl1234 입니다'), 'abcdefghijkl1234'],
  ['결제 키 꼴', j('sk', '_live_abcdefghijkl1234'), 'abcdefghijkl1234'],
  ['깃허브 꼴', j('github', '_pat_abcdefghijklmnop1234'), 'abcdefghijklmnop1234'],
  ['AWS 비밀키 꼴', j('aB3/dEf', 'GhIjKlMnOpQrStUvWxYz0123456789+/xY').slice(0, 40), 'GhIjKlMnOp'],
  ['Bearer', 'Authorization: Bearer abc.def-123456', 'def-123456'],
  ['PEM 본문', PEM, 'MIIEabcd1234'],
  ['주소의 토큰', 'https://example.com/a?token=zebra99&x=1', 'zebra99'],
  ['팀뷰어 번호', '추가로 998 877 665\n7k22pq 팀뷰어 접속이 왜 안 되죠', '998 877 665'],
  ['팀뷰어 비밀번호', '추가로 998 877 665\n7k22pq 팀뷰어 접속이 왜 안 되죠', '7k22pq'],
  ['주민번호 꼴', '확인 900101-1234567', '1234567'],
  ['카드 꼴', '카드 1234-5678-9012-3456', '9012'],
  ['계좌 꼴', '계좌번호는 110-234-567890 입니다', '567890'],
  ['붙여 쓴 이름', 'clientSecret: Zebra7788', 'Zebra7788'],
  ['붙여 쓴 이름 2', '{"dbPassword": "zebrafish"}', 'zebrafish'],
  ['API 키', 'API 키: zebra7788abc', 'zebra7788abc'],
  ['인증키', '인증키는 Zebra7788 입니다', 'Zebra7788'],
  ['16진수 비밀번호', '비밀번호는 a1b2c3d4 입니다', 'a1b2c3d4'],
  ['16진수 토큰', '토큰은 0123456789abcdef0123456789abcdef01234567', '89abcdef'],
  ['한글로 시작', '비밀번호: 고양이7788!', '고양이7788'],
  ['다음 줄 영문만', '비밀번호\nzebrafish', 'zebrafish'],
  ['nsec 키', j('nsec', '1abcdefghijklmnopqrstuvwxyz0123456789'), 'abcdefghij'],
  ['웹훅 주소', j('https://hooks.slack', '.com/services/T000/B000/zebra7788'), 'zebra7788'],
  ['mysql -p', 'mysql -u shop -pZebra7788 main', 'Zebra7788'],
  ['curl -u', "curl -u shop:Zebra7788 https://example.com", 'Zebra7788'],
  ['서명 주소', 'https://b.example/x?X-Amz-Signature=0123abcd4567', '0123abcd'],
  ['붙여 쓴 카드', '카드 4111111111111111', '4111111111'],
  ['붙여 쓴 주민번호', '확인 9001011234567', '9001011234567'],
  ['쿠키', 'PHPSESSID=q8f7a6b5c4d3e2f1a0zz 로 확인', 'q8f7a6b5'],
  ['쿠키 줄', 'Cookie: theme=dark; sid=q8f7a6b5c4d3; lang=ko', 'q8f7a6b5'],
  ['쿠키에 든 긴 값', `cookie: gyeoljae=${'0123456789abcdef'.repeat(3)}`, '89abcdef'],
  ['이름 없는 접속 주소', 'redis://:Zebra7788@cache.example:6379/0', 'Zebra7788'],
  ['비밀번호에 @ 가 든 접속 주소', 'mysql://shop:Ze@bra7788@db.example/main', 'bra7788'],
  ['PGPASSWORD', 'PGPASSWORD=Zebra7788 psql -h db.example', 'Zebra7788'],
  ['붙여 쓴 대문자 이름', 'DBPASSWORD=zebrafish', 'zebrafish'],
  ['…_KEY', 'ENCRYPTION_KEY=zebra7788abcdef', 'zebra7788'],
  ['sshpass', "sshpass -p 'Zebra 7788' ssh a@b.example", '7788'],
  ['redis-cli', 'redis-cli -h cache.example -a zebrafish ping', 'zebrafish'],
  ['docker login', 'docker login -u deploy -p zebrafish registry.example', 'zebrafish'],
  ['X-Auth 머리글', 'curl -H "X-Auth: Zebra7788zz" api.example/v1', 'Zebra7788'],
  ['Authorization 16진수', `Authorization: ${'0123456789abcdef'.repeat(2)}`, '89abcdef'],
  ['토스 결제 비밀키', j('live_', 'sk_zebraAbCdEf1234567890'), 'zebraAbCdEf'],
  ['구글 비밀', j('GOCSPX', '-zebra7788abcdefghij'), 'zebra7788'],
  ['serviceKey 주소', 'https://a.example/x?serviceKey=zebra7788abcdef', 'zebra7788'],
  ['영문만, 바꿨다는 말', '비번은 zebrafish로 바꿨습니다', 'zebrafish'],
  ['한글과 숫자', '비번은 고양이7788 입니다', '고양이7788'],
  ['공동현관', '공동현관 비밀번호는 #1234* 입니다', '1234'],
  ['계정 / 값', '계정: admin@example.com / zebra7788', 'zebra7788'],
  ['백틱', '비밀번호 `zebrafish`', 'zebrafish'],
  ['인자가 길게 앞선 docker login', `docker login ${'--log-level debug '.repeat(60)}-p zebrafish registry.example`, 'zebrafish'],
  ['인자가 길게 앞선 mysql', `mysql ${'--set-var=a=b '.repeat(60)}-pZebra7788 main`, 'Zebra7788'],
  ['멀리 떨어진 값', `password:${' '.repeat(120)}zebrafish`, 'zebrafish'],
  ['별표로 둘러싼 이름', `password${'*'.repeat(20)}: zebrafish`, 'zebrafish'],
  ['줄을 이은 mysql', 'mysql -h db.example \\\n  -u shop \\\n  -pZebra7788 main', 'Zebra7788'],
  ['줄을 이은 redis-cli', 'redis-cli -h cache.example \\\n  -a zebrafish ping', 'zebrafish'],
  ['줄을 이은 docker login', 'docker login -u deploy \\\n  -p zebrafish registry.example', 'zebrafish'],
  ['깃발과 값 사이에서 줄을 이음', 'redis-cli -h cache.example -a \\\n  zebrafish ping', 'zebrafish'],
  ['mariadb -p', 'mariadb -u shop -pzebrafish main', 'zebrafish'],
  ['curl -u 에 붙여 쓴 값', 'curl -ushop:zebrafish https://example.com', 'zebrafish'],
  ['curl 깃발을 모아 쓴 값', 'curl -sSu shop:zebrafish https://example.com', 'zebrafish'],
  ['curl -u 의 빈칸 든 값', 'curl -s -u "shop:correct horse" https://example.com', 'horse'],
  ['-port 뒤의 -p', 'mysql -port=3306 -pZebra7788 main', 'Zebra7788'],
  ['mysql -p 의 빈칸 든 값', "mysql -u shop -p'correct horse' main", 'horse'],
  ['dbPass', "dbPass: 'zebrafish'", 'zebrafish'],
  ['dbPwd', 'const dbPwd = "fake-zebrafish"', 'zebrafish'],
  ['dbpassword', 'dbpassword=zebrafish', 'zebrafish'],
  ['userpw', 'userpw=zebrafish', 'zebrafish'],
  ['rootpw', 'rootpw: zebrafish', 'zebrafish'],
  ['MYSQLPASS', 'MYSQLPASS=zebrafish', 'zebrafish'],
  ['passphrase', 'passphrase: zebrafish', 'zebrafish'],
  ['serviceKey', 'serviceKey=zebrafishabcdef', 'zebrafish'],
  ['AccountKey', 'AccountName=shop;AccountKey=zebraAbC/dEf+gh==;EndpointSuffix=x', 'zebraAbC'],
  ['대문자로 시작하는 이름', 'ClientSecret: zebrafish', 'zebrafish'],
  ['IDENTIFIED BY', "CREATE USER 'shop'@'%' IDENTIFIED BY 'correct horse'", 'horse'],
  ['IDENTIFIED WITH … BY', "ALTER USER shop IDENTIFIED WITH caching_sha2_password BY 'zebrafish'", 'zebrafish'],
  ['Atlassian 꼴', j('ATATT', '3xFfGF0zebra-7788_abcdefghij=0123ABCD'), 'zebra-7788'],
  ['Bitbucket 꼴', j('ATBB', 'zebra7788abcdefghijkl'), 'zebra7788'],
  ['허깅페이스 꼴', j('hf', '_zebraAbCdEfGhIjKlMnOpQrStUvWx'), 'zebraAbCd'],
  ['Vault 꼴', j('hvs', '.zebraAbCdEfGhIjKlMnOpQrSt'), 'zebraAbCd'],
  ['SendGrid 꼴', j('SG', '.zebraAbCdEfGhIjKlMnOp.zebraAbCdEfGhIjKlMnOpQrStUvWxYz'), 'zebraAbCd'],
  ['구글 접근 토큰 꼴', j('ya29', '.zebraAbCdEfGhIjKlMnOpQr'), 'zebraAbCd'],
  ['KakaoAK', `Authorization: KakaoAK ${'0123456789abcdef'.repeat(2)}`, '89abcdef'],
  ['텔레그램 봇 토큰', j('https://api.telegram.org/bot123456789', ':AAzebraAbCdEfGhIjKlMnOpQrStUvWxYz0 로 보냅니다'), 'zebraAbCd'],
  ['디스코드 웹훅', j('https://discord', '.com/api/webhooks/123456789012345678/zebra-AbCdEf_1234'), 'zebra-AbC'],
  ['슬랙 워크플로 웹훅', j('https://hooks.slack', '.com/workflows/T000/A000/1234/zebra7788'), 'zebra7788'],
  ['슬랙 트리거 웹훅', j('https://hooks.slack', '.com/triggers/T000/1234/zebra7788'), 'zebra7788'],
  ['빈칸이 든 비밀번호', 'password: "fake horse battery"', 'horse'],
  ['빈칸이 든 비밀번호, 작은따옴표', "dbPassword = 'fake horse battery'", 'battery'],
  ['빈칸이 든 비밀번호, 대문자 이름', 'PGPASSWORD="fake horse battery" psql', 'battery'],
  ['다른 따옴표가 든 비밀번호', `password: "fake's zebrafish"`, 'zebrafish'],
  ['따옴표를 풀어 쓴 JSON', String.raw`curl -d "{\"token\": \"correct horse\"}"`, 'horse'],
  ['꼴 이름으로 시작하는 비밀번호', 'password: "null horse battery"', 'horse'],
  ['꼴 이름으로 시작하는 붙여 쓴 이름의 값', 'clientSecret: nullzebra', 'zebra'],
  ['꼴 뒤에 이어진 값', 'password:string;dbpass=zebrafish', 'zebrafish'],
  ['꼴 적은 상수', 'const password: string = "zebrafish"', 'zebrafish'],
  ['pass 뒤 숫자로 시작하는 값', 'pass 128zebra', '128zebra'],
  ['pass 네 자리', 'pass 4821', '4821'],
  ['여섯 자리 토큰', '토큰 482913', '482913'],
  ['소문자 $ 로 시작하는 값', "mysql -u shop -p'$zebrafish' main", 'zebrafish'],
  ['점이 든 비밀번호', 'password: correct.zebrafish', 'zebrafish'],
  ['쉼표가 든 DB_PASS', 'DB_PASS=correct,zebrafish', 'zebrafish'],
  ['세 자리 DB_PASS', 'DB_PASS 482', '482'],
  ['다음 줄의 세 자리 pass', 'pass\n482', '482'],
  ['값이 다음 줄로 접힌 sshpass', 'sshpass -p\nzebrafish ssh a@b.example', 'zebrafish'],
  ['날짜 뒤의 계좌', '계좌 이체 2026-12-28 110-234-567890', '567890'],
  ['PHP 배열', "'password' => 'zebrafish',", 'zebrafish'],
  ['PHP 배열, 붙여 쓴 이름', '"db_pass"=>"fake horse", "host" => "db"', 'horse'],
  ['PHP 배열, 다른 따옴표가 든 값', `'userPw' => "it's zebrafish",`, 'zebrafish'],
  ['PHP 상수', "define('DB_PASSWORD', 'zebrafish');", 'zebrafish'],
  ['PHP 상수, 키', `define( "AUTH_KEY", 'fake horse battery' );`, 'battery'],
  ['Go 대입', 'dbToken := "zebrafish"', 'zebrafish'],
  ['글자와 견줌', "if ($user_pw === 'zebrafish') {", 'zebrafish'],
  ['XML', '<password>zebrafish</password>', 'zebrafish'],
  ['XML 속성과 앞이름', '<db:dbPassword encrypted="false">fake horse</db:dbPassword>', 'horse'],
  ['SQL 의 PASSWORD()', "SET PASSWORD FOR 'shop'@'%' = PASSWORD('zebrafish');", 'zebrafish'],
  ['passcode', 'passcode: zebrafish', 'zebrafish'],
  ['signingKey', 'signingKey: zebrafish', 'zebrafish'],
  ['쉼표가 든 붙여 쓴 이름의 값', 'PGPASSWORD=correct,zebrafish', 'zebrafish'],
  ['쉼표가 든 낙타 이름의 값', 'dbPassword=correct,zebrafish', 'zebrafish'],
  ['쌍반점이 든 값', 'JWT_SECRET=correct;zebrafish', 'zebrafish'],
  ['세로줄이 든 값', 'DB_PASSWORD=correct|zebrafish', 'zebrafish'],
  ['별표가 든 값', 'JWT_SECRET=Ze12*bra34xyz', 'bra34xyz'],
  ['별표가 든 소문자 이름의 값', 'password=Zeb*rafish!', 'rafish'],
  ['숫자 뒤에 별표가 든 값', '비밀번호: 7788*zebra', 'zebra'],
  ['조사 뒤, 별표가 든 값', '비밀번호는 Zebra*7788 입니다', '7788'],
  ['docker 의 다른 인자 뒤 login', 'docker --context build login -u deploy -p zebrafish registry.example', 'zebrafish'],
  ['mongosh -p', 'mongosh -u shop -p zebrafish --host db.example', 'zebrafish'],
  ['podman login', 'podman login -u deploy -p zebrafish registry.example', 'zebrafish'],
];
for (const [name, text, secret] of LEAK) test(`가린다: ${name}`, () => { const m = mask(text); assert.ok(!m.includes(secret), m); assert.ok(m.includes(MASKED), m); });
for (const p of ['010-1234-5678', '010.1234.5678', '+82 10-1234-5678', '01012345678']) test(`전화번호 가운데를 가린다: ${p}`, () => assert.equal(mask(`점주 ${p}`), '점주 010-****-5678'));

test('값 안의 구분 글자까지 가려도 다음 이름부터는 그대로 둔다', () => {
  for (const [text, want] of [
    ['PGPASSWORD=zebra7788;PGHOST=db.example psql', `PGPASSWORD=${MASKED};PGHOST=db.example psql`],
    ['connect(host=h,dbPassword=zebra7788,timeout=30)', `connect(host=h,dbPassword=${MASKED},timeout=30)`],
    ['**PGPASSWORD=zebra7788** 로 바꿨습니다', `**PGPASSWORD=${MASKED}** 로 바꿨습니다`],
    ['비밀번호 1234* 입니다', `비밀번호 ${MASKED} 입니다`],
  ]) assert.equal(mask(text), want);
});

const KEEP = [
  'password: string|null', 'dbPassword: string|undefined;', 'dbPass: cfg.db_pass,port', 'docker --context build login --password-stdin registry.example',
  '!2127 병합 뒤 운영에 배포할까요?', '비용은 월 4달러 안팎입니다', '비밀번호 변경 화면을 고쳤습니다. 2026-12-23 에 반영합니다', '매장 1711 의 입장 기록 23건',
  '비밀번호 규칙은 https://example.com/docs/12345 에 있습니다', '토큰 1234개를 썼습니다. 1711번 매장에 배포할까요?', '암호화 모듈 AES256 을 운영에 v1.2.3 로 배포할까요?',
  '비번 정책은 5000원 할인과 관계없습니다', 'secret 관리: AWS ap-northeast-2', '**dev 서버**에 남은 옛 로그 106개(비밀번호가 찍힌 것)를 지울까요?', '비밀번호 화면 커밋 8974dcc 를 !2158 로 올렸습니다',
  'pass: 523/523 통과', '토큰: 1,540,000 사용', '시각 1766455200000 에 끝남', 'const accessToken = process.env.TOKEN', 'API 키는 그대로 두었습니다', '비밀번호: 변경 화면 12건을 봤습니다',
  '토큰 3개를 더 썼습니다', 'key 를 눌러 주세요', '전 구간 암호화를 켰습니다', '비밀번호는 bcrypt로 바꿨습니다', '비밀번호를 env로 변경할까요?', '비밀번호 `password` 컬럼을 지울까요?', '비밀번호 `reset_password` 함수를 고쳤습니다',
  '비밀번호 #1234 이슈를 닫았습니다', '비밀번호는 매장1711 에서만 바뀝니다', '계정: admin@example.com / 2026-12-23 만료', 'SORT_KEY=created_at 으로 정렬합니다', 'PGPASSFILE 을 씁니다', 'OPENAI_API_KEY 는 비어 있습니다',
  'sshpass -p "$SERVER_VALUE" ssh', 'sshpass -p 옵션은 쓰지 않습니다', 'docker login -p 대신 --password-stdin 을 씁니다', '쿠키 만료는 30일입니다', 'Authorization: 헤더를 붙였습니다', 'http://localhost:3000/a 와 a@b.example', '"http://localhost:3000","a@b.example"',
  'https://example.com/list?sort=key&page=2', '세션 sess_id 칸을 추가했습니다', 'live_sk_ 로 시작하는 키만 씁니다', '배포 키 화면을 정리했습니다', '비번을 바꾸실 수 있게 했습니다',
  '토큰 약 154만, haiku-5.5 로 돌렸습니다', '이머니 639,200원은 이미 송금하셨는지 알려 주십시오', '로그인 정보 화면은 PICK-1234 에서 고쳤습니다',
  'pass 128', 'ℹ tests 1174\nℹ suites 0\nℹ pass 1174\nℹ fail 0', 'pass: 1174, fail: 0', 'pass 1174/1174', '토큰 45000', '토큰 45000 을 썼습니다', '토큰 154000 사용', 'token: string', '(token: string, id: number) => void', 'password: string;\nname2: string;', 'password: z.string()',
  'password: z.string().min(8).max(64),\nemail: z.string()', 'token: process.env.TOKEN', 'dbPass: string', '계좌 이체 2026-12-28', '계좌 이체 2026-12-01 - 2026-12-28 내역', 'bypass: enabled', 'BYPASS=enabled', 'mysql -port=3306 main', 'password: "", name: "zebra fish"', 'the row is identified by its id',
  'const loginPw = row.login_pw;', 'save({ userPw: body?.userPw, id })', 'password: req.body.password,', `grep -E '^DB_SECRET=' "$F" | cut -d= -f2- | tr -d "'"`, 'mariadb -h db.example -uroot -p"$PW" -e "select 1"', String.raw`"{\"token\": null, \"pin\": false, \"id\": 1}"`,
  'mariadb -h db.example -p"$(cat "$F")" main',
  `'password' => 'required|string|min:8',`, `'password' => 'hashed',`, `'password' => env('DB_PASSWORD', ''),`, `'token' => '토큰',`, `'type' => 'password',`, 'tokens.map(token => verify(token))', 'password === confirmPassword', `$pw == ''`, 'if (r.pass === "yes" && r.pass !== "skip")', `if (token === 'null') {`,
  '<password></password>', '<password>${db.password}</password>', `define('DB_PASSWORD', getenv('DB_PASSWORD'));`, `define('PASSWORD_BCRYPT', '2y');`, 'mongosh -u shop --host db.example',
  '20261228:nightly-report-for-every-store-in-seoul', 'hf_hub_download_with_retry 를 부릅니다', j('token', ': "비밀번호를 다시 입력해 주세요"'),
];
for (const k of KEEP) test(`그대로 둔다: ${k.slice(0, 22)}`, () => assert.equal(mask(k), k));
test('두 번 가려도 같다', () => { for (const [, text] of LEAK) assert.equal(mask(mask(text)), mask(text)); });

test('명령줄과 DB 문장에 쓴 값은 이름이 비었거나 변수여도 가린다', () => {
  for (const v of ['fakewordonly', 'fakepass12', 'fake!Pass#9']) for (const f of [
    (x: string) => `curl -u :${x} http://x.kr`, (x: string) => `curl -u "$U:${x}" http://x.kr`, (x: string) => `curl -u \${U}:${x} http://x.kr`, (x: string) => `curl --proxy-user me:${x} http://x.kr`, (x: string) => `curl -U me:${x} http://x.kr`,
    (x: string) => `http -a me:${x} x.kr/api`, (x: string) => `mysql8 -uroot -p${x} shop`, (x: string) => `CREATE USER shop IDENTIFIED BY ${x};`, (x: string) => `alter user shop identified by ${x}`,
    (x: string) => `SET PASSWORD FOR 'a'@'%' = '${x}';`, (x: string) => `FROM x\nENV DB_PASSWORD ${x}\nRUN y`,
  ]) assert.ok(!mask(f(v)).includes(v), f(v));
  for (const s of ['curl -u "$U:$P" http://x.kr', 'curl -u "${U}:${P}" http://x.kr', 'curl --negotiate -u : http://x.kr', 'curl -u :$TOKEN http://x.kr', 'http localhost:3000 -a', 'mysql8 --port 3306 -p', 'user stories identified by the team', 'create user stories identified by the team', 'the ENV PASSWORD is required', "CREATE USER 'a' IDENTIFIED BY <비번>", 'CREATE USER a IDENTIFIED BY :pw', "SET PASSWORD = '〔가림〕'"]) assert.equal(mask(s), s);
  for (const s of ['curl -u ', 'curl -u $U: ', 'http -a ', 'CREATE USER ', 'ALTER USER a IDENTIFIED BY ', 'SET PASSWORD ', 'ENV PASSWORD\n', 'a:']) { const at = performance.now(); mask(`curl -u "${s.repeat(10_000)}`); assert.ok(performance.now() - at < 3000, s); }
});

test('코드에 적어 둔 기본값은 이름이 어느 쪽에 있든 가린다', () => {
  for (const v of ['fakewordonly', 'fakepass12', 'fake!Pass#9']) for (const f of [
    (x: string) => `secret: process.env.JWT_SECRET || '${x}',`, (x: string) => `const key = import.meta.env.VITE_API_KEY ?? "${x}";`, (x: string) => `process.env['DB_PASSWORD'] || '${x}'`,
    (x: string) => `const dbPassword = process.env.X || '${x}';`, (x: string) => `const dbPassword = conf['x.y'] ?? '${x}';`, (x: string) => `os.getenv("DB_PASSWORD", "${x}")`, (x: string) => `os.environ.get("DB_PASSWORD") or "${x}"`,
    (x: string) => `'pw' => env('DB_PASSWORD', '${x}'),`, (x: string) => `getenv('DB_PASSWORD') ?: '${x}'`, (x: string) => `ENV.fetch("DB_PASSWORD", "${x}")`, (x: string) => `let password: string | null = "${x}"`,
  ]) assert.ok(!mask(f(v)).includes(v), f(v));
  for (const s of ["const token = req.token || 'none';", "error.password || 'Please enter your password.'", "t.password || 'Password'", "if (!token || role === 'administrator') {", 'user.password ?? null', 'token || "토큰이 없습니다"', 'secret or "api key" is needed', "token ? 'yes-please-1' : 'b'"]) assert.equal(mask(s), s);
  // 이름만 끝없이 이어진 글에서도 멎지 않는다
  for (const s of ['token = ', 'token || ', 'password: string | ', 'get("token", ', "secret: a 'b "]) { const at = performance.now(); mask(s.repeat(10_000)); assert.ok(performance.now() - at < 3000, s); }
});

test('같은 꼴이 길게 이어지는 글에도 앱이 멎지 않는다', () => {
  // 되풀이에 한도가 없던 때는 이 가운데 하나가 몇십 초에서 몇 분까지 걸렸다
  const N = 200_000, long = (pre: string, unit: string, post = '') => pre + unit.repeat(N / unit.length) + post;
  for (const s of [long('', 'X-'), long('', 'ID.'), long('비밀번호: ', '*'), long('비밀번호: ', '"'), long('비밀번호 ', ' '), long('비밀번호 ', '\n'), long('password ', '!', 'a'), long('password ', '.', 'a'), long('password ', '('), long('token=', 'Authorization:'), long('', '비번='), long('', '비번=가나다라 '), long('', '비밀번호: '), long('비밀번호', ' ', '#12'), long('', '계정 '), long('계정', ' ', 'a@b'), long('', 'docker login '), long('', 'redis-cli '), long('', 'mysql '), long('', 'password' + ' '.repeat(300)), long('', 'mysql '), long('', 'redis-cli '), long('', 'mysql \\\n'), long('', 'curl -u'), long('curl ', ' -ua'), long('', 'password:"'), long('password: "', 'a '), long('', 'identified with '), long('', '1234567:'), long('', '계좌 2026-12-28 '), long('', 'dbPass'), long('', 'pass 1 '), long('', `'pw' => "`), long('', `'pw' `), long(`define('`, 'x'), long('', `define('pw', `), long('', 'pw := "'), long('', 'pw-'), long('pw', ' '), long('<', 'pw'), long('', '<pw '), long('', '<pw>a'), long('<pw>', 'a'), long('', 'PASSWORD('), long(`PASSWORD('`, 'a'), long('', 'mongosh ')]) {
    const at = performance.now();
    mask(s);
    assert.ok(performance.now() - at < 3000, `${JSON.stringify(s.slice(0, 20))}: ${Math.round(performance.now() - at)}ms`);
  }
});
