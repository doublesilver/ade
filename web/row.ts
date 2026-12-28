// 세션 목록의 한 줄. 맥의 왼쪽 목록과 폰의 첫 화면이 함께 쓴다.
import type { Row } from '../src/hub.ts';
import { mine } from './card.ts';
import { ago, el } from './dom.ts';
import { cardOf, MARK } from './model.ts';

/** 줄의 모양과, 지금 어떤지 부르는 말 */
export function face(r: Row): [string, string] {
  const c = cardOf(r.term), hot = r.asks || (c && mine(c));
  return hot && r.state !== 'window' && r.state !== 'cut' ? ['wants', r.asks ? '답을 기다림' : '봐 주셔야 함'] : MARK[r.state];
}
export function sess(r: Row, more: Record<string, unknown>, mate = false): HTMLElement {
  const c = cardOf(r.term), [cls, word] = face(r), line = r.line || (c?.by === 'failed' ? '요약하지 못했습니다' : c?.by === 'pending' ? '보고를 읽는 중' : word);
  return el('button', { type: 'button', class: `sess ${cls}${r.fresh ? ' fresh' : ''}${mate ? ' mate' : ''}`, 'data-key': r.term, title: `${r.name}\n${line}`, ...more },
    el('i', { title: word, 'aria-label': word }), el('b', {}, r.name), r.asks ? el('em', {}, String(r.asks)) : null,
    el('small', {}, line), r.state === 'shell' ? null : el('time', {}, ago(r.since)));
}
