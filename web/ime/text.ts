// 조합을 거치지 않고 바로 들어온 글자를 차례대로 한 번씩 보낸다. 조합 중인 글자는 고쳐 둔 xterm 이 맡는다.
// 오르카 terminal-ime-native-text-forwarder · retained-hangul-commit · composition-transaction 에서 맥에 필요한 것만 옮겼다(MIT, Copyright (c) 2026 Lovecast Inc.).

const HANGUL = /[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7a3\ud7b0-\ud7ff\uffa0-\uffdc]/;
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'Fn']);
const plain = (e: KeyboardEvent) => e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey;

export type TextKeys = {
  /** 글자 키면 true. xterm 이 키 값을 보내지 않게 하고, 입력기가 정한 글자를 기다렸다가 보낸다 */
  claim(e: KeyboardEvent): boolean;
  dispose(): void;
};

/** settling: 끝난 조합의 글자를 xterm 이 아직 보내지 않았다 */
export function textKeys(area: HTMLTextAreaElement, send: (d: string) => void, settling: () => boolean): TextKeys {
  let armed = false;
  /** 이미 보냈지만 칸에 남겨 둔 한글. 맥 두벌식은 낱자를 먼저 확정해 놓고 제자리에서 고치기도 한다(ㅇ → 아) */
  let kept: { start: number; end: number; text: string } | null = null;
  const intact = (k: { start: number; end: number; text: string }) => area.value.slice(k.start, k.end) === k.text;

  function keep(d: string): boolean {
    const end = area.selectionEnd, start = end - d.length;
    if (!HANGUL.test(d) || area.selectionStart !== end || start < 0 || area.value.slice(start, end) !== d) { kept = null; return false; }
    // 이어서 확정된 것은 한 덩이로 둔다. 둘에 걸쳐 고쳐도 둘 다 지울 수 있게
    kept = kept && kept.end === start && intact(kept) ? { start: kept.start, end, text: kept.text + d } : { start, end, text: d };
    return true;
  }

  const onInput = (ev: Event) => {
    const e = ev as InputEvent;
    if (!armed) return;
    armed = false;
    if (e.inputType !== 'insertText') return;
    e.stopImmediatePropagation();
    // 앞 조합보다 먼저 나가면 순서가 뒤집힌다. 칸에 남겨 두면 xterm 이 조합 글자 뒤에 붙여 함께 보낸다
    if (settling()) return;
    if (e.data) send(e.data);
    // 비워 두지 않으면 맥이 앞 글자를 보고 빈칸 두 번을 마침표로 바꾼다
    if (!e.data || !keep(e.data)) area.value = '';
  };

  /** 남겨 둔 한글이 고쳐지려 하면, 새 글자가 나가기 전에 먼저 보낸 것을 지운다 */
  const onReplace = (ev: Event) => {
    const k = kept;
    if (!k || (ev instanceof InputEvent && ev.inputType !== 'insertText' && ev.inputType !== 'insertCompositionText')) return;
    const { selectionStart: from, selectionEnd: to, value } = area;
    // 지움 글쇠는 끝에서부터 지우므로, 마지막에 보낸 글자를 고칠 때만 맞다
    const tail = intact(k) && from < to && from >= k.start && to === k.end && to === value.length;
    if (tail || ev.type === 'compositionstart' || !intact(k)) kept = null;
    if (tail) send('\x7f'.repeat(Array.from(value.slice(from, to)).length));
  };

  /** Enter·Backspace·Ctrl+C 는 입력기를 거치지 않고 터미널의 글을 바꾼다. 남겨 둔 글자를 더 고치지 못하게 놓는다 */
  const onKey = (e: KeyboardEvent) => {
    const k = kept;
    if (!k || plain(e) || e.keyCode === 229 || e.isComposing || MODIFIERS.has(e.key)) return;
    kept = null;
    if (intact(k) && k.end === area.value.length) area.value = area.value.slice(0, k.start);
  };
  const drop = () => { armed = false; kept = null; };

  // xterm 이 글 칸에 먼저 걸어 둔 처리기보다 앞서야 하므로 바깥 요소의 capture 에 건다
  const box = area.closest('.xterm') as HTMLElement, on = [['input', onInput], ['beforeinput', onReplace], ['compositionstart', onReplace], ['keydown', onKey], ['blur', drop]] as [string, (e: Event) => void][];
  for (const [type, f] of on) box.addEventListener(type, f, true);
  return {
    claim(e) {
      if (e.type === 'keydown') {
        // 다음 키가 왔으면 앞 키는 글자 없이 끝난 것이다. 누르고만 있는 Shift 는 세지 않는다
        if (!MODIFIERS.has(e.key)) armed = plain(e) && !e.isComposing;
        return armed && plain(e);
      }
      return e.type === 'keypress' && armed;
    },
    dispose() { drop(); for (const [type, f] of on) box.removeEventListener(type, f, true); },
  };
}
