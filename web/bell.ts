// 폰 알림을 받을 자리를 브라우저에서 받아 맥에 알린다.
import { el, post } from './dom.ts';
import { note } from './model.ts';
import { dialog } from './windows.ts';

const b64 = (b: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(b ?? new ArrayBuffer(0)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const can = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const place = async () => { const r = await navigator.serviceWorker.ready; return { r, sub: await r.pushManager.getSubscription() }; };
async function join(vapid: string): Promise<string> {
  let { r, sub } = await place();
  // 맥의 서명 열쇠가 바뀌었으면 옛 자리로는 아무것도 오지 않는다
  if (sub && b64(sub.options.applicationServerKey) !== vapid) { await sub.unsubscribe(); sub = null; }
  sub ??= await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapid });
  return (await post('push', { sub: { endpoint: sub.endpoint, p256dh: b64(sub.getKey('p256dh')), auth: b64(sub.getKey('auth')) } })).error ?? '';
}
/** 켜 두셨는데 맥이 모르면(맥 쪽 기록이 지워졌거나 자리가 바뀜) 다시 알린다 */
export async function rejoin(me: { push: boolean; vapid: string }): Promise<void> {
  if (!can() || Notification.permission !== 'granted') return;
  const { sub } = await place();
  if (sub && (!me.push || b64(sub.options.applicationServerKey) !== me.vapid)) await join(me.vapid);
}
export async function bell(vapid: string): Promise<void> {
  if (!can()) return note('이 브라우저는 알림을 받을 수 없습니다. 크롬으로 열어 주세요.');
  const on = Notification.permission === 'granted' && !!(await place()).sub, say = el('span', { role: 'status' });
  const go = el('button', { type: 'button', class: on ? '' : 'go', onclick: async () => {
    go.disabled = true;
    try {
      if (on) { await (await place()).sub?.unsubscribe(); const r = await post('push', { sub: null }); if (r.error) throw new Error(r.error); }
      else {
        if (await Notification.requestPermission() !== 'granted') throw new Error('폰에서 알림이 막혀 있습니다. 주소창 왼쪽 단추의 「권한」에서 알림을 허용해 주세요.');
        const bad = await join(vapid);
        if (bad) throw new Error(bad);
      }
      d.close();
      note(on ? '이 폰으로는 알리지 않습니다.' : '이 폰으로 알립니다.');
    } catch (e) { say.textContent = (e as Error).message; go.disabled = false; }
  } }, on ? '알림 끄기' : '알림 켜기');
  const d = dialog('폰 알림', el('p', {}, `물음이 올라오거나 세션이 일을 마치면 이 폰으로 알립니다. ${on ? '지금 켜져 있습니다.' : '지금은 꺼져 있습니다.'}`),
    el('p', { class: 'src' }, '맥을 보고 계실 때는 보내지 않습니다. 알림에는 세션 이름까지만 싣고, 보고 내용은 싣지 않습니다.'), el('p', { class: 'bar' }, go, say));
}
