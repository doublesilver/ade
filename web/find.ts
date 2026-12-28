// 카드 글에서 찾기. 글자를 건드리지 않고 칠하기만 해서, 쓰시던 글과 단추는 그대로다.
const BLOCK = 'p, li, td, th, h2, h3, h4, pre, div';

/** 터미널 칸의 찾기와 같은 모양이다 */
export function finder(root: HTMLElement): { find(text: string, back?: boolean): boolean; endFind(): void; focus(): void } {
  let at = -1, last = '', now: Range | undefined;
  function hits(q: string): Range[] {
    const nodes: { n: Text; from: number }[] = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let all = '', block: Element | null = null;
    // 굵은 글씨나 코드로 나뉜 글자는 이어 보고, 문단이 바뀌면 끊는다
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      if (n.parentElement!.closest('button, textarea') || !n.parentElement!.checkVisibility()) continue;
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
      // 카드가 새로 그려졌으면 칠해 둔 곳이 비어 있다. 그때는 처음부터 다시 본다
      at = !all.length ? -1 : text !== last || now?.collapsed ? 0 : (at + (back ? -1 : 1) + all.length) % all.length;
      [last, now] = [text, all[at]];
      CSS.highlights.set('hit', new Highlight(...all));
      CSS.highlights.set('hit-now', new Highlight(...all.slice(at, at + 1)));
      if (!now) return false;
      const here = now.getBoundingClientRect(), scale = root.currentCSSZoom, wide = now.startContainer.parentElement!.closest('.wide'), w = wide?.getBoundingClientRect();
      root.scrollTop += (here.top - root.getBoundingClientRect().top) / scale - root.clientHeight / 3;
      // 표는 따로 옆으로 구른다
      if (w && (here.left < w.left || here.right > w.right)) wide!.scrollLeft += (here.left - w.left) / scale - wide!.clientWidth / 3;
      return true;
    },
    endFind() { CSS.highlights.delete('hit'); CSS.highlights.delete('hit-now'); },
    focus() { root.focus({ preventScroll: true }); },
  };
}
