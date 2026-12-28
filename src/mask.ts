// 비밀값으로 보이는 것은 화면에도 판정 모델에도 내보내지 않는다. 지우지 않고 가렸다고 표시한다.
// 완전하지 않다. 처음 보는 꼴의 값은 지나갈 수 있으므로, 이 화면을 남에게 보여 줄 때는 믿지 말 것.
export const MASKED = '〔가림〕';

const luhn = (n: string) => [...n].reverse().reduce((sum, c, i) => { const d = Number(c) * (i % 2 ? 2 : 1); return sum + (d > 9 ? d - 9 : d); }, 0) % 10 === 0;

// 명령 하나는 역슬래시로 이은 줄까지다. 명령을 찾을 때마다 뒤를 다시 훑지 않게, 명령부터 끝까지 한 번에 떼어 그 안에서 값을 찾는다
const LINE = String.raw`[^\n]*(?:(?<=\\\r?)\n[^\n]*)*`, GAP = String.raw`(?:[ \t=]|\\\r?\n){0,99}`;
const VALUE = String.raw`(?:\\?"[^"\n]+"|\\?'[^'\n]+'|\\?["']?[^\s"'\x60]+)`, NOVALUE = String.raw`(?!\\?["']?[$<가-힣-]|\\\r?\n)`;
const command = (name: string, flag: string, value = VALUE): [RegExp, (...m: string[]) => string] => {
  const re = new RegExp(`(${flag})${value}`, 'g');
  return [new RegExp(String.raw`\b${name}\b${LINE}`, 'g'), (line) => line.replace(re, (_, a) => a + MASKED)];
};
const DATE = String.raw`(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!-?\d)`;

// 되풀이에는 위쪽 한도를 둔다. 한도가 없으면 「X-X-X-…」 같은 글 하나에 몇 분씩 걸리고, 그동안 앱 전체가 멎는다
const SHAPES: [RegExp, (...m: string[]) => string][] = [
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g, () => MASKED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{12,}|\bxox[abeps]-[\w-]+|\b[srp]k[-_][\w-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bglpat-[\w-]{10,}|\bnpm_\w{20,}|\bAIza[\w-]{20,}|\bnsec1[0-9a-z]{20,}|\b(?:live|test)_g?[sc]k_\w{10,}|\bGOCSPX-[\w-]{10,}|(?<=hooks\.slack\.com\/(?:services|workflows|triggers)\/|discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/)[\w/-]+|\beyJ[\w-]{10,}\.[\w.-]+/g, () => MASKED],
  // Atlassian·Bitbucket, 허깅페이스(밑줄이 또 나오면 함수 이름), Vault, SendGrid, 구글 접근 토큰, 텔레그램 봇(주소에서는 bot 에 붙어 나온다)
  [/\bAT(?:ATT|CTT|BB)[\w=-]{16,}|\bhf_[A-Za-z0-9]{20,}|\bhv[sbr]\.[\w-]{16,}|\bSG\.[\w-]{16,}\.[\w-]{16,}|\bya29\.[\w-]{16,}|(?<!\d)\d{6,12}:(?=[\w-]{0,40}[A-Z])[\w-]{30,}/g, () => MASKED],
  // AWS 비밀키 꼴: 대문자·소문자·숫자가 섞인 40자
  [/(?<![\w/+=.-])(?=[A-Za-z0-9/+]*[a-z])(?=[A-Za-z0-9/+]*[A-Z])(?=[A-Za-z0-9/+]*\d)[A-Za-z0-9/+]{40}(?![\w/+=.-])/g, () => MASKED],
  // 접속 주소. 이름이 비어 있기도 하고(redis://:값@), 비밀번호에 @ 가 들어 있기도 해서 마지막 @ 까지 본다
  [/(?<=:\/\/)(?:[^\s/:@"'<>]*:(?!〔)[^\s/"'<>]+|[^\s/:@]+:(?!\d+["'])[^\s/@]+)(?=@)/g, () => MASKED],
  [/(\b(?:set-)?cookie["']?\s*[:=]\s*)([^\n]+)/gi, (_, a, v) => a + v.replace(/((?<!max-age)=\s*)(?![$({>=`]|[^\s;,"'`]*\()(?=[^\s;,"'`]*\d|[^\s;,"'`]{16})[^\s;,"'`]{6,}/gi, (_x, eq: string) => eq + MASKED)],
  [/(\b(?:PHPSESSID|JSESSIONID|connect\.sid|gyeoljae|sess(?:ion)?_?id)=)[\w%.:+/-]{8,}/gi, (_, a) => a + MASKED],
  [/\b(Bearer|Basic|KakaoAK)(\s+)(?=\S*[\d=])[\w.+/=~-]{8,}/gi, (_, a, b) => `${a}${b}${MASKED}`],
  [/(\bAuthorization["']?\s*:\s*["']?|\bX-[\w-]{0,60}(?:Auth|Token|Key|Secret)[\w-]{0,60}["']?\s*:\s*["']?)(?!(?:Bearer|Basic)\b)(?=[^\s"'|]{0,400}\d)[^\s"'|가-힣〔]{8,}/gi, (_, a) => a + MASKED],
  [/([?&](?:[\w-]*(?:token|secret|passw(?:or)?d)|(?:service|api|access|auth|client|encrypt|crypto)[_-]?key|key|pw|sig|signature|code|auth|access_token|x-amz-signature|x-amz-security-token|x-amz-credential)=)[^&\s)]+/gi, (_, a) => a + MASKED],
  // 명령줄에 쓴 값: sshpass -p 값, redis-cli -a 값, docker login -p 값, mysql -p값, curl -u 이름:값
  [new RegExp(String.raw`(\bsshpass(?:\s|\\\r?\n){1,99}-p(?:\s|\\\r?\n){0,99})${NOVALUE}${VALUE}`, 'g'), (_, a) => a + MASKED],
  command('redis-cli', String.raw`\s(?:-a|--pass)${GAP}${NOVALUE}`),
  command(String.raw`(?:(?:docker|podman)(?:[\s\\]{1,99}--?[\w-]{1,40}(?:[ =][\w.:/@-]{1,200})?){0,5}[\s\\]{1,99}login|mongo(?:sh|dump|restore)?)`, String.raw`\s(?:-p|--password)${GAP}${NOVALUE}`),
  command('(?:mysql(?:dump|admin|import|check|sh|pump|\\d{1,3})?|mariadb(?:-dump|-admin)?)', String.raw`\s-p(?!\\\r?\n|(?:ort(?:=\d+)?|rint0?|ath|rune)(?:\s|$)|\\?"?\$(?:\(|(?:[A-Z_]+|\{[A-Z_]+\})\\?"?(?:\s|$)))`),
  // 이름이 없거나(-u :값) 변수면(-u "$U:값") 값까지 변수인 것은 그대로 둔다
  ...[['curl', '-[A-Za-z]{0,9}[uU]|--(?:proxy-)?user'], [String.raw`(?:https?|xhs?)(?=\s)`, '-a|--auth']].map(([name, flag]) => command(name, String.raw`\s(?:${flag})${GAP}\\?["']?(?:[\w.@+-]{1,200}:|(?:\$\w{1,60}|\$\{\w{1,60}\})?:(?!\$))`, String.raw`(?:(?<="[\w.@+$\{\}-]{0,200}:)[^"\n]+|(?<='[\w.@+$\{\}-]{0,200}:)[^'\n]+|[^\s"']+)`)),
  [/(\s(?:-u|--user)[ =]["']?[\w.@-]+:)[^\s"']+/g, (_, a) => a + MASKED],
  // 따옴표가 없으면 「identified by the team」 같은 글이다
  [/(\bIDENTIFIED\s{1,99}(?:WITH\s{1,99}[\w"'`]{1,99}\s{1,99})?(?:BY|AS)\s{1,99}(?:PASSWORD\s{1,99})?)\\?(?:"[^"\n]+"|'[^'\n]+')/gi, (_, a) => a + MASKED],
  // 오라클은 따옴표 없이도 쓴다. 사용자를 만들거나 고치는 문장 안에서만 본다
  [/(\b(?:CREATE|ALTER)\s{1,9}USER\b[^\n;]{0,200}?\bIDENTIFIED\s{1,99}BY\s{1,99})(?!["'〔<$:{]|(?:VALUES|PASSWORD|RANDOM|the|an?|our|your|their|each)\b)[^\s;"']{3,}/gi, (_, a) => a + MASKED],
  [/(\bSET\s{1,9}PASSWORD\b[^=\n]{0,200}=\s{0,9})(?:"(?!〔)[^"\n]+"|'(?!〔)[^'\n]+')/gi, (_, a) => a + MASKED],
  // Dockerfile 의 빈칸으로 가른 꼴
  [/(^[ \t]{0,20}ENV[ \t]{1,9}[A-Z0-9_]{0,60}(?:PASSWORD|PASSWD|PASS|PWD|SECRET|TOKEN)[ \t]{1,9})(?![$<〔])[^\s〔]{4,}/gm, (_, a) => a + MASKED],
  [/(\bPASSWORD\(\s{0,9})(?:"(?!\$)[^"\n]+"|'(?!\$)[^'\n]+')/g, (_, a) => a + MASKED],
  [/(?<!\d)\d{6}-[1-8]\d{6}(?!\d)/g, () => MASKED],
  // 붙여 쓴 주민번호. 1600000000000 ~ 1799999999999 는 시각(밀리초)이라 뺀다
  [/(?<!\d)(?!1[67]\d{11})\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[1-8]\d{6}(?!\d)/g, () => MASKED],
  [/(?<!\d)[3-69]\d{15}(?!\d)/g, (n) => (luhn(n) ? MASKED : n)],
  [/(?<!\d)\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{4}(?!\d)/g, () => MASKED],
  [/(?<!\d)(?:\+82[- .]?1|01)[016789][- .]?\d{3,4}[- .]?(\d{4})(?!\d)/g, (_, tail) => `010-****-${tail}`],
  // 이체한 날짜는 계좌번호가 아니지만, 그 뒤에 계좌번호가 올 수 있다
  [new RegExp(String.raw`(계좌(?:\s*번호)?[^\d\n]{0,14}(?:${DATE}[^\d\n]{0,14}){0,3})(?!${DATE})\d[\d -]{7,}\d`, 'g'), (_, a) => a + MASKED],
];

// 시험 결과(pass 128, pass 1174 다음에 fail)와 쓴 양(토큰 45000)은 값이 아니다. 네 자리 PIN 과 여섯 자리 일회용 번호는 구별되지 않으므로 가린다
const END = String.raw`(?![\w!@#$%^&+=~-]|\.\w)`;
const PASSED = String.raw`(?!(?:[ \t]\d{1,3}|[ \t:=]{1,3}\d{1,6}(?=\/\d|\s{0,9}[,·/|]?\s{0,9}(?:ℹ\s)?(?:fail|skip|실패)))${END})`;
const USED = String.raw`(?!(?:[ \t]\d{5}|[ \t]?:?[ \t]?\d{1,6}000)${END})`;
const EN = `(?<![A-Za-z])(?:password|passwd|passphrase|passcode|pwd|pw|(?<=[_-])pass|pass${PASSED}|pin|secret(?:[_ -]?(?:access[_ -]?)?key)?|(?:api|access|private|service|account|signing|encryption)[_ -]?key|credential|token${USED})(?![A-Za-z])`;
const KO = `(?:API|액세스|인증|접근|개인|서비스|배포)\\s*키|비밀\\s*(?:번호|키)|비번|패스워드|암호(?!화)|인증\\s*번호|접속\\s*번호|시크릿|토큰${USED}`;
// 이름과 값 사이. JSON 을 글에 넣으면 따옴표 앞에 역슬래시가 붙고, 코드에는 꼴(: string =)이 낀다
const EQ = String.raw`["'\x60*)\]\\]{0,99}\s{0,400}[:=]\s{0,400}(?:str(?:ing)?\s{0,9}=\s{0,99})?["'\x60*\\]{0,99}`;
// 따옴표로 연 값은 빈칸이 있어도 닫는 따옴표까지. 빈 따옴표("")의 뒤쪽이나 grep 'PW=' 의 닫는 것을 여는 것으로 보면 다음 글이 가려진다
const INSIDE = ['"', "'", '\\x60'].map((q) => String.raw`(?<=${q})(?<!${q}\\?${q})(?![가-힣〔\s,;)\]}]|\$[({]|\\?${q})[^${q}\n]{3,}(?=${q})`).join('|');
/** 값 안에 낀 구분 글자(DB_PASSWORD=a,b;c*d). 뒤에 딴 글이 붙어 있으면 값이 이어지는 것이고, 「;Database=」 처럼 다음 이름이 오면 거기서 끝난다 */
const INNER = String.raw`[*|,;](?=[^\s"'\x60*|,;〔〕])(?![\w.-]{1,40}\s?[:=])`;
// clientSecret, dbPassword, dbpass 처럼 붙여 쓴 이름. 대소문자를 가려야 해서 따로 본다. bypass·compass 는 낱말이다
const CAMEL = new RegExp(String.raw`(\b[A-Za-z][A-Za-z0-9]*(?:(?<!(?:[Bb]y|[Cc]om|[Ss]ur|[Tt]res))[Pp]ass(?:word|wd|phrase|code)?|[Pp]wd|[Pp]w|[Ss]ecret|[Tt]oken|(?:[Aa]pi|[Ss]ecret|[Aa]ccess|[Pp]rivate|[Ss]ervice|[Aa]ccount|[Ss]igning|[Ee]ncryption)[Kk]ey)${EQ})(${INSIDE}|[^\s"'\x60*|,;〔〕](?:[^\s"'\x60*|,;〔〕]|${INNER}){3,})`, 'g');
// PGPASSWORD, ENCRYPTION_KEY 처럼 붙여 쓴 대문자 이름. …_KEY 는 정렬 기준 같은 것도 있어 값처럼 생겼을 때만. DB_PASS 처럼 떨어진 것은 아래 ASSIGNED 가 쉼표까지 본다
const UPPER = new RegExp(String.raw`(\b[A-Z][A-Z0-9_]*(PASSWORD|PASSWD|PASSPHRASE|(?<!_|BY|COM)PASS|(?<!_)(?:PWD|PW)|SECRET|TOKEN|(?:API|SECRET|ACCESS|PRIVATE|SERVICE|ACCOUNT)KEY|_AUTH|_KEY)${EQ})(?![$<{])(${INSIDE}|[^\s"'\x60*|,;가-힣〔〕](?:[^\s"'\x60*|,;가-힣〔〕]|${INNER}){3,})`, 'g');
// 이름과 값이 둘 다 따옴표나 태그에 든 꼴: 'password' => '값', define('DB_PASS', '값'), token := "값", <password>값</password>
const NAMED = String.raw`[\w.-]{0,60}?(?:pass(?:word|wd|phrase|code)?|pwd|pw|secret|token|(?:api|access|private|service|secret|account|auth|signing|encryption)[_-]?key)`;
const LITERAL = new RegExp(String.raw`(\bdefine\(\s{0,9}["']${NAMED}["']\s{0,9},\s{0,9}|["']${NAMED}["']\s{0,9}=>\s{0,9}|(?<![\w.-])${NAMED}\s{0,9}(?::=|[!=]==?)\s{0,9})("[^"\n]{3,}"|'[^'\n]{3,}')`, 'gi');
const TAGGED = new RegExp(String.raw`(<(?:\w{1,30}:)?${NAMED}(?:\s[^<>\n]{0,200})?>)([^<\n]{3,})(?=</)`, 'gi');
// 코드에 적어 둔 기본값: process.env.JWT_SECRET || '값', os.getenv('DB_PASSWORD', '값'), dbPassword = 설정 ?? "값", password: string | null = "값"
const SPARE = new RegExp(String.raw`((?<![\w.-])${NAMED}["'\x60)\]]{0,4}(?:\s{0,9}[:=][^"'\x60\n]{0,80}?(?:["'\x60][\w.-]{1,60}["'\x60][)\]]{0,2})?)?\s{0,9}(?:\|\||\?\?|\?:|\bor\b)\s{0,9}|\b(?:(?:get)?env|fetch|get)\(\s{0,9}["']${NAMED}["']\s{0,9},\s{0,9}|(?<![\w.-])${NAMED}\??\s{0,9}:\s{0,9}[\w<>[\]| ]{1,60}=\s{0,9})("[^"\n]{4,}"|'[^'\n]{4,}'|\x60[^\x60\n]{4,}\x60)`, 'gi');
/** 값 대신 두는 짧은 낱말(none·missing)이나 사람에게 보이는 문장 */
const says = (v: string) => /^(?:[a-z]{1,8}|[a-z']+(?:[ ,.!?-]+[a-z']+)+[.!?]*)$/i.test(v);
/** 값 자리에 온 것이 값이 아니라 규칙·꼴 이름·변수·사람에게 보이는 글인가 */
const meant = (v: string) => /^(?:[가-힣〔$%{]|(?:required|nullable|sometimes|confirmed|hashed|encrypted|hidden|text|password|passwd|pass|pw|token|secret)(?:$|[|:]))/i.test(v) || code(v);
const LABEL = `(?:${EN}|${KO})`;
const UNIT = '\\s?(?:개|건|원|번|년|월|일|분|초|시간|시|회|자|명|만|천|억|배|%|k\\b)';
// 이름표 바로 뒤에 : 나 = 로 붙은 값은 모양을 따지지 않는다. 다만 한 낱말짜리 이름(지역·환경)은 뺀다
const ASSIGNED = new RegExp(`(${LABEL}${EQ})(?![\\d,.]+${UNIT})(${INSIDE}|[^\\s"'\`*|가-힣〔〕](?:[^\\s"'\`*|가-힣〔〕]|${INNER}){2,})`, 'gi');
// 「비밀번호는 a1b2」처럼 조사나 빈칸으로 이어진 값은 값처럼 생겼을 때만
const ADJACENT = new RegExp(`(${LABEL}(?:은|는|이|가|을|를)?["'\`*(]{0,99}\\s{0,400}["'\`*(]{0,99})((?:[A-Za-z0-9!@#$%^&+=~?_.-]|(?<=\\w)\\*(?=\\w)){3,})(?![A-Za-z0-9!@#$%^&+=~?_.-])(?!${UNIT})(?=(\\s?(?:입니다|이에요|예요|이다)(?![가-힣]))?)`, 'gi');
// 한글로 시작하는 비밀번호. 숫자가 둘 이상 섞였을 때만
const HANGUL = new RegExp(`(${LABEL}["'\`*)\\]]{0,99}\\s{0,400}[:=]\\s{0,400}["'\`*]{0,99})(?=[^\\s]{0,200}\\d{2})([가-힣][가-힣A-Za-z0-9!@#$%^&+=~?_.-]{3,})`, 'gi');
// 사람이 쓰는 비밀번호 이름. 영문만으로 된 값은 뜻이 있는 낱말과 구별되지 않으므로, 값이라고 말하는 꼴(「…로 바꿨습니다」, 따옴표로 감싸고 끝남)일 때만 가린다
const PW = '(?:비밀\\s*번호|비번|패스워드|암호(?!화))';
const WORD = /^(?:password|passwd|passcode|pw|pass|token|secret|null|none|true|false|undefined|empty|string|text|input|hidden|placeholder|env|vault|cookie|session|bcrypt|argon2\w*|scrypt|pbkdf2|sha-?\d+|md5|hash\w*|base64|hex|plain\w*|reset|update|change|login|admin|\w*_\w*|\w+\(.*|[\w-]+\.[a-z]{2,4})$|^[a-z]+(?-i:[A-Z])/i;
const CHANGED = new RegExp(`(${PW}(?:은|는|이|가|을|를)?\\s*)([A-Za-z][A-Za-z0-9!@#$%^&+=~?_.-]{3,})(?=(?:으?로)\\s*(?:바꿨|바꾸|바꿔|변경|설정|맞췄|통일|초기화|재설정|정했|했))`, 'g');
const QUOTED = new RegExp(`(${PW}(?:은|는|이|가)?\\s*([\`'"]))([A-Za-z][A-Za-z0-9!@#$%^&+=~?_.-]{3,})(?=\\2\\s*(?:$|[.,)]|입니다|이에요|예요|이고))`, 'gm');
const KOREAN = new RegExp(`(${PW}(?:은|는|이|가)\\s*)[가-힣]{2,}\\d{2,}[A-Za-z0-9!@#$%^&+=~?_-]*(?=\\s*(?:입니다|이에요|예요|이고|로 바|[.,]?$))`, 'gm');
const KEYPAD = new RegExp(`(${PW}(?:은|는|이|가)?\\s{0,400}(?:[:=]\\s{0,400})?)(?:[#*]?\\d{3,}[#*][A-Za-z0-9!@#$%^&+=~?_.-]*|[#*]\\d{3,}(?=\\s*(?:입니다|이에요|예요|이고)))`, 'g');
/** 계정: 메일 / 값 */
const PAIR = /((?:계정|아이디|로그인|\bID)\s{0,400}(?:[:：]\s{0,400})?[\w.+-]{1,80}@[\w.-]{1,80}\s{0,400}\/\s{0,400})([^\s/|]{4,})/gi;
const NEAR = /비밀\s*번호|비번|패스워드|암호(?!화)|(?<![A-Za-z])(?:password|passwd|pwd|pw)(?![A-Za-z])|(?:접속|계정|로그인)\s*정보|팀뷰어|teamviewer|anydesk/i;
const REMOTE = /팀뷰어|teamviewer|anydesk|원격\s*접속/i;

/** 영문과 숫자(또는 기호)가 섞여 값처럼 생겼는가. 버전·지역·커밋·티켓·이름처럼 흔한 꼴은 뺀다. 이름표에 바로 붙은 값(near)은 커밋처럼 생겨도 값으로 본다 */
function valueLike(raw: string, near = false): boolean {
  const s = raw.replace(/^[_.-]+|(?<![_.,?!-])[_.,?!-]+$/g, '');
  if (s.length < 4 || !/[A-Za-z]/.test(s) || !/[\d!@#$%^&+=~]/.test(raw)) return false;
  return !/^v?\d+(\.\d+)+[a-z]?$/i.test(s) && (near || !/^[0-9a-f]{7,40}$/.test(s)) && !/^[A-Z]+-\d+$/.test(s) && !/^[a-z]+(?:-[a-z0-9.]+)+$/.test(s) && !/^\d+(?:st|nd|rd|th|px|ms|gb|mb|kb|tb|kst|utc)$/i.test(s);
}
/** 값이 아니라 코드인가: 꼴 이름, 환경변수 읽기, row.login_pw 처럼 비밀값 이름으로 끝나는 속성, z.string().min(8) 같은 부름. 뒤에 딴 글이 이어지면 값이 숨어 있을 수 있어 코드로 보지 않는다 */
const code = (s: string) => /^(?:(?:string|str|number|boolean|bool|int|unknown|any|null|none|nil|undefined|true|false)(?:\[\])?|process\.env\.\w+|[a-z_]\w*(?:\??\.[a-z_]\w*)*\??\.\w*(?:pass(?:word|wd|phrase)?|pwd|pw|secret|token|key)|[a-z_]+(?:\.[a-z_]+(?:\(\d{0,9}\))?)*\.[a-z_]+\((?:\d{0,9}\)|\{))[()[\]{};,.:>?\\]*$/i.test(s);
/** 따옴표 없이 쓴 값에서 첫 구분 글자까지. 여기까지가 코드면(password: string|null) 뒤에 무엇이 붙었든 코드다 */
const upto = (a: string, v: string, stop: RegExp) => (/["'\x60]$/.test(a) ? v : v.split(stop, 1)[0]);
const region = (s: string) => /^[a-z]{2}-[a-z]+-\d$/.test(s);
const digits = (s: string) => /^\d{3,}$/.test(s.replace(/(?<![.,])[.,]+$/, ''));
const loose = (line: string) => line.replace(/(https?:\/\/\S+)|(?<![\w.-])[A-Za-z0-9!@#$%^&+=~?_-](?:[A-Za-z0-9!@#$%^&+=~?_.-]|(?<=\w)\*(?=\w)){3,}/g, (t, url) => (url || !valueLike(t) ? t : MASKED));

/** 표: 머리글이 비밀번호인 열, 또는 첫 칸이 비밀번호인 줄의 값을 가린다 */
function table(rows: string[]): string[] {
  const label = new RegExp(LABEL, 'i');
  const hide = (cell: string) => cell.replace(/[^\s|가-힣〔〕]{3,}/g, (t) => (/^:?-+:?$/.test(t) ? t : MASKED));
  const cols = (rows[0] ?? '').split('|').flatMap((c, i) => (label.test(c) ? [i] : []));
  return rows.map((r, n) => {
    const cells = r.split('|'), byRow = n > 0 && label.test(cells[1] ?? '');
    return cells.map((c, i) => ((n > 0 && cols.includes(i)) || (byRow && i > 1) ? hide(c) : c)).join('|');
  });
}

export function mask(text: string): string {
  let s = text;
  for (const [re, to] of SHAPES) s = s.replace(re, to);
  // pass === "yes" 처럼 짧은 낱말과 견주는 것은 결과를 보는 코드다
  s = s.replace(LITERAL, (all, a: string, v: string) => (meant(v.slice(1, -1)) || (/==?\s*$/.test(a) && /^.[a-z]{1,5}.$/i.test(v)) ? all : a + v[0] + MASKED + v[0]));
  s = s.replace(SPARE, (all, a: string, v: string) => (meant(v.slice(1, -1)) || says(v.slice(1, -1)) ? all : a + v[0] + MASKED + v[0]));
  s = s.replace(TAGGED, (all, a: string, v: string) => (meant(v.trim()) ? all : a + MASKED));
  s = s.replace(CAMEL, (all, a: string, v: string) => (code(upto(a, v, /[*|,;]/)) || /^(?:process\.|\$[{(]|\$[A-Z_]+[;)]*$)/.test(v) ? all : a + MASKED));
  s = s.replace(UPPER, (all, a: string, name: string, w: string) => { const v = upto(a, w, /[*|,;]/); return code(v) || /^(?:process\.|\/|\()/.test(v) || /^[\d,.]+$/.test(v) || (name === '_KEY' && !valueLike(v, true)) ? all : a + MASKED; });
  s = s.replace(PAIR, (all, a: string, v: string) => (valueLike(v) ? a + MASKED : all));
  s = s.replace(CHANGED, (all, a: string, v: string) => (WORD.test(v) ? all : a + MASKED)).replace(QUOTED, (all, a: string, _q: string, v: string) => (WORD.test(v) ? all : a + MASKED));
  s = s.replace(KOREAN, (_, a: string) => a + MASKED).replace(KEYPAD, (_, a: string) => a + MASKED);
  s = s.replace(ASSIGNED, (all, a: string, w: string) => { const v = upto(a, w, /[*|]/); return code(v) || region(v) || /^[A-Z]{2,4}$/.test(v) || /^\d{1,3}(?:,\d{3})+$|^\d+\/\d+$/.test(v) ? all : a + MASKED; });
  s = s.replace(HANGUL, (all, a: string, v: string) => (new RegExp(`\\d${UNIT}`).test(v) ? all : a + MASKED));
  s = s.replace(ADJACENT, (all, a: string, v: string, ends?: string) => (valueLike(v, true) || digits(v) || (ends && /^[A-Za-z]{4,}$/.test(v)) ? a + MASKED : all));
  const lines = s.split('\n'), out: string[] = [];
  let carry = false; // 이름표만 있고 값이 없는 줄이면 다음 줄까지 본다(빈 줄은 건너뛴다)
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\|/.test(lines[i])) {
      const from = i;
      while (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1])) i++;
      const rows = table(lines.slice(from, i + 1));
      out.push(...(carry ? rows.map(loose) : rows));
      carry = false;
      continue;
    }
    if (!lines[i].trim()) { out.push(lines[i]); continue; }
    const near = NEAR.test(lines[i]), alone = carry && /^\s*["'`*]*[A-Za-z0-9!@#$%^&+=~?_.-]{4,}["'`*]*\s*$/.test(lines[i]);
    const done: string = alone ? MASKED : near || carry ? loose(lines[i]) : lines[i];
    out.push(done);
    carry = near && !done.includes(MASKED) && done.trim().length <= 40 && !code(/[:=]\s*(\S+)/.exec(done)?.[1] ?? '');
  }
  s = out.join('\n');
  return REMOTE.test(s) ? s.replace(/(?<!\d)\d{3} \d{3} \d{3,4}(?!\d)/g, MASKED) : s;
}
