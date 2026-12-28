// 비밀값으로 보이는 것은 화면에도 판정 모델에도 내보내지 않는다. 지우지 않고 가렸다고 표시한다.
// 완전하지 않다. 처음 보는 꼴의 값은 지나갈 수 있으므로, 이 화면을 남에게 보여 줄 때는 믿지 말 것.
export const MASKED = '〔가림〕';

const luhn = (n: string) => [...n].reverse().reduce((sum, c, i) => { const d = Number(c) * (i % 2 ? 2 : 1); return sum + (d > 9 ? d - 9 : d); }, 0) % 10 === 0;

// 되풀이에는 위쪽 한도를 둔다. 한도가 없으면 「X-X-X-…」 같은 글 하나에 몇 분씩 걸리고, 그동안 앱 전체가 멎는다
const SHAPES: [RegExp, (...m: string[]) => string][] = [
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g, () => MASKED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{12,}|\bxox[abeps]-[\w-]+|\b[srp]k[-_][\w-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bglpat-[\w-]{10,}|\bnpm_\w{20,}|\bAIza[\w-]{20,}|\bnsec1[0-9a-z]{20,}|\b(?:live|test)_g?[sc]k_\w{10,}|\bGOCSPX-[\w-]{10,}|(?<=hooks\.slack\.com\/services\/)[\w/]+|\beyJ[\w-]{10,}\.[\w.-]+/g, () => MASKED],
  // AWS 비밀키 꼴: 대문자·소문자·숫자가 섞인 40자
  [/(?<![\w/+=.-])(?=[A-Za-z0-9/+]*[a-z])(?=[A-Za-z0-9/+]*[A-Z])(?=[A-Za-z0-9/+]*\d)[A-Za-z0-9/+]{40}(?![\w/+=.-])/g, () => MASKED],
  // 접속 주소. 이름이 비어 있기도 하고(redis://:값@), 비밀번호에 @ 가 들어 있기도 해서 마지막 @ 까지 본다
  [/(?<=:\/\/)(?:[^\s/:@"'<>]*:(?!〔)[^\s/"'<>]+|[^\s/:@]+:(?!\d+["'])[^\s/@]+)(?=@)/g, () => MASKED],
  [/(\b(?:set-)?cookie["']?\s*[:=]\s*)([^\n]+)/gi, (_, a, v) => a + v.replace(/((?<!max-age)=\s*)(?![$({>=`]|[^\s;,"'`]*\()(?=[^\s;,"'`]*\d|[^\s;,"'`]{16})[^\s;,"'`]{6,}/gi, (_x, eq: string) => eq + MASKED)],
  [/(\b(?:PHPSESSID|JSESSIONID|connect\.sid|gyeoljae|sess(?:ion)?_?id)=)[\w%.:+/-]{8,}/gi, (_, a) => a + MASKED],
  [/\b(Bearer|Basic)(\s+)(?=\S*[\d=])[\w.+/=~-]{8,}/gi, (_, a, b) => `${a}${b}${MASKED}`],
  [/(\bAuthorization["']?\s*:\s*["']?|\bX-[\w-]{0,60}(?:Auth|Token|Key|Secret)[\w-]{0,60}["']?\s*:\s*["']?)(?!(?:Bearer|Basic)\b)(?=[^\s"'|]{0,400}\d)[^\s"'|가-힣〔]{8,}/gi, (_, a) => a + MASKED],
  [/([?&](?:[\w-]*(?:token|secret|passw(?:or)?d)|(?:service|api|access|auth|client|encrypt|crypto)[_-]?key|key|pw|sig|signature|code|auth|access_token|x-amz-signature|x-amz-security-token|x-amz-credential)=)[^&\s)]+/gi, (_, a) => a + MASKED],
  // 명령줄에 쓴 값: sshpass -p 값, redis-cli -a 값, docker login -p 값, mysql -p값, curl -u 이름:값
  [/(\bsshpass\s+-p\s*|\bredis-cli\b[^\n]{0,4000}?\s(?:-a|--pass)[ =]?|\bdocker\s+login\b[^\n]{0,4000}?\s(?:-p|--password)[ =]?)(?!["']?[$<가-힣-])(?:"[^"\n]+"|'[^'\n]+'|[^\s"'`]+)/g, (_, a) => a + MASKED],
  [/(\bmysql(?:dump|admin)?\b[^\n]{0,4000}?\s-p)(?=\S)["']?[^\s"']+/g, (_, a) => a + MASKED],
  [/(\s(?:-u|--user)[ =]["']?[\w.@-]+:)[^\s"']+/g, (_, a) => a + MASKED],
  [/(?<!\d)\d{6}-[1-8]\d{6}(?!\d)/g, () => MASKED],
  // 붙여 쓴 주민번호. 1600000000000 ~ 1799999999999 는 시각(밀리초)이라 뺀다
  [/(?<!\d)(?!1[67]\d{11})\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[1-8]\d{6}(?!\d)/g, () => MASKED],
  [/(?<!\d)[3-69]\d{15}(?!\d)/g, (n) => (luhn(n) ? MASKED : n)],
  [/(?<!\d)\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{4}(?!\d)/g, () => MASKED],
  [/(?<!\d)(?:\+82[- .]?1|01)[016789][- .]?\d{3,4}[- .]?(\d{4})(?!\d)/g, (_, tail) => `010-****-${tail}`],
  [/(계좌(?:\s*번호)?[^\d\n]{0,14})\d[\d -]{7,}\d/g, (_, a) => a + MASKED],
];

const EN = '(?<![A-Za-z])(?:password|passwd|pwd|pw|pass|pin|secret(?:[_ -]?(?:access[_ -]?)?key)?|(?:api|access|private)[_ -]?key|credential|token)(?![A-Za-z])';
const KO = '(?:API|액세스|인증|접근|개인|서비스|배포)\\s*키|비밀\\s*(?:번호|키)|비번|패스워드|암호(?!화)|인증\\s*번호|접속\\s*번호|시크릿|토큰';
// clientSecret, dbPassword 처럼 붙여 쓴 이름. 대소문자를 가려야 해서 따로 본다
const CAMEL = /(\b[a-z][A-Za-z0-9]*(?:Password|Passwd|Secret|Token|ApiKey|SecretKey|AccessKey|PrivateKey)["'`*)\]]{0,99}\s{0,400}[:=]\s{0,400}["'`*]{0,99})([^\s"'`*|,;〔〕]{4,})/g;
// PGPASSWORD, ENCRYPTION_KEY 처럼 붙여 쓴 대문자 이름. …_KEY 는 정렬 기준 같은 것도 있어 값처럼 생겼을 때만
const UPPER = /(\b[A-Z][A-Z0-9_]*(PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|_AUTH|_KEY)["'`*]{0,99}\s{0,400}[:=]\s{0,400}["'`*]{0,99})(?![$<{])([^\s"'`*|,;가-힣〔〕]{4,})/g;
const LABEL = `(?:${EN}|${KO})`;
const UNIT = '\\s?(?:개|건|원|번|년|월|일|분|초|시간|시|회|자|명|만|천|억|배|%|k\\b)';
// 이름표 바로 뒤에 : 나 = 로 붙은 값은 모양을 따지지 않는다. 다만 한 낱말짜리 이름(지역·환경)은 뺀다
const ASSIGNED = new RegExp(`(${LABEL}["'\`*)\\]]{0,99}\\s{0,400}[:=]\\s{0,400}["'\`*]{0,99})(?![\\d,.]+${UNIT})([^\\s"'\`*|가-힣〔〕]{3,})`, 'gi');
// 「비밀번호는 a1b2」처럼 조사나 빈칸으로 이어진 값은 값처럼 생겼을 때만
const ADJACENT = new RegExp(`(${LABEL}(?:은|는|이|가|을|를)?["'\`*(]{0,99}\\s{0,400}["'\`*(]{0,99})([A-Za-z0-9!@#$%^&+=~?_.-]{3,})(?![A-Za-z0-9!@#$%^&+=~?_.-])(?!${UNIT})(?=(\\s?(?:입니다|이에요|예요|이다)(?![가-힣]))?)`, 'gi');
// 한글로 시작하는 비밀번호. 숫자가 둘 이상 섞였을 때만
const HANGUL = new RegExp(`(${LABEL}["'\`*)\\]]{0,99}\\s{0,400}[:=]\\s{0,400}["'\`*]{0,99})(?=[^\\s]{0,200}\\d{2})([가-힣][가-힣A-Za-z0-9!@#$%^&+=~?_.-]{3,})`, 'gi');
// 사람이 쓰는 비밀번호 이름. 영문만으로 된 값은 뜻이 있는 낱말과 구별되지 않으므로, 값이라고 말하는 꼴(「…로 바꿨습니다」, 따옴표로 감싸고 끝남)일 때만 가린다
const PW = '(?:비밀\\s*번호|비번|패스워드|암호(?!화))';
const WORD = /^(?:password|passwd|passcode|pw|pass|token|secret|null|none|true|false|undefined|empty|string|text|input|hidden|placeholder|env|vault|cookie|session|bcrypt|argon2\w*|scrypt|pbkdf2|sha-?\d+|md5|hash\w*|base64|hex|plain\w*|reset|update|change|login|admin|\w*_\w*|\w+\(.*|[\w-]+\.[a-z]{2,4})$|^[a-z]+(?-i:[A-Z])/i;
const CHANGED = new RegExp(`(${PW}(?:은|는|이|가|을|를)?\\s*)([A-Za-z][A-Za-z0-9!@#$%^&+=~?_.-]{3,})(?=(?:으?로)\\s*(?:바꿨|바꾸|바꿔|변경|설정|맞췄|통일|초기화|재설정|정했|했))`, 'g');
const QUOTED = new RegExp(`(${PW}(?:은|는|이|가)?\\s*([\`'"]))([A-Za-z][A-Za-z0-9!@#$%^&+=~?_.-]{3,})(?=\\2\\s*(?:$|[.,)]|입니다|이에요|예요|이고))`, 'gm');
const KOREAN = new RegExp(`(${PW}(?:은|는|이|가)\\s*)[가-힣]{2,}\\d{2,}[A-Za-z0-9!@#$%^&+=~?_-]*(?=\\s*(?:입니다|이에요|예요|이고|로 바|[.,]?$))`, 'gm');
const KEYPAD = new RegExp(`(${PW}(?:은|는|이|가)?\\s{0,400}(?:[:=]\\s{0,400})?)(?:[#*]\\d{3,}[#*]|\\d{3,}[#*]|[#*]\\d{3,}(?=\\s*(?:입니다|이에요|예요|이고)))`, 'g');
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
const region = (s: string) => /^[a-z]{2}-[a-z]+-\d$/.test(s);
const digits = (s: string) => /^\d{3,}$/.test(s.replace(/(?<![.,])[.,]+$/, ''));
const loose = (line: string) => line.replace(/(https?:\/\/\S+)|(?<![\w.-])[A-Za-z0-9!@#$%^&+=~?_-][A-Za-z0-9!@#$%^&+=~?_.-]{3,}/g, (t, url) => (url || !valueLike(t) ? t : MASKED));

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
  s = s.replace(CAMEL, (all, a: string, v: string) => (/^(?:true|false|null|undefined|string|process\.|\$\{)/.test(v) ? all : a + MASKED));
  s = s.replace(UPPER, (all, a: string, name: string, v: string) => (/^(?:process\.|\/|\()/.test(v) || /^[\d,.]+$/.test(v) || (name === '_KEY' && !valueLike(v, true)) ? all : a + MASKED));
  s = s.replace(PAIR, (all, a: string, v: string) => (valueLike(v) ? a + MASKED : all));
  s = s.replace(CHANGED, (all, a: string, v: string) => (WORD.test(v) ? all : a + MASKED)).replace(QUOTED, (all, a: string, _q: string, v: string) => (WORD.test(v) ? all : a + MASKED));
  s = s.replace(KOREAN, (_, a: string) => a + MASKED).replace(KEYPAD, (_, a: string) => a + MASKED);
  s = s.replace(ASSIGNED, (all, a: string, v: string) => (region(v) || /^[A-Z]{2,4}$/.test(v) || /^\d{1,3}(?:,\d{3})+$|^\d+\/\d+$/.test(v) ? all : a + MASKED));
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
    carry = near && !done.includes(MASKED) && done.trim().length <= 40;
  }
  s = out.join('\n');
  return REMOTE.test(s) ? s.replace(/(?<!\d)\d{3} \d{3} \d{3,4}(?!\d)/g, MASKED) : s;
}
