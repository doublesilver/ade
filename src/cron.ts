// 자동 처리의 반복 규칙. 5칸 cron 을 정해진 시간대로 읽는다. 정품이 받는 미리 정한 말(daily …)과 RRULE 은 cron 으로 바꿔 담는다.
const SPAN: [string, number, number][] = [['분', 0, 59], ['시', 0, 23], ['일', 1, 31], ['월', 1, 12], ['요일', 0, 7]];
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function field(text: string, i: number): Set<number> {
  const [name, low, high] = SPAN[i], out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part), step = Number(m?.[3] ?? 1);
    const from = m?.[1] === undefined ? low : Number(m[1]), to = m?.[2] !== undefined ? Number(m[2]) : m?.[1] === undefined || m[3] ? high : from;
    if (!m || !step || from < low || to > high || from > to) throw new Error(`반복 규칙의 ${name} 칸을 읽을 수 없습니다: ${text}`);
    for (let n = from; n <= to; n += step) out.add(i === 4 ? n % 7 : n);
  }
  return out;
}
const split = (rule: string) => { const f = rule.trim().split(/\s+/); if (f.length !== 5) throw new Error(`반복 규칙은 5칸 cron 이어야 합니다: ${rule}`); return f; };

/** 적은 규칙을 5칸 cron 으로. 읽을 수 없으면 까닭을 적은 오류 */
export function ruleOf(raw: string, time?: string, day?: string): string {
  const s = raw.trim(), preset = /^(hourly|daily|weekdays|weekly)$/.test(s);
  if (time !== undefined && (!preset || s === 'hourly')) throw new Error('--time 은 daily·weekdays·weekly 에만 씁니다.');
  if (day !== undefined && s !== 'weekly') throw new Error('--day 는 weekly 에만 씁니다.');
  if (preset) {
    const t = /^(\d{1,2}):(\d{2})$/.exec(time ?? '09:00');
    if (!t || Number(t[1]) > 23 || Number(t[2]) > 59) throw new Error('--time 은 HH:MM 이어야 합니다.');
    if (day !== undefined && !/^[0-6]$/.test(day)) throw new Error('--day 는 0(일)~6(토) 이어야 합니다.');
    const at = `${Number(t[2])} ${Number(t[1])} * *`;
    return { hourly: '0 * * * *', daily: `${at} *`, weekdays: `${at} 1-5`, weekly: `${at} ${day ?? 1}` }[s as 'daily'];
  }
  if (/FREQ=/i.test(s)) {
    const r = Object.fromEntries(s.replace(/^RRULE:/i, '').toUpperCase().split(';').filter(Boolean).map((x) => x.split('=') as [string, string]));
    const { FREQ, BYMINUTE = '0', BYHOUR = '9', BYDAY, INTERVAL = '1', ...odd } = r, days = BYDAY?.split(',').map((d) => DAYS.indexOf(d));
    const known = !Object.keys(odd).length && INTERVAL === '1' && !days?.includes(-1);
    const rule = !known ? '' : FREQ === 'HOURLY' && !BYDAY && !r.BYHOUR ? `${BYMINUTE} * * * *` : FREQ === 'DAILY' && !BYDAY ? `${BYMINUTE} ${BYHOUR} * * *` : FREQ === 'WEEKLY' && days ? `${BYMINUTE} ${BYHOUR} * * ${days.join(',')}` : '';
    if (!rule) throw new Error(`이 RRULE 은 다루지 않습니다: ${s}. 5칸 cron 으로 적어 주십시오.`);
    return ruleOf(rule);
  }
  const f = split(s);
  f.forEach(field);
  return f.join(' ');
}

const clocks = new Map<string, Intl.DateTimeFormat>();
/** 그 시간대의 달력 */
function local(t: number, zone: string): { minute: number; hour: number; day: number; month: number; week: number } {
  let c = clocks.get(zone);
  if (!c) clocks.set(zone, c = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }));
  const p = Object.fromEntries(c.formatToParts(t).map((x) => [x.type, x.value]));
  return { minute: Number(p.minute), hour: Number(p.hour), day: Number(p.day), month: Number(p.month), week: DAYS.indexOf(p.weekday.slice(0, 2).toUpperCase()) };
}
export const zoneOk = (zone: string): boolean => { try { local(0, zone); return true; } catch { return false; } };

/** after 뒤에 처음 돌아오는 때(ms). 5년 안에 없으면 null(2월 31일 같은 규칙) */
export function next(rule: string, zone: string, after: number): number | null {
  const f = split(rule), [minutes, hours, days, months, weeks] = f.map(field), HOUR = 3600_000;
  // 날짜와 요일을 둘 다 적으면 어느 하나만 맞아도 된다(cron 의 규칙)
  const today = (d: number, w: number) => (f[2] !== '*' && f[4] !== '*' ? days.has(d) || weeks.has(w) : days.has(d) && weeks.has(w));
  for (let t = Math.floor(after / 60_000) * 60_000 + 60_000; t < after + 5 * 366 * 24 * HOUR;) {
    const c = local(t, zone);
    if (months.has(c.month) && today(c.day, c.week) && hours.has(c.hour)) {
      if (minutes.has(c.minute)) return t;
      t += 60_000;
    } else t += HOUR - c.minute * 60_000; // 다음 시각의 첫 분. 하루씩 뛰면 서머타임에서 어긋난다
  }
  return null;
}
