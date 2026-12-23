// 붙이거나 끌어다 놓은 파일과 그림을 경로로 바꾼다. 터미널과 카드의 답 칸이 함께 쓴다.
export type FileHooks = {
  /** 화면 아래에 잠깐 보일 한 줄(붙여넣기 실패 등) */
  note(text: string): void;
  /** 그림을 파일로 저장하고 그 자리를 돌려준다 */
  savePicture(picture: Blob): Promise<string>;
  /** 끌어다 놓은 파일의 진짜 자리. 알 수 없으면 '' */
  pathOf(file: File): string;
};
/** 셸과 Claude 가 같은 파일로 읽게 빈칸과 특수문자를 막는다. 줄바꿈이 든 이름은 막을 길이 없다 */
const quote = (path: string) => (/[\x00-\x1f\x7f\u2028\u2029]/.test(path) ? '' : path.replace(/[^a-zA-Z0-9_./@:\-\u0080-\uffff]/g, '\\$&'));

/** 엑셀은 칸을 글과 그림으로 함께 준다. 진짜 파일이 아니면 글이 먼저다 */
export function filesIn(data: DataTransfer | null, hooks: FileHooks): File[] {
  const files = [...data?.files ?? []];
  return data?.getData('text/plain') && !files.some((f) => hooks.pathOf(f)) ? [] : files;
}
/** 붙일 수 없는 것은 까닭을 알리고 뺀다 */
export async function pathsOf(files: File[], hooks: FileHooks): Promise<string[]> {
  const paths = await Promise.all(files.map(async (f) => {
    const path = hooks.pathOf(f);
    if (path || !f.type.startsWith('image/')) return path;
    return hooks.savePicture(f).catch((e: Error) => { hooks.note(`그림을 저장하지 못해 붙이지 못했습니다(${e?.message || '까닭 모름'}).`); return null; });
  }));
  return paths.flatMap((path) => {
    if (path === null) return [];
    if (path && quote(path)) return [quote(path)];
    hooks.note(path ? '이름에 줄바꿈이 든 파일이라 붙일 수 없습니다. 이름을 바꿔 주세요.' : '파일의 자리를 알 수 없어 붙이지 못했습니다. Finder 에서 끌어다 놓아 주세요.');
    return [];
  });
}
