// ADE 대체: 맥의 셸만.
export function quoteCliCommandArgument(value: string): string {
  return /^[a-zA-Z0-9._:/-][a-zA-Z0-9._:/@+-]*$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}
