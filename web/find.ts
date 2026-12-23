// 카드 글에서 찾기. 글자를 건드리지 않고 칠하기만 해서, 쓰시던 글과 단추는 그대로다.
const BLOCK = 'p, li, td, th, h2, h3, h4, pre, div';

/** 터미널 칸의 찾기와 같은 모양이다 */
export function finder(root: HTMLElement): { find(text: string, back?: boolean): boolean; endFind(): void; focus(): void } {
  let at = -1, last = '';
  function hits(q: string): Range[] {
    const nodes: { n: Text; from: number }[] = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let all = '', block: Element | null = null;
    // 굵은 글씨나 코드로 나뉜 글자는 이어 보고, 문단이 바뀌면 끊는다
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      if (n.parentElement!.closest('button, textarea, [hidden]')) continue;
      const b = n.parentElement!.closest(BLOCK);
      if (b !== block) all += '\n';
      block = b;
      nodes.push({ n, from: all.length });
      all += n.data;
    }
    const spot = (i: number, before: boolean): [Text, number] => { const x = nodes.findLast(({ from }) => (before ? from < i : from <= i))!; return [x.n, i - x.from]; };
    return [...all.matchAll(new RegExp(q.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'giu'))].map((m) => { const r = new Range(); r.setStart(...spot(m.index, false)); r.setEnd(...spot(m.index + m[0].length, true)); return r; });
  }
  return {
    find(text, back = false) {
      const all = text.trim() ? hits(text) : [];
      at = !all.length ? -1 : text !== last ? 0 : (at + (back ? -1 : 1) + all.length) % all.length;
      last = text;
      CSS.highlights.set('hit', new Highlight(...all));
      CSS.highlights.set('hit-now', new Highlight(...all.slice(at, at + 1)));
      if (at < 0) return false;
      const here = all[at].getBoundingClientRect(), box = root.getBoundingClientRect();
      root.scrollTop += (here.top - box.top) / root.currentCSSZoom - root.clientHeight / 3;
      return true;
    },
    endFind() { CSS.highlights.delete('hit'); CSS.highlights.delete('hit-now'); },
    focus() { root.focus({ preventScroll: true }); },
  };
}
