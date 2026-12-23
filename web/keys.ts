// 누른 키가 터미널에 무엇을 보낼지. 확장 키(kitty)를 켠 프로그램에는 xterm 이 알아서 보내므로, 여기 있는 것은 그것만으로 모자란 것뿐이다.
// 바이트는 오르카의 키 표(MIT, Copyright (c) 2026 Lovecast Inc.)를 따랐다.

type Key = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>;

/** 자판이 한글이어도 자리로 알아낸 영문 글자. 글자 키가 아니면 '' */
export function letter(e: Key): string {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  return e.key > '\x7f' && /^Key[A-Z]$/.test(e.code) ? e.code[3].toLowerCase() : '';
}

/** undefined 는 xterm 에 맡긴다는 뜻이고, '' 는 아무것도 보내지 않는다는 뜻이다 */
export function keyText(e: Key, kitty: boolean): string | undefined {
  const only = (mod: 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey') => (['ctrlKey', 'altKey', 'metaKey', 'shiftKey'] as const).every((m) => e[m] === (m === mod));
  if (only('ctrlKey')) {
    const l = letter(e);
    // Claude 가 받으면 스스로 멈추는데, 셸 없이 띄운 터미널에서는 되살릴 길이 없다
    if (l === 'z') return '';
    // 그대로 두면 「ㅊ」에 Ctrl 을 붙여 보내고 Claude 는 알아듣지 못한다
    if (l && e.key > '\x7f') return String.fromCharCode(l.charCodeAt(0) - 96);
  }
  if (e.key === 'Enter' && only('shiftKey') && !kitty) return '\x1b\r';
  if (only('altKey') && !kitty) {
    if (e.key === 'ArrowLeft') return '\x1bb';
    if (e.key === 'ArrowRight') return '\x1bf';
  }
  if (only('metaKey')) {
    if (e.key === 'Delete') return '\x0b';
    if (e.key === 'ArrowLeft') return kitty ? undefined : '\x01';
    if (e.key === 'ArrowRight') return kitty ? undefined : '\x05';
    if (e.key === 'Backspace') return kitty ? undefined : '\x15';
  }
  // 나머지 ⌘ 조합은 앱과 메뉴의 것이다
  return e.metaKey ? '' : undefined;
}
