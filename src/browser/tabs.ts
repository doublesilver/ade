// 탭의 주인과 고르기. 터미널마다 제 탭만 보이고, 남의 --page 는 거절한다.
import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { sealOf, stateDir } from '../state.ts';
import type { Meta } from '../tabs.ts';
import { ab, bind, unbind } from './agent.ts';
import { attach, BrowserError, type Cdp } from './cdp.ts';
import { ade, alive, appliedFile, writeJson, dropPage, keeperFile, launch, locked, pageFile, pages, profiles, readJson, running, safeProfile, savePage, saveProfiles, touch, usedFile, type Applied, type Keeper, type Page } from './state.ts';

let me = '';
/** 이 명령을 부른 터미널. 번호만 바꿔 적어 남의 탭을 쓰지 못하게 표를 맞춰 본다 */
export function owner(): string {
  if (me) return me;
  const id = process.env.ORCA_TERMINAL_HANDLE;
  if (id && process.env.ADE_SEAL !== sealOf(id) && readJson<{ terms: Record<string, Meta> }>(join(stateDir(), 'tabs.json'))?.terms[id]?.sealed) throw new BrowserError('not_this_terminal', `${id} 안에서 부른 것이 아닙니다. 번호는 ORCA_TERMINAL_HANDLE 에 있는 것을 그대로 쓰십시오.`);
  return (me = id || `cwd:${process.cwd()}`);
}
export type Chrome = NonNullable<Awaited<ReturnType<typeof running>>>;
export type Info = { targetId: string; type: string; url: string; title: string; openerId?: string };

const connections = new Set<Cdp>();
export function disconnect() { for (const c of connections) c.close(); connections.clear(); }
const keep = (c: Chrome) => { connections.add(c.cdp); return c; };

export const targets = async (c: Chrome): Promise<Info[]> => (await c.cdp.send('Target.getTargets')).targetInfos.filter((t: Info) => t.type === 'page');

const newPage = (p: Pick<Page, 'owner' | 'profile' | 'target'> & Partial<Page>): Page => {
  const page = { id: randomUUID(), seq: Date.now(), at: 0, cwd: process.cwd(), ...p };
  savePage(page);
  return page;
};

/** 같은 탭을 두 명령이 함께 거두어도 파일은 하나다 */
const idOf = (target: string) => createHash('sha256').update(target).digest('hex').slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
/** 페이지가 스스로 연 탭(새 창 링크·팝업)은 연 탭의 주인 것이다. 사라진 탭의 파일은 치운다 */
export async function adopt(profile: string, chrome: Chrome): Promise<Map<string, Info>> {
  const infos = new Map((await targets(chrome)).map((t) => [t.targetId, t]));
  const known = new Map(pages().filter((p) => p.profile === profile).map((p) => [p.target, p]));
  for (const [target, p] of known) if (!infos.has(target)) { await unbind(p); dropPage(p.id); known.delete(target); }
  for (let found = true; found;) {
    found = false;
    for (const t of infos.values()) {
      const from = t.openerId && known.get(t.openerId);
      if (from && !known.has(t.targetId)) { known.set(t.targetId, newPage({ id: idOf(t.targetId), owner: from.owner, profile, target: t.targetId, cwd: from.cwd })); found = true; }
    }
  }
  return infos;
}
export async function sync(profile: string): Promise<{ chrome: Chrome; infos: Map<string, Info> } | null> {
  const up = await running(profile);
  if (!up) return null;
  const chrome = keep(up);
  return { chrome, infos: await adopt(profile, chrome) };
}

export type Tab = Page & { info: Info; chrome: Chrome };
/** 내 탭. 만든 차례대로다 */
export async function mine(): Promise<Tab[]> {
  const seen = new Map<string, Awaited<ReturnType<typeof sync>>>();
  for (const p of pages()) if (!seen.has(p.profile)) seen.set(p.profile, await sync(p.profile));
  return pages().filter((p) => p.owner === owner()).flatMap((p) => {
    const s = seen.get(p.profile), info = s?.infos.get(p.target);
    return s && info ? [{ ...p, info, chrome: s.chrome }] : [];
  });
}
export const current = (tabs: Tab[]): Tab | undefined => [...tabs].sort((a, b) => b.at - a.at || a.seq - b.seq)[0];

export async function resolve(pageId?: string): Promise<Tab> {
  const tabs = await mine(), tab = pageId ? tabs.find((t) => t.id === pageId) : current(tabs);
  if (tab) {
    // 팝업·다시 띄운 크롬·스스로 꺼진 데몬은 아직 이 탭에 묶여 있지 않다
    await bind(tab, tab.chrome.port);
    return tab;
  }
  if (pageId) throw new BrowserError('browser_tab_not_found', `Browser page ${pageId} was not found`);
  throw new BrowserError('browser_no_tab', 'No browser tab open in this worktree');
}

export function touchTab(t: { id: string; profile: string }) {
  touch(usedFile(t.profile));
  if (readJson(pageFile(t.id))) touch(pageFile(t.id));
}
/** 오래 걸리는 명령이 도는 동안 상주가 안 쓰는 것으로 보지 않게 한다 */
export function hold(t: { id: string; profile: string }, every: number): () => void {
  touchTab(t);
  const timer = setInterval(() => touchTab(t), every);
  return () => { clearInterval(timer); touchTab(t); };
}

export async function save(t: Tab, change: Partial<Page>) {
  const { info: _i, chrome: _c, ...page } = t;
  Object.assign(t, change);
  savePage({ ...page, ...change });
}

export function ensureProfile(id: string) {
  const all = profiles();
  if (!all.profiles.some((p) => p.id === safeProfile(id))) saveProfiles({ ...all, profiles: [...all.profiles, { id, label: id, scope: 'isolated' }] });
}

/** 명령이 시켜서 쓰는 권한만 상주에게 허락시킨다 */
export async function grant(t: Tab, permissions: string[]) {
  const all = [...new Set([...readJson<string[]>(ade(`${t.profile}.grants`)) ?? [], ...permissions])];
  rmSync(ade(`${t.profile}.granted`), { force: true });
  writeJson(ade(`${t.profile}.grants`), all);
  process.kill(t.chrome.pid, 'SIGUSR2');
  for (const end = Date.now() + 3000; !readJson(ade(`${t.profile}.granted`)); await new Promise((ok) => setTimeout(ok, 20))) {
    if (Date.now() > end) throw new BrowserError('browser_error', '브라우저 권한을 허락하지 못했습니다');
  }
}

/** 받기 설정을 상주가 다시 정하게 하고, 그렇게 될 때까지 기다린다 */
export async function downloads(profile: string, keeper: number, done: (a: Applied) => boolean) {
  process.kill(keeper, 'SIGUSR2');
  for (const end = Date.now() + 3000; ; await new Promise((ok) => setTimeout(ok, 20))) {
    const a = readJson<Applied>(appliedFile(profile));
    if (a && done(a)) return;
    if (Date.now() > end) throw new BrowserError('browser_error', '브라우저의 받기 설정을 바꾸지 못했습니다');
  }
}

async function stop(profile: string) {
  const k = readJson<Keeper>(keeperFile(profile));
  if (!k || !alive(k.pid)) return;
  process.kill(k.pid, 'SIGTERM');
  for (const end = Date.now() + 12_000; alive(k.pid) && Date.now() < end;) await new Promise((ok) => setTimeout(ok, 50));
}
export const stopProfile = (profile: string) => locked(profile, () => stop(profile));

/** 창 없이 돌던 크롬을 창 있는 것으로 바꾼다. 페이지를 다시 여는 것이라, 남의 탭이 있으면 하지 않는다 */
async function show(profile: string): Promise<Chrome> {
  const s = await sync(profile);
  if (!s || s.chrome.headed) return keep(await launch(profile, true));
  const open = pages().filter((p) => p.profile === profile);
  if (open.some((p) => p.owner !== owner())) {
    process.stderr.write('note: 다른 터미널이 같은 프로필을 쓰고 있어 창을 띄우지 않았습니다. 그 탭을 닫거나 --profile 로 다른 프로필을 쓰십시오.\n');
    return s.chrome;
  }
  await stop(profile);
  const chrome = keep(await launch(profile, true));
  for (const p of open) {
    const { targetId } = await chrome.cdp.send('Target.createTarget', { url: s.infos.get(p.target)!.url, newWindow: true });
    savePage({ ...p, target: targetId, ab: undefined });
  }
  return chrome;
}
export const reveal = (profile: string) => locked(profile, () => show(profile));

/** 빈 탭을 만들고 데몬을 묶어 돌려준다. 주소는 부른 쪽이 연다 */
export async function open(profile: string, o: { focus?: boolean; id?: string; at?: number; seq?: number } = {}): Promise<Tab> {
  ensureProfile(profile);
  return locked(profile, async () => {
    touch(usedFile(profile));
    // 곱게 꺼지지 못한 크롬에 붙어 있던 데몬을 거둔다
    const old = await running(profile);
    if (old) keep(old); else for (const p of pages()) if (p.profile === profile) await unbind(p);
    const chrome = o.focus ? await show(profile) : keep(await launch(profile));
    const { targetId } = await chrome.cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const first = !pages().some((p) => p.owner === owner());
    const page = newPage({ owner: owner(), profile, target: targetId, at: o.at ?? (first ? Date.now() : 0), ...o.id ? { id: o.id } : {}, ...o.seq ? { seq: o.seq } : {} });
    await bind(page, chrome.port);
    if (o.focus) await chrome.cdp.send('Target.activateTarget', { targetId });
    return { ...page, info: { targetId, type: 'page', url: 'about:blank', title: '' }, chrome };
  });
}

export async function close(t: Tab) {
  await unbind(t);
  await t.chrome.cdp.send('Target.closeTarget', { targetId: t.target }).catch(() => {});
  dropPage(t.id);
}
export { ab, attach, bind };
