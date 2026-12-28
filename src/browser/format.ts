// 사람이 읽는 출력. 오르카 v1.4.320 src/cli/browser/browser-format.ts 에서 옮겼다.
type Tab = { browserPageId: string; index: number; title: string; url: string; active: boolean; worktreeId: string; profileId: string; profileLabel: string };

export function formatSnapshot(r: any): string {
  const location = [r.title, r.url].filter(Boolean).join(' — ');
  return `${[`page: ${r.browserPageId}`, ...location ? [location] : []].join('\n')}\n${snapshotBody(r.snapshot)}`;
}
function snapshotBody(s: any): string {
  if (typeof s === 'string') return s;
  if (s.kind === 'full') return `revision ${s.revision} (whole tree)\n${s.tree}`;
  if (s.kind === 'unchanged') return `revision ${s.revision}: no change since revision ${s.baseRevision}`;
  const change = s.treeChange, summary = `revision ${s.revision}: changes to revision ${s.baseRevision}`;
  if (!change) return `${summary}; the tree lines are the same`;
  const first = change.startLine + 1, range = change.deleteCount === 1 ? `line ${first}` : `lines ${first}-${first + change.deleteCount - 1}`;
  if (change.deleteCount === 0) return [`${summary}; insert before line ${first}:`, ...change.lines].join('\n');
  if (change.lines.length === 0) return `${summary}; delete ${range}`;
  return [`${summary}; replace ${range} with:`, ...change.lines].join('\n');
}
export const formatScreenshot = (r: any): string => r.changed === false
  ? 'Screenshot unchanged since the last --if-changed capture; nothing saved'
  : [`Screenshot saved to ${r.path} (${r.format})`, ...(r.annotations ?? []).map((a: any) => `[${a.number}] @${a.ref} ${a.role}${a.name?.trim() ? ` "${a.name.trim()}"` : ''}`)].join('\n');
export const formatTabList = ({ tabs }: { tabs: Tab[] }, showProfile: boolean): string => tabs.length === 0 ? 'No browser tabs open.'
  : tabs.map((t) => `${t.active ? '* ' : '  '}[${t.index}] ${t.browserPageId}  ${t.title} — ${t.url}${showProfile ? `  [${t.profileLabel}]` : ''}`).join('\n');
export const formatTabShow = ({ tab }: { tab: Tab }): string =>
  [`page: ${tab.browserPageId}`, `title: ${tab.title}`, `url: ${tab.url}`, `active: ${tab.active}`, `worktree: ${tab.worktreeId}`, `profile: ${tab.profileLabel}`].join('\n');
export const formatProfiles = (r: any): string => r.profiles.map((p: any) => `${p.id === (r.defaultProfileId ?? 'default') ? '* ' : '  '}${p.id}  ${p.label}  ${p.scope}  source:none`).join('\n');

export function formatEffects(result: any): string {
  const e = result?.effects;
  if (!e) return '';
  const lines: string[] = [];
  if (e.url !== undefined) lines.push(`Now at ${e.url} — ${e.title ?? ''}`);
  else if (e.title !== undefined) lines.push(`Title is now ${e.title}`);
  for (const t of e.newTabs ?? []) lines.push(`Opened tab ${t.browserPageId}: ${t.url}`);
  for (const error of e.consoleErrors ?? []) lines.push(`Console error: ${error}`);
  if (e.loading) lines.push('Still loading; run `wait --load load`, then `snapshot`.');
  else if (e.page === undefined) lines.push("Couldn't read the page; run `snapshot`.");
  else if (e.page === 'unchanged') lines.push('(no changes)');
  else {
    lines.push(e.page.full ? 'Page:' : 'Page changes:', ...e.page.lines.map((l: string) => `  ${l}`));
    if (!e.page.full && e.page.removedLines > 0) lines.push(`  (${e.page.removedLines} ${e.page.removedLines === 1 ? 'line' : 'lines'} removed)`);
    if (e.page.truncated) lines.push('  … run `snapshot` for the rest');
  }
  if (!e.settled && !e.loading) lines.push('The page was still changing when this was read.');
  return `\n${lines.join('\n')}`;
}
