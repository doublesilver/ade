// ADE 대체: 비슷한 이름 추천은 하지 않는다. 모양만 같다.
export const unknownCommandData = (_specs: unknown, _path: string[]) => ({ suggestions: [], nextSteps: [] });
export const unknownFlagData = (_flag: string, allowed: string[]) => {
  const validFlags = [...allowed].sort();
  return { validFlags, suggestions: [], nextSteps: [`Valid flags: ${validFlags.map((f) => `--${f}`).join(', ')}`] };
};
