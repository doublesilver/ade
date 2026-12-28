// 가짜 Claude 의 선택지 창. 글쇠에 반응하는 법과 그리는 모양은 진짜(2.1.358)에서 재어 옮겼다.
// 물음에 shown 이 있으면 기록에 적힌 것과 다른 글을 그린다.
// 한 개 고르기는 숫자를 누르면 골라져 다음 물음으로 가고, 여러 개 고르기는 숫자가 켜고 끈다. 커서가 직접 쓰는 줄에 있으면 숫자도 글이 된다.
const FREE = 'Type something else', wide = (c) => (c.codePointAt(0) > 0x10ff && !/[\u2010-\u28ff]/.test(c) ? 2 : 1);

export class Ask {
  constructor(questions) {
    this.qs = questions;
    this.at = 0;
    this.st = questions.map(() => ({ row: 0, one: -1, on: new Set(), text: '', mine: false }));
    this.end = 0;
  }
  get last() { return this.at === this.qs.length; }
  /** 고른 것이 모두 모이면 물음 글 → 답 */
  answers() {
    return Object.fromEntries(this.qs.map((q, i) => { const s = this.st[i], free = s.text && s.text.includes(',') && s.on.size ? `"${s.text}"` : s.text;
      return [q.question, (q.multiSelect ? [...[...s.on].sort().filter((k) => k < q.options.length).map((k) => q.options[k].label), ...(s.on.has(q.options.length) && s.text ? [free] : [])].join(', ') : s.mine ? s.text : q.options[s.one]?.label) ?? '']; }));
  }
  /** 창이 닫히면 'done' 이나 'cancel' */
  #next() { if (this.qs.length === 1) return 'done'; this.at++; return ''; }
  key(p) {
    const n = this.qs.length;
    if (p === '\x1b') return 'cancel';
    if (this.last) {
      if (p === '\x1b[A' || p === '\x1b[B') this.end = 1 - this.end;
      else if (p === '\x1b[D') this.at--;
      else if (p === '1' || (p === '\r' && !this.end)) return 'done';
      else if (p === '2' || p === '\r') return 'cancel';
      return '';
    }
    const q = this.qs[this.at], s = this.st[this.at], free = q.options.length, rows = free + (q.multiSelect ? 2 : 1), typing = s.row === free;
    if (p === '\x1b[A') s.row = (s.row + rows - 1) % rows;
    else if (p === '\x1b[B') s.row = (s.row + 1) % rows;
    else if (p === '\x1b[D') { if (!typing && this.at) this.at--; }
    else if (p === '\x1b[C') { if (!typing && n > 1) this.at++; }
    else if (p === '\t') { if (n > 1 && !typing) this.at++; else if (q.multiSelect) s.row = free + 1; }
    else if (p === '\x7f') { if (typing) s.text = [...s.text].slice(0, -1).join(''); if (!s.text) s.on.delete(free); }
    else if (p === '\r') {
      if (q.multiSelect) return s.row === free + 1 ? this.#next() : (s.row = free + 1, '');
      if (typing && !s.text) return '';
      s.mine = typing;
      s.one = typing ? -1 : s.row;
      return this.#next();
    } else if (/^[1-9]$/.test(p) && !typing) {
      const k = Number(p) - 1;
      if (k > free) return '';
      if (q.multiSelect) { if (s.on.has(k)) s.on.delete(k); else s.on.add(k); return ''; }
      s.row = k;
      if (k < free) { s.one = k; s.mine = false; return this.#next(); }
    } else if (p === ' ' && !typing) { if (q.multiSelect && s.row < free) { if (s.on.has(s.row)) s.on.delete(s.row); else s.on.add(s.row); } }
    else { s.text += p; s.row = free; if (q.multiSelect) s.on.add(free); }
    return '';
  }
  /** shut: 입력 칸에 글이 남아 있을 때 · soon: 그 글을 치운 바로 뒤. 둘 다 글쇠를 받지 않는다 */
  lines(cols, rows, state = '') {
    const out = [], put = (lead, more, text) => { let l = lead, n = [...lead].reduce((a, c) => a + wide(c), 0); for (const w of text.split(/(?<= )/)) { const m = [...w].reduce((a, c) => a + wide(c), 0); if (n + m > cols - 4 && l !== lead) { out.push(l.trimEnd()); l = more; n = more.length; } l += w; n += m; } out.push(l.trimEnd()); };
    const done = (i) => { const s = this.st[i]; return s.one >= 0 || s.mine || s.on.size > 0; };
    /** 접혀서 안 보이는 선택지의 수 */
    let hid = 0;
    out.push(this.qs.length === 1 ? `  Ask · ${this.qs[0].header}` : `  Ask  ${this.qs.map((q, i) => `${q.header}${done(i) ? ' ✔' : ''}`).join('   ')}   Submit`, '');
    let help = '↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel';
    if (this.last) {
      const a = this.answers();
      for (const q of this.qs) put(`  ${q.header}:  `, '         ', a[q.question]);
      out.push('', ...['Submit answers', 'Cancel'].map((t, i) => `  ${this.end === i ? '❯' : ' '} ${i + 1}. ${t}`));
    } else {
      const q = this.qs[this.at], s = this.st[this.at], free = q.options.length, ask = q.shown ?? q.question, many = ask.includes('\n') || [...ask].reduce((a, c) => a + wide(c), 0) > cols - 6;
      for (const l of ask.split('\n')) put(many ? '  │ ' : '  ', '  │ ', l);
      // 낮은 칸에서는 커서가 있는 쪽 몇 개만 보인다. 9~26줄에서 하나씩 잰 규칙이다
      const n = Math.max(1, Math.floor((rows - 8) / 2)), from = Math.max(0, Math.min(s.row, free) - n + 1), in_ = (k) => k >= from && k < from + n;
      hid = Math.max(0, free + 1 - n);
      const row = (k, text) => { const box = q.multiSelect ? `[${s.on.has(k) ? '✔' : ' '}] ` : ''; put(`  ${!state && s.row === k ? '❯' : k === from && k ? '↑' : k === from + n - 1 && k < free ? '↓' : ' '} ${k + 1}. ${box}`, q.multiSelect ? '           ' : '       ', `${text}${!q.multiSelect && s.one === k ? ' ✔' : ''}`); };
      q.options.forEach((o, k) => { if (!in_(k)) return; row(k, o.label); if (o.description) put(q.multiSelect ? '           ' : '       ', q.multiSelect ? '           ' : '       ', o.description); });
      if (in_(free)) row(free, s.text || FREE);
      if (q.multiSelect) out.push(`  ${s.row === free + 1 ? '❯' : ' '}    ${this.qs.length > 1 ? 'Next' : 'Submit'}`);
      help = s.row === free ? `↑/↓ to navigate · enter to ${q.multiSelect ? 'confirm' : 'submit'} · ctrl+g to edit in Vim · esc to cancel` : `↑/↓ to navigate · ${this.qs.length > 1 ? '←/→ to switch · ' : ''}${q.multiSelect ? 'space to toggle' : 'enter to select'} · esc to cancel`;
    }
    // 좁으면 앞의 도움말부터 빠진다
    while (help.length + 2 > cols && help.split(' · ').length > 3) help = help.split(' · ').slice(1).join(' · ');
    const foot = [];
    if (state) foot.push(state === 'shut' ? '  Send or clear your message to answer · ctrl+s to stash' : '  You can answer in a moment');
    else { const cut = help.length + 2 > cols ? help.lastIndexOf(' ', cols - 3) : -1; foot.push(`  ${cut < 0 ? help : help.slice(0, cut)}`, ...(cut < 0 ? [] : [`  ${help.slice(cut + 1)}`])); }
    // 창이 칸보다 크면 위를 자르고, 몇 줄 잘랐는지 아래에 적는다
    const room = rows - foot.length - 2;
    if (out.length <= room) return ['─'.repeat(cols - 1), ...out, hid ? `  +${hid} more option${hid > 1 ? 's' : ''}` : '', ...foot];
    const seen = out.filter(Boolean), gone = seen.length - (rows - foot.length - 2);
    return [...seen.slice(Math.max(gone, 0)), ` ↑ ${Math.max(gone, 1)} more lines${hid ? ` · +${hid} more option${hid > 1 ? 's' : ''} · Option ${this.st[this.at].row + 1} selected` : ''}`, ...foot];
  }
}
