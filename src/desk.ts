// 대역 명령(cli.ts)과 우편(mail.ts)이 서버에서 빌려 쓰는 것. 시험에서는 가짜로 바꿔 끼운다.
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
  /** 은석님이 마지막으로 자판을 치신 때(ms). 기계가 넣은 글은 세지 않는다 */
  keyed: number;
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
