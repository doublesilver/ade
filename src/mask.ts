// 비밀값으로 보이는 것은 화면에도 판정 모델에도 내보내지 않는다. 지우지 않고 가렸다고 표시한다.
// 완전하지 않다. 처음 보는 꼴의 값은 지나갈 수 있으므로, 이 화면을 남에게 보여 줄 때는 믿지 말 것.
export const MASKED = '〔가림〕';

const luhn = (n: string) => [...n].reverse().reduce((sum, c, i) => { const d = Number(c) * (i % 2 ? 2 : 1); return sum + (d > 9 ? d - 9 : d); }, 0) % 10 === 0;

const SHAPES: [RegExp, (...m: string[]) => string][] = [
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g, () => MASKED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{12,}|\bxox[abeps]-[\w-]+|\b[srp]k[-_][\w-]{12,}|\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bglpat-[\w-]{10,}|\bnpm_\w{20,}|\bAIza[\w-]{20,}|\bnsec1[0-9a-z]{20,}|(?<=hooks\.slack\.com\/services\/)[\w/]+|\beyJ[\w-]{10,}\.[\w.-]+/g, () => MASKED],
  // AWS 비밀키 꼴: 대문자·소문자·숫자가 섞인 40자
  [/(?<![\w/+=.-])(?=[A-Za-z0-9/+]*[a-z])(?=[A-Za-z0-9/+]*[A-Z])(?=[A-Za-z0-9/+]*\d)[A-Za-z0-9/+]{40}(?![\w/+=.-])/g, () => MASKED],
  [/(?<=:\/\/)[^\s/:@]+:[^\s/@]+(?=@)/g, () => MASKED],
  [/\b(Bearer|Basic)(\s+)(?=\S*[\d=])[\w.+/=~-]{8,}/gi, (_, a, b) => `${a}${b}${MASKED}`],
  [/([?&](?:token|key|secret|password|pw|sig|signature|code|auth|access_token|x-amz-signature|x-amz-security-token|x-amz-credential)=)[^&\s)]+/gi, (_, a) => a + MASKED],
  // 명령줄에 붙여 쓴 값: mysql -p값, curl -u 이름:값
  [/(\bmysql(?:dump|admin)?\b[^\n]*?\s-p)(?=\S)["']?[^\s"']+/g, (_, a) => a + MASKED],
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
const CAMEL = /(\b[a-z][A-Za-z0-9]*(?:Password|Passwd|Secret|Token|ApiKey|SecretKey|AccessKey|PrivateKey)["'`*)\]]*\s*[:=]\s*["'`*]*)([^\s"'`*|,;〔〕]{4,})/g;
const LABEL = `(?:${EN}|${KO})`;
const UNIT = '\\s?(?:개|건|원|번|년|월|일|분|초|시간|시|회|자|명|만|천|억|배|%|k\\b)';
// 이름표 바로 뒤에 : 나 = 로 붙은 값은 모양을 따지지 않는다. 다만 한 낱말짜리 이름(지역·환경)은 뺀다
const ASSIGNED = new RegExp(`(${LABEL}["'\`*)\\]]*\\s*[:=]\\s*["'\`*]*)(?![\\d,.]+${UNIT})([^\\s"'\`*|가-힣〔〕]{3,})`, 'gi');
// 「비밀번호는 a1b2」처럼 조사나 빈칸으로 이어진 값은 값처럼 생겼을 때만
const ADJACENT = new RegExp(`(${LABEL}(?:은|는|이|가|을|를)?["'\`*(]*\\s*["'\`*(]*)([A-Za-z0-9!@#$%^&+=~?_.-]{3,})(?![A-Za-z0-9!@#$%^&+=~?_.-])(?!${UNIT})(?=(\\s?(?:입니다|이에요|예요|이다)(?![가-힣]))?)`, 'gi');
// 한글로 시작하는 비밀번호. 숫자가 둘 이상 섞였을 때만
const HANGUL = new RegExp(`(${LABEL}["'\`*)\\]]*\\s*[:=]\\s*["'\`*]*)(?=[^\\s]*\\d{2})([가-힣][가-힣A-Za-z0-9!@#$%^&+=~?_.-]{3,})`, 'gi');
const NEAR = /비밀\s*번호|비번|패스워드|암호(?!화)|(?<![A-Za-z])(?:password|passwd|pwd|pw)(?![A-Za-z])|(?:접속|계정|로그인)\s*정보|팀뷰어|teamviewer|anydesk/i;
const REMOTE = /팀뷰어|teamviewer|anydesk|원격\s*접속/i;

/** 영문과 숫자(또는 기호)가 섞여 값처럼 생겼는가. 버전·지역·커밋·티켓·이름처럼 흔한 꼴은 뺀다. 이름표에 바로 붙은 값(near)은 커밋처럼 생겨도 값으로 본다 */
function valueLike(raw: string, near = false): boolean {
  const s = raw.replace(/^[_.-]+|[_.,?!-]+$/g, '');
  if (s.length < 4 || !/[A-Za-z]/.test(s) || !/[\d!@#$%^&+=~]/.test(raw)) return false;
  return !/^v?\d+(\.\d+)+[a-z]?$/i.test(s) && (near || !/^[0-9a-f]{7,40}$/.test(s)) && !/^[A-Z]+-\d+$/.test(s) && !/^[a-z]+(?:-[a-z0-9.]+)+$/.test(s) && !/^\d+(?:st|nd|rd|th|px|ms|gb|mb|kb|tb|kst|utc)$/i.test(s);
}
const region = (s: string) => /^[a-z]{2}-[a-z]+-\d$/.test(s);
const digits = (s: string) => /^\d{3,}$/.test(s.replace(/[.,]+$/, ''));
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
