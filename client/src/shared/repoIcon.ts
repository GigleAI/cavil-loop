// GitHub#899: a repository's icon where its name would only repeat itself down a list. GitHub has no icon
// for a repository (and one owner's repositories share the owner's avatar), so it is drawn from the name:
// two letters on a colour, the same on every machine. Pure.

/** Dark enough for white letters in both themes (at least 4.5:1, pinned by the unit test). */
export const REPO_ICON_COLORS = ['#0969da', '#1a7f37', '#1b7c83', '#bc4c00', '#bf3989', '#8250df', '#cf222e', '#7d4e00', '#57606a', '#4338ca'] as const;

/** The first letters of the name's first two words; of a one-word name, its first two characters. */
export function repoLetters(repo: string): string {
  const name = repo.slice(repo.indexOf('/') + 1);
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[-_.\s]+/).filter(Boolean);
  const two = words.length > 1 ? words.slice(0, 2).map((w) => [...w][0]) : [...(words[0] ?? '?')].slice(0, 2);
  return two.join('').toUpperCase();
}

/** Any case of the same `owner/name` has the same colour. */
export function repoColor(repo: string): string {
  let h = 0;
  for (const c of repo.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return REPO_ICON_COLORS[h % REPO_ICON_COLORS.length];
}
