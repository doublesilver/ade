// 목록에서 줄이나 폴더 이름을 끌어 순서를 바꾼다.

/** 끄는 중에는 목록을 다시 그리지 않아야 한다. 잡고 있던 줄이 사라진다 */
export let dragging = false;

/**
 * 누른 채 6px 넘게 움직이면 끌기로 본다. rows 는 놓을 수 있는 자리들이고, 놓은 자리의 앞(after=false)이나 뒤로 옮긴다.
 * done 은 끝나면 반드시 불린다. 제자리에 놓았거나 Esc 를 누르셨으면 to 가 null 이다
 */
export function drag(e: PointerEvent, rows: HTMLElement[], done: (to: HTMLElement | null, after: boolean) => void): void {
  if (e.button || rows.length < 2) return;
  const me = e.currentTarget as HTMLElement, box = me.closest<HTMLElement>('#sessions')!, y0 = e.clientY, quit = new AbortController(), on = { signal: quit.signal };
  let to: HTMLElement | null = null, after = false;
  const mark = () => { for (const r of rows) { r.classList.toggle('drop-above', r === to && !after); r.classList.toggle('drop-below', r === to && after); } };
  const end = (keep: boolean) => {
    quit.abort();
    if (!dragging) return;
    dragging = false;
    me.classList.remove('dragged');
    const [t, a] = keep ? [to, after] : [null, false];
    to = null;
    mark();
    // 놓는 순간의 click 은 「그 세션으로 가기」가 아니다
    const eat = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', eat, true));
    done(t, a);
  };
  addEventListener('pointermove', (m) => {
    if (!dragging) { if (Math.abs(m.clientY - y0) < 6) return; dragging = true; me.classList.add('dragged'); }
    const r = box.getBoundingClientRect();
    if (m.clientY < r.top + 24) box.scrollTop -= 8; else if (m.clientY > r.bottom - 24) box.scrollTop += 8;
    to = rows.reduce((a, b) => { const far = (x: HTMLElement) => { const q = x.getBoundingClientRect(); return Math.max(q.top - m.clientY, m.clientY - q.bottom, 0); }; return far(b) < far(a) ? b : a; });
    const q = to.getBoundingClientRect();
    after = m.clientY > (q.top + q.bottom) / 2;
    mark();
  }, on);
  addEventListener('pointerup', () => end(true), on);
  addEventListener('pointercancel', () => end(false), on);
  addEventListener('blur', () => end(false), on);
  addEventListener('keydown', (k) => { if (k.key === 'Escape' && dragging) { k.stopImmediatePropagation(); k.preventDefault(); end(false); } }, { ...on, capture: true });
}

/** 하나를 다른 하나의 앞이나 뒤로 옮긴 새 순서 */
export function moved<T>(all: T[], from: T, to: T, after: boolean): T[] {
  if (from === to) return all;
  const rest = all.filter((x) => x !== from), at = rest.indexOf(to) + (after ? 1 : 0);
  return [...rest.slice(0, at), from, ...rest.slice(at)];
}
