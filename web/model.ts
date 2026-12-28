// 서버에서 온 것을 들고 있는 곳. 화면들은 여기서 찾아 쓴다.
import type { Card } from '../src/cards.ts';
import type { Row, View } from '../src/hub.ts';
import type { Layout } from '../src/tabs.ts';
import { $, post } from './dom.ts';

/** 맥 앱 껍데기가 빌려주는 것. 크롬에서 열면 없다 */
type Shell = { contract: number; hide(): void; onGoto(cb: (path: string) => void): void; openExternal(url: string): void; pathOf?(f: File): string };
export const shell = (window as unknown as { ade?: Shell }).ade;
export const store = {
  get: <T>(k: string, none: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? none; } catch { return none; } },
  set: (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v)),
};

export const S = {
  view: { tabs: [], rows: [], closed: [], branches: {}, autos: [], bots: [], error: '', notice: [] } as View,
  cards: new Map<string, Card>(), order: [] as string[],
  /** 카드를 한 번이라도 받았는가 */
  ready: false, error: '',
};
export const termsIn = (l: Layout): string[] => ('term' in l ? [l.term] : l.kids.flatMap(termsIn));
export const rowOf = (term: string) => S.view.rows.find((r) => r.term === term);
export const board = () => S.order.map((id) => S.cards.get(id)!).filter(Boolean);
export const cardOf = (term: string) => board().find((c) => c.terminal === term);
/** 봇 묶음의 열쇠. 폴더 이름에는 NUL 이 없다 */
export const BOTS = '\0봇';
/** 왼쪽 목록에 보이는 순서: 봇이 맨 위(이름순), 그 아래는 폴더별로 묶고 묶음 안에서는 연 순서 */
export const groups = () => {
  const out = new Map<string, Row[]>(), bots: Row[] = [], names = S.view.bots.map((b) => b.name);
  for (const t of S.view.tabs) {
    const all = termsIn(t.layout).map(rowOf).filter((r): r is Row => !!r), rs = all.filter((r) => !names.includes(r.bot));
    bots.push(...all.filter((r) => names.includes(r.bot)));
    if (rs.length) out.set(rs[0].folder, [...(out.get(rs[0].folder) ?? []), ...rs]);
  }
  bots.sort((a, b) => names.indexOf(a.bot) - names.indexOf(b.bot));
  return bots.length ? new Map([[BOTS, bots], ...out]) : out;
};
export const tabIds = () => [...new Set([...groups().values()].flat().map((r) => r.tab))];

/** 상태마다 목록의 모양과 부르는 말 */
export const MARK: Record<Row['state'], [string, string]> = {
  window: ['wants', '고르는 창이 떠 있음'], working: ['work', '일하는 중'], background: ['back', '뒤에서 도는 것이 있음'], idle: ['idle', '쉬는 중'],
  shell: ['shell', '빈 셸'], program: ['back', '프로그램이 도는 중'], starting: ['back', '띄우는 중'], cut: ['wants', 'Claude 가 꺼짐'], ended: ['dead', '끝남'], lost: ['dead', '끊김'],
};
/** 되살릴 수 있는 칸인가 */
export const broken = (r: Row | undefined) => !!r && (r.state === 'lost' || r.state === 'ended' || r.state === 'cut');
/** 하던 대화가 있는데 끊긴 칸들. 다른 곳에 열려 있는 대화는 되살릴 것이 없다 */
export const lost = () => S.view.rows.filter((r) => (r.state === 'lost' || r.state === 'cut') && !r.twin);
/** 답하실 것이 하나도 안 보일 때 하는 말. 모르는 것이 있으면 없다고 하지 않는다 */
export function nothing(): string {
  const blind = lost().filter((r) => r.sid).length, rising = S.view.rows.filter((r) => r.state === 'starting' && r.sid).length, unread = board().filter((c) => c.lane === '읽는 중').length;
  return !S.ready ? '세션을 읽는 중입니다.' : blind ? `끊긴 세션 ${blind}개에 물음이 있었는지 모릅니다. 되살리시면 보입니다. ` : rising ? `세션 ${rising}개를 띄우는 중입니다. 물음이 있었으면 곧 보입니다.` : unread ? `세션 ${unread}개의 보고를 읽는 중입니다. 답하실 것이 있으면 여기에 올라옵니다.` : '답하실 것이 없습니다.';
}

let quiet = 0;
export function note(text: string): void {
  const t = $('toast');
  t.textContent = text;
  // 창이 떠 있어도 그 위에 보이게 다시 올린다
  t.hidePopover();
  t.showPopover();
  clearTimeout(quiet);
  quiet = window.setTimeout(() => t.hidePopover(), Math.max(6000, text.length * 90));
}
export async function ask<T extends object>(what: string, body: object = {}): Promise<T | null> {
  const r = await post<T>(what, body);
  if (r.error) { note(r.error); return null; }
  return r;
}
/** 화면 본체(main.ts)가 맡은 일. 창들이 부른다 */
export const nav = {
  /** 그 터미널로 간다 */
  term: (_: string): void => {},
  /** 막 연 터미널로 간다. 아직 목록에 없으면 오는 대로 */
  come: (_: string | null | undefined): void => {},
  open: (_run: 'shell' | 'claude', _folder?: string): void => {},
  /** 지금 보고 계신 세션의 웹 화면 */
  web: (): void => {},
  /** 지금 보고 계신 세션의 대화 */
  talk: (): void => {},
  /** 오르카에서 옮겨 오는 창 */
  theirs: (): void => {},
  /** 창을 띄우기 바로 전에. 치던 자리를 지켜 둔다 */
  hold: (): void => {},
  /** 창이 닫힌 뒤 치던 자리로 */
  back: (): void => {},
  /** 지금 보고 계신 세션의 폴더 */
  folder: (): string => '~',
};
