// GitHub#812: an item's "owner/repo #N" — the one way every place that names an item by it shows it.
// The number is its own piece, darker and bold (`.ref-num` in styles.css) and never cut short; only
// the repository gives way to the ellipsis when the room runs out. Sentences that merely mention an
// item (notices, dialog titles) are not this and keep their plain text.

import { repoColor, repoLetters } from '../shared/repoIcon';
import { Verbatim, verbatimParts } from './Verbatim';

/** GitHub#899: the repository as an icon — its letters on its colour; a screen reader reads the whole name. */
export function RepoIcon({ repo }: { repo: string }) {
  return (
    <span className="repo-icon" role="img" aria-label={repo} data-repo={repo} style={{ background: repoColor(repo) }} {...verbatimParts('github', [repo])}>
      {repoLetters(repo)}
    </span>
  );
}

/**
 * `repo` null: the repository is already said around it (a heading of its own), only "#N" shows.
 * `icon` (GitHub#899): the repository as its icon, the name in the hover text — the table's title column and the detail's head.
 * `hoverRepo`: a hover text with the full "owner/repo #N" (for a place that may show "#N" alone).
 */
export function ItemRef({ repo, number, className, testid, hoverRepo, icon = false }: { repo: string | null; number: number; className?: string; testid?: string; hoverRepo?: string; icon?: boolean }) {
  const full = hoverRepo ?? (icon ? (repo ?? undefined) : undefined);
  const hover = full === undefined ? {} : { title: `${full} #${number}`, ...verbatimParts('github', [full]) };
  return (
    <span className={`item-ref${className ? ` ${className}` : ''}`} data-testid={testid} {...hover}>
      {repo !== null && (
        <>
          {icon ? (
            <RepoIcon repo={repo} />
          ) : (
            <Verbatim from="github" className="ref-repo">
              {repo}
            </Verbatim>
          )}{' '}
        </>
      )}
      <span className="ref-num">#{number}</span>
    </span>
  );
}
