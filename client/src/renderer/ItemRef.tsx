// GitHub#812: an item's "owner/repo #N" — the one way every place that names an item by it shows it.
// The number is its own piece, darker and bold (`.ref-num` in styles.css) and never cut short; only
// the repository gives way to the ellipsis when the room runs out. Sentences that merely mention an
// item (notices, dialog titles) are not this and keep their plain text.

import { Verbatim, verbatimParts } from './Verbatim';

/**
 * `repo` null: the repository is already said around it (a heading of its own), only "#N" shows.
 * `hoverRepo`: a hover text with the full "owner/repo #N" (for a place that may show "#N" alone).
 */
export function ItemRef({ repo, number, className, testid, hoverRepo }: { repo: string | null; number: number; className?: string; testid?: string; hoverRepo?: string }) {
  const hover = hoverRepo === undefined ? {} : { title: `${hoverRepo} #${number}`, ...verbatimParts('github', [hoverRepo]) };
  return (
    <span className={`item-ref${className ? ` ${className}` : ''}`} data-testid={testid} {...hover}>
      {repo !== null && (
        <>
          <Verbatim from="github" className="ref-repo">
            {repo}
          </Verbatim>{' '}
        </>
      )}
      <span className="ref-num">#{number}</span>
    </span>
  );
}
