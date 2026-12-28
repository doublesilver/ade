// 왼쪽 목록 맨 위의 「봇」 묶음과, 새 봇 만들기·오르카에서 옮겨 오기 창.
import type { OrcaBot } from '../src/bots.ts';
import type { Row, View } from '../src/hub.ts';
import { el } from './dom.ts';
import { request } from './key.ts';
import { ask, broken, nav, note, S } from './model.ts';
import { dialog, menu } from './windows.ts';

export async function openBot(name: string): Promise<void> {
  const r = await ask<{ term: string; note: string }>('bot', { name });
  if (!r) return;
  if (r.note) note(r.note);
  nav.come(r.term);
}
/** 봇 줄을 누르면 그 터미널을 연다. Claude 가 꺼져 있으면 이어서 띄운다 */
export function pressBot(r: Row): void {
  nav.term(r.term);
  if (!r.twin && (broken(r) || r.state === 'shell')) void openBot(r.bot);
}

export function botHead(): HTMLElement {
  const items: [string, () => void][] = [['새 봇 만들기', newBot], ['오르카에서 봇 옮겨 오기', () => void bringBots()]];
  return el('h2', {}, el('span', {}, '봇'), el('button', { type: 'button', class: 'plus', 'data-key': '+봇', title: '새 봇 만들기 · 옮겨 오기', 'aria-label': '새 봇 만들기와 옮겨 오기', onclick: (e: MouseEvent) => menu(e, items) }, '+'));
}
/** 아직 띄우지 않은 봇의 줄 */
export function sleeping(b: View['bots'][number]): HTMLElement {
  const line = b.broken || b.about || '누르시면 띄웁니다';
  return el('button', { type: 'button', class: 'sess asleep', 'data-key': `bot:${b.name}`, 'data-bot': b.name, title: `${b.name}\n${line}\n누르시면 띄웁니다`, onclick: () => void openBot(b.name) },
    el('i', { title: '꺼져 있음', 'aria-label': '꺼져 있음' }), el('b', {}, b.name), el('small', { class: b.broken ? 'warn' : '' }, line));
}
/** ⌘K 에서 「봇」을 치시면 나오는 것 */
export const botChoices = () => [
  // 떠 있는 봇은 세션 쪽에 이미 나온다
  ...S.view.bots.filter((b) => !S.view.rows.some((r) => r.bot === b.name)).map((b) => ({ text: b.name, sub: `봇 · ${b.broken || b.about}`, key: `${b.name} 봇 bot`, act: () => void openBot(b.name) })),
  { text: '새 봇 만들기', sub: '이름과 어떤 봇인지 적어 만듭니다', key: '새 봇 만들기 bot new', act: newBot },
  { text: '오르카에서 봇 옮겨 오기', sub: '오르카에 두신 봇을 여기서 잇습니다', key: '오르카에서 봇 옮겨 오기 orca bot', act: () => void bringBots() },
];

function newBot(): void {
  const name = el('input', { type: 'text', maxlength: '40', placeholder: '이름', 'aria-label': '봇 이름' }), about = el('textarea', { rows: '5', placeholder: '어떤 봇인지 한 문단. 무엇을 맡기고, 어떻게 일하면 되는지', 'aria-label': '어떤 봇인지' });
  const say = el('span', { role: 'status' });
  const go = el('button', { type: 'button', class: 'go', onclick: async () => {
    go.disabled = true;
    const r = await ask<{ name: string }>('botNew', { name: name.value, about: about.value });
    // 까닭은 아래 알림에 뜬다. 적으신 것은 남겨 둔다
    if (!r) { go.disabled = false; return; }
    d.close();
    note(`「${r.name}」 봇을 만들었습니다. 왼쪽에서 누르시면 띄웁니다.`);
  } }, '만들기');
  const d = dialog('새 봇', name, about, el('p', { class: 'bar' }, go, say));
  d.classList.add('newbot');
  name.focus();
}

async function bringBots(): Promise<void> {
  const list = el('div', { class: 'sweep' }, el('p', { class: 'empty' }, '오르카의 봇을 살피는 중입니다…'));
  const d = dialog('오르카에서 봇 옮겨 오기', el('p', {}, '오르카의 것은 고치거나 지우지 않습니다. 지난 대화가 있는 봇은 그 폴더를 그대로 쓰고, 없는 봇은 복사해 옵니다.'), list);
  d.classList.add('wide');
  const r = await request('/api/orcabots').then((x) => x.json() as Promise<{ bots?: OrcaBot[]; error?: string }>).catch(() => ({ bots: undefined, error: '서버와 이어지지 않습니다' }));
  const line = (b: OrcaBot) => {
    const go = el('button', { type: 'button', disabled: !!b.why, onclick: async () => {
      go.disabled = true;
      const x = await ask<{ name: string; note: string }>('botBring', { id: b.id });
      if (!x) { go.disabled = false; return; }
      d.close();
      note(`「${x.name}」 봇을 옮겨 왔습니다. ${x.note}`);
    } }, '옮겨 오기');
    return el('div', { class: `botline${b.why ? ' off' : ''}` }, el('b', {}, b.name), go, el('small', {}, b.about), b.why ? el('small', { class: 'warn' }, b.why) : null);
  };
  list.replaceChildren(...(r.bots?.length ? r.bots.map(line) : [el('p', { class: 'empty' }, r.error ?? '오르카에 옮겨 올 봇이 없습니다.')]));
}
