// 다른 글 칸이나 다른 앱에서 돌아온 직후 한글이 안 먹는 맥의 버릇을 푼다. 맥이 앞 칸의 입력 상태를 붙들고 있어서다(electron#32307, 오르카 #23864).
// 한 프레임 초점을 놓았다 다시 잡으면 새로 만든다. 오르카 terminal-ime-input-context-refresh 에서 옮겼다(MIT, Copyright (c) 2026 Lovecast Inc.).

export type Refresh = {
  /** 잠깐 놓은 사이. 이때의 초점 알림은 진짜가 아니다 */
  readonly busy: boolean;
  /** 조합을 지금 끝낸다. 입력기도 쥐고 있던 글자를 놓으므로 나중에 또 확정하지 않는다 */
  finish(): void;
  dispose(): void;
};

/** done: 놓았던 초점을 다시 잡았거나, 그사이 다른 곳이 가져가 그만두었다 */
export function refreshOnReturn(area: HTMLTextAreaElement, done: () => void): Refresh {
  let busy = false, returning = false, frame = 0, timer = 0;
  const back = () => {
    if (!busy) return;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    removeEventListener('keydown', back, true);
    // 그사이 다른 곳이 초점을 가져갔으면 뺏지 않는다
    if (area.isConnected && (!document.activeElement || document.activeElement === document.body)) area.focus();
    busy = false;
    done();
  };
  const renew = () => {
    if (busy) return;
    busy = true;
    area.blur();
    frame = requestAnimationFrame(back);
    timer = window.setTimeout(back, 100); // 가려진 창은 프레임이 돌지 않는다
    addEventListener('keydown', back, true); // 그 틈에 친 글자를 흘리지 않게
  };
  const onFocus = (e: FocusEvent) => {
    const from = e.relatedTarget, came = returning;
    returning = false;
    if (came || from instanceof HTMLTextAreaElement || from instanceof HTMLInputElement || (from instanceof HTMLElement && from.isContentEditable)) renew();
  };
  // 창이 돌아오면 크롬은 창에 먼저, 글 칸에 나중에 알린다. 여기서 바로 놓으면 돌아왔다는 진짜 알림까지 버려진다
  const onWindow = () => { returning = document.activeElement === area; };
  area.addEventListener('focus', onFocus);
  addEventListener('focus', onWindow);
  return {
    get busy() { return busy; },
    finish() {
      const was = busy;
      busy = true;
      area.blur();
      area.focus();
      busy = was;
    },
    dispose() {
      area.removeEventListener('focus', onFocus);
      removeEventListener('focus', onWindow);
      removeEventListener('keydown', back, true);
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      if (busy) { busy = false; done(); }
    },
  };
}
