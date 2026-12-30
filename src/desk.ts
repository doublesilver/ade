// 대역 명령(cli.ts)과 우편(mail.ts)이 서버에서 빌려 쓰는 것. 시험에서는 가짜로 바꿔 끼운다.
import type { Autos } from './auto.ts';
import type { Row } from './hub.ts';

/** 은석님을 기다리거나 할 일이 남은 칸이라 세션이 닫으면 안 되는 까닭. 없으면 ''. 먼저 Room 의 read 로 읽게 하고 부른다 */
export const stays = (r: ReturnType<Room['row']>): string => (!r ? ''
  : r.state === 'window' || r.asks ? '은석님의 답을 기다리는 것이 있습니다'
  : ['cut', 'ended', 'lost'].includes(r.state) && r.sid && !r.twin ? '꺼진 세션이라 은석님이 되살리실 수 있는 칸입니다'
  : r.maybe ? `은석님의 답을 기다리는 것이 있을 수 있습니다(${r.maybe})`
  : r.unsure ? '마지막 보고를 아직 읽지 못해 은석님께 여쭌 것이 있는지 모릅니다(잠시 뒤 다시 해 보십시오)'
  : r.held ? '은석님을 기다리는 칸입니다(답하지 않으신 지 사흘이 넘은 물음이 있거나, 한도나 오류로 멈춰 있습니다)'
  : r.wakes.length ? `그 세션이 걸어 둔 예약이 ${r.wakes.length}개 남아 있고 닫으면 울리지 않습니다(다음 ${new Date(r.wakes[0].at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}). 필요 없는 예약이면 그 세션이 거둔 뒤에 다시 하십시오` : '');

export type DeskTerm = {
  /** term_<uuid>. 상주 프로세스가 붙든 터미널의 번호이자 우편 주소 */
  id: string;
  title: string;
  folder: string;
  branch: string;
  tab: string;
  /** 그 안에서 도는 Claude 의 대화 번호와 프로세스. 셸만 있으면 null */
  sid: string | null;
  pid: number | null;
  busy: boolean;
  /** 마지막으로 글이 나온 때(ms) */
  out: number;
  /** 은석님이 마지막으로 치시거나 답하신 때(ms). 기계가 넣은 글은 세지 않는다. 앱을 껐다 켜도 남는다. 이 칸을 닫아도 되는지 볼 때 쓴다 */
  used: number;
  /** 자판이 마지막으로 눌린 때. 화살표도 센다(휠을 굴리셔도 같은 글쇠가 온다). 겹쳐 넣지 않으려고 본다 */
  keyed: number;
  /** 그때 치신 글을 Enter 로 보내지 않으셨다. 입력 칸을 읽을 수 없는 프로그램에서만 본다 */
  half?: boolean;
  /** 닫혔던 것을 은석님이 되살리셨다. 세션이 도로 닫지 않는다 */
  mine?: boolean;
};
export type Desk = {
  /** 끝나지 않은 터미널 전부 */
  list(): Promise<DeskTerm[]>;
  /** 화면 아래쪽 lines 줄. solid 면 흐린 글자를 빈칸으로 바꾼 것 */
  text(id: string, lines: number, solid?: boolean): Promise<string>;
  /** 받은 글자를 그대로 넣는다. 줄바꿈도 붙여넣기 표시도 더하지 않는다 */
  type(id: string, d: string): Promise<void>;
  /** 지금 이 터미널에 기계가 글을 넣으면 안 되는 까닭(확인창이 떠 있음, 쓰다 만 글이 있음, Claude 가 아님 …). 넣어도 되면 '' */
  hold(id: string): Promise<string>;
};

/** 새 터미널. line 은 셸이 뜬 뒤 칠 한 줄이고, agent 면 그 줄이 Claude 같은 세션을 띄운다. near 를 주면 그 칸을 나눠 연다 */
export type NewTerm = { /** 미리 정해 둔 번호. 여는 사이에 앱이 꺼져도 어느 터미널인지 안다 */ id?: string; folder: string; title?: string; line?: string; agent?: boolean; near?: string; dir?: 'row' | 'col' };
/** 대역 명령만 빌려 쓰는 것. 우편은 위의 것으로 충분하다 */
export type Room = Desk & {
  /** 열고, 목록에 보일 때 번호를 준다 */
  open(o: NewTerm): Promise<string>;
  /** 묻지 않고 닫고, 목록을 새로 읽는다. 닫아도 되는지는 부르는 쪽이 먼저 따진다 */
  close(id: string): Promise<void>;
  /** 목록의 줄. 닫힌 터미널이면 없다 */
  row(id: string): Pick<Row, 'state' | 'asks' | 'held' | 'maybe' | 'unsure' | 'line' | 'since' | 'named' | 'sid' | 'wakes' | 'twin'> | undefined;
  /** 은석님이 이 칸에 마지막으로 치시거나 답하신 때(ms). 셸이 꺼져 list 에서 빠진 칸도 안다 */
  used(id: string): number;
  /** 이 칸의 보고를 아직 읽지 못했으면 읽게 하고 기다린다(1분까지). 앱을 꺼 두셨어도 읽는다. 목록을 제대로 읽었는가(signal 이 끊기면 아니다). 기다리는 사이에 은석님이 손대셨을 수 있으니 뒤에 다시 살핀다 */
  read(id: string, signal?: AbortSignal): Promise<boolean>;
  /** 목록을 지금 다시 읽는다. 제대로 읽었는가. 못 읽은 것을 「닫혔다」로 알면 도는 워커를 실패로 적는다 */
  sure(): Promise<boolean>;
  name(id: string, name: string): void;
  /** 다른 세션이 이 셸에 표식 없이 그대로 친다고 적는다. 치기 전에 부른다 */
  lend(id: string): void;
  /** 그 안에서 부른 명령이면 표를 함께 보내오는 터미널인가 */
  sealed(id: string): boolean;
  tell(title: string, body: string, path: string): void;
  autos: Autos;
};
