// The label colors GigleAI/cavil-loop has now, for pictures made from the recordings: the user-guide
// screenshots (doc-screenshots.spec.ts) and the App Store screenshots (store-screenshots.spec.ts, GitHub#780).

// GigleAI/cavil-loop#609: the recordings carry the label colors of the day they were recorded (autopilot was
// still red); the pictures show the colors GigleAI/cavil-loop's labels have now. Read from
// https://github.com/GigleAI/cavil-loop/labels on 2026-11-21 — when a color changes there, change it here and
// re-run. Only these pictures are recolored: the recordings themselves stay as they are, every other test reads
// them unchanged. A label missing from this table keeps its recorded color.
const REPO_LABEL_COLORS: Record<string, string> = {
  autopilot: 'c5def5',
  'doing/agent': 'c2e0c6',
  Done: '586069',
  'pending/agent': 'd4c5f9',
  'pending/blocked': '2dcdd0',
  'pending/human': 'fbca04',
  'pending/later': '735b15',
  'pending/merge': 'c2e0c6',
  'pending/PR': 'EEEEEE',
  'pending/review': '1d76db',
  'priority/p0': 'b60205',
  'priority/p1': 'f9d0c4',
  'priority/p2': 'bfd4f2',
};

/** every label object anywhere in the recorded data ({ name, color, … }) gets the repository's current color */
export function withRepoLabelColors<T>(data: T): T {
  const walk = (v: any): any => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
      if (typeof out.name === 'string' && typeof out.color === 'string' && Object.hasOwn(REPO_LABEL_COLORS, out.name)) out.color = REPO_LABEL_COLORS[out.name];
      return out;
    }
    return v;
  };
  return walk(data);
}
