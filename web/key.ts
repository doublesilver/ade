// 브라우저로 여셨을 때의 열쇠. 쿠키는 이 맥의 다른 포트에서 도는 서버에도 실려 가므로 쓰지 않고, 이 포트의 이 탭에만 남는 곳에 둔다.
// 맥 앱에서는 앱이 요청마다 붙이므로 비어 있다.
// 폰에서는 맥에서 허락받은 그 기기의 열쇠를 쓴다. 주 열쇠는 폰에 가지 않는다(phone.ts).
const kept = () => sessionStorage.getItem('key') ?? localStorage.getItem('device') ?? '';

/** 주소에 실려 온 한 번짜리 표를 열쇠로 바꾼다. 들어올 수 없으면 까닭을 준다 */
export async function enter(app: boolean): Promise<string> {
  const k = new URLSearchParams(location.search).get('k');
  if (k) {
    history.replaceState(null, '', location.pathname);
    const r = await fetch('/enter', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ k }) }).then((x) => x.json() as Promise<{ key?: string }>).catch(() => ({ key: '' }));
    if (r.key) sessionStorage.setItem('key', r.key);
  }
  return app || kept() ? '' : '이 주소로는 들어올 수 없습니다. 터미널에서 npm start 로 다시 열어 주세요.';
}
export const request = (path: string, o: RequestInit & { headers?: Record<string, string> } = {}) => fetch(path, { ...o, headers: { ...o.headers, ...(kept() ? { authorization: `Bearer ${kept()}` } : {}) } });
/** 브라우저는 연결 줄에 머리글을 붙이지 못한다. 쓸 규약의 이름을 적는 자리에 함께 싣는다 */
export const dial = () => new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`, kept() ? ['ade', kept()] : []);
