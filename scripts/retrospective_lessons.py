# ── Post-merge retrospective: rules moved from the root AGENTS.md (GitHub#658); read before changing ──
# Post-merge retrospective (`scripts/retrospective_lessons.py`, `scripts/post-merge-retrospective.py`,
# `prompts/retrospective.template.md`; the optional `## 目录经验` directory-lessons section and
# `POST_RETROSPECTIVE_PROJECT_CMD`, GitHub#152) → `tests/retrospective-lessons.test.sh` (~5 s) and
# `tests/retrospective-directory-lessons.test.sh` (~2 s; its group 4 composes the four real templates
# with this repo's real lessons file and checks every hard rule's fields against the parser); the
# machine-wide lock (`CAVIL_RETROSPECTIVE_LOCK` in `_names.sh`, never derived from the skill directory
# — a release directory is not a git checkout, GitHub#165) → `tests/retrospective-global-lock.test.sh`
# (~1 s, real shell entry on a non-git and a git copy). Prompt composition leaves the directory
# section out through one function, `lessons_for_prompt` in `_lib.sh`, used by both lessons entry
# points; for a counted-format file (it has a `next-id` line) the same function also drops the whole
# `观察中` section and every entry's `这样做是对的` / `Seen` lines, then appends one pointer line (GitHub#208)
# — the 24 000-character limit is still measured on the full file minus the directory section
# (`outside_directory_text`), never on that trimmed copy. Its Python twin (`prompt_text`) must stay
# byte-identical to it — the test diffs the two on one set of fixtures (LF, CRLF and lone-CR files:
# the shell side reads line breaks the way Python's text mode does, since that is how the
# retrospective decides the section exists), and with no heading the composed prompt must match the
# merge-base copy byte for byte. Any new check goes into `CHECKS` and gets its own case in
# `tests/retrospective_lessons_test.py`. The length limit on promotions (GitHub#600:
# `RETROSPECTIVE_RULE_MAX_CHARS`, the `<!-- held-over-limit: … -->` line under next-id) →
# `tests/retrospective-rule-limit.test.sh` (~10 s, real entry in the cutoff sandbox) plus the
# `RuleLimit*` cases there and the registered-default check in `tests/project_config_retro_test.py`.
# Who may promote is decided by one function, `promotion_plan`: `place` (run by the program before
# validation — promotions are no longer the model's job) and `validate` both use it, so never add a
# second eligibility rule next to it. Eligible = in 观察中 in the previous version, 3+ sightings now, and
# either just crossed 3 or on the previous held line — a human typing an id onto the line never
# promotes it. The line is the program's alone: stripped before the model sees it, a model output
# carrying it is rejected, a broken one makes the baseline `NotReady` (uncounted), and prompt
# composition drops it in both `lessons_for_prompt` and `prompt_text`. Every edit `place` makes
# (moving an entry, removing / inserting the line) uses the positions `parse` returned for that very
# text (`Entry.at` / `.end`, `sections_at`, `marker_at`, `held_at`) — never a search for a heading,
# which picked up a `### L1` quoted in the preamble (PR #601 review round 2). Which lines are the
# program's line is one rule, `HELD_TAG` (comment opening at the line start, optional blanks,
# `held-over-limit:`; mirrored byte for byte by the awk pattern in `lessons_for_prompt`) — a comment
# that merely mentions the name is ordinary text (PR #601 review round 3). `parse` raises only
# `LessonsError` (numbers over 9 digits included), so a broken baseline is always `NotReady` and never
# costs an attempt. The limit accepts exactly what the settings dialog saves (plain decimal, no
# leading zeros; `tests/project_config_retro_test.py` runs one batch through both). A mistyped limit
# stops `main()` before the queue is touched. With the limit at 0 and no held line a round is
# byte-identical to before (the cutoff test's comparison with `954a294` runs that way) Which PRs a run
# may touch (GitHub#168: `RETROSPECTIVE_DIRECTORY_LESSONS`, default true; the start-time file
# `retrospectives/directory-lessons.json`, never `cursor.json`; `sync_directory_state` / `classify` in
# the runner) → `tests/retrospective-directory-cutoff.test.sh` (~7 s; real shell entry in `env -i`,
# local bare origin, single-file faults injected from a `sitecustomize`, the switch-off case diffed
# against the fixed commit `954a294`). While on, every unfinished job merged before the start time is
# marked `skipped` *before* at most one is retrospected — never stop classifying at the first eligible
# job, never look at retry times while classifying; a start time that cannot be read or written pauses
# the whole queue (it cannot tell what to skip), and turning the switch off must leave evidence
# (marker says off, marker removed, or the `cursor.json` note) or a later "on" reuses the old start;
# an unreadable start-time file is never taken for "off", and the start recorded for a `cursor.json`
# note keeps it as `consumed` so a note that could not be cleared is not a new off; "is the report
# already on the base branch" is unknown, not "no", when the branch or tree cannot be read. When the
# run may not write directory lessons the section is cut out before the model sees it and put back
# byte for byte (`detach_directory_section`, checked by `dir_frozen`). The recovery steps in
# `docs/operations{,.zh}.md` (behind `<!-- retro-dir-recovery:begin -->`) are run verbatim by the
# test; keep the two copies identical. Directory lessons live one file per directory and the top
# few are shown in each directory's AGENTS.md (GitHub#927): text rules in the "Directory lessons"
# part below, git and files in `DirectoryBook` in the runner → `tests/retrospective-directory-history.test.sh`
# (~50 s; real entry in the cutoff sandbox plus unit cases)
#
"""Project lessons file: parse it, and judge a model's rewrite of it.

The retrospective model rewrites the whole lessons file after every merged PR,
and whatever lands in its "hard rules" section becomes something every later
self-review and cross review must check line by line. So the model is trusted
with prose only; identity, meaning, counts and evidence are checked here.

File shape (one file, the section an entry sits in *is* its state):

    <preamble — locked>
    <!-- next-id: 13 -->

    ## 硬规则
    ### L7
    - 规则：<one checkable sentence>          locked
    - 适用：<when it applies>                 locked (optional; presence locked too)
    - 为什么：<why>                           free
    - 这样做是对的：<a good example>           free
    - Seen 3×: #1054 · #1092 <url> · #1112 <url>

    ## 待确认
    ## 观察中

Rules, all relative to the previous version on the base branch (a human edit
is simply the next baseline):

* `L<n>` ids are permanent. They never disappear, never get reused, and new
  ones are allocated from `next-id` upwards, so "is this the same rule after a
  promotion?" is answered by the id alone.
* 规则 / 适用 never change, in any section. A new meaning is a new entry
  starting from one sighting, so it can never inherit someone else's evidence.
* Seen is a set of PR numbers, append-only. The only number a run may add is
  the PR being reviewed (once per rule, but to as many rules as it hit), and
  every added sighting must link to a comment/review collected for that PR.
* A new entry may not copy an existing one's 规则 + 适用 under a fresh id —
  that would restart the count at one and dodge the promotion the existing
  entry is owed. Only verbatim copies (any whitespace ignored) are caught; telling
  paraphrases apart is beyond a program and is left to review.
* Promotion is mechanical: crossing 3 sightings moves an entry out of 观察中 —
  into 硬规则 (`auto`) or 待确认 (`confirm`). Nothing else moves; in
  `confirm` mode only a human can put anything into 硬规则.
* A promotion has a length limit (GitHub#600, `RETROSPECTIVE_RULE_MAX_CHARS`,
  default 300, 0 = none): 规则 + 适用 + 为什么 together, in characters, without
  the `- 规则：` prefixes. An entry over it stays in 观察中 and its id goes into one
  line under next-id, `<!-- held-over-limit: L12 L34 -->`; once it fits (a human
  shortened it, or raised the limit) the next run promotes it. Who may promote is
  decided by `promotion_plan` alone — `place` puts the entries there and
  `validate` checks the result against the same plan. The line is the program's:
  the model never sees it, and a model output carrying it is rejected. Entries
  already in 硬规则 / 待确认 are never measured.
* Backslash spellings (GitHub#750): a model reading the file as a JSON string can copy
  `\\` as two real characters and double every backslash on each run. A *spelling* is a
  maximal run of visible ASCII but backtick (`SPELLING`) holding at least one backslash.
  `unfold` (run by the runner before `place`) puts back an entry line that equals a
  line of the same entry in the previous version once its even backslash runs are
  halved, repeatedly; then `validate` requires an existing entry's spellings, field by
  field in order, to be exactly the previous version's, and a new entry's spellings to
  occur no more often than in this run's evidence texts (`evidence_texts`, cut by the
  same `spellings`). The program cannot tell "dropped A, kept B" from "dropped B,
  doubled A", so any change to an existing entry's spellings is rejected; a human edits
  the file instead.

Directory lessons (GitHub#152, #927): pitfalls that only bite in one part of the code.
Whether a run may write them is decided outside this module
(`RETROSPECTIVE_DIRECTORY_LESSONS` plus the PR's merge time, GitHub#168). Entries look
the same and share next-id, but every sighting names the directories it happened in —
`#1471 <url> [server/credits/ · server/usage/]`.

* Stored in `lessons/<directory>/lessons.md` next to lessons.md, one entry in one file:
  the closest directory above every directory it was ever seen in (`home_of`).
* Checked as a fourth section `## 目录经验` of one text in memory (`read_directory_lessons`),
  so ids, counts, evidence, spellings and duplicates go through `validate` like the rest.
  Older projects have that section in lessons.md itself and in lessons-history.md: both
  are read too, and gone after the next run, which writes everything to its place.
* The model never writes entries: it gets the id / 规则 / 适用 of all of them and returns
  hits and new lessons; `add_directory_output` counts, allocates ids and words the entry.
* They never promote and never move in or out of the other three sections, new sightings
  name directories of the merged tree, old ones stay byte for byte. Prompt composition
  leaves them out.
* Shown (`top_entries`, `section_lines`): from the root down, each node takes its
  KEEP_PER_NODE highest counts (then the latest PR, then the lowest id) among the entries
  no node above it took. An entry's count at a node is the number of different PRs at or
  below it. Which directories are nodes: `DirectoryBook.nodes` in the runner.
"""
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

SECTIONS = ('硬规则', '待确认', '观察中')
WATCH = '观察中'
DIRS = '目录经验'
THRESHOLD = 3
MAX_CHARS = 24000       # the whole file but 目录经验 (prompts get a trimmed part of it)
KEEP_PER_NODE = 5       # directory lessons shown per directory
FIELDS = {'规则': 'rule', '适用': 'applies', '为什么': 'why', '这样做是对的': 'example'}

NEXT_ID = re.compile(r'^<!-- next-id: (\d+) -->$')
SECTION = re.compile(r'^## (\S+)$')
ENTRY = re.compile(r'^### L(\d+)$')
FIELD = re.compile(r'^- (规则|适用|为什么|这样做是对的)：(.+)$')
SEEN = re.compile(r'^- Seen (\d+)×:(.*)$')
SIGHTING = re.compile(r'^#(\d+)(?: (https://\S+))?(?: \[([^\[\]]*)\])?$')
HELD_PREFIX = '<!-- held-over-limit:'   # what the program writes
# Which lines are the program's line, well-formed or not: an HTML comment opening at the start
# of the line, optional blanks, then the tag and a colon. The one identity rule, used by the
# parser, the model-output check, the prompt trim here and `lessons_for_prompt` in _lib.sh
# (`/^<!--[[:blank:]]*held-over-limit:/`, same bytes in the C locale). A comment that merely
# mentions the name is ordinary text.
HELD_TAG = re.compile(r'^<!--[ \t]*held-over-limit:')
# Zero ids is allowed: a human deleting the last id from the line leaves `<!-- held-over-limit: -->`.
HELD = re.compile(r'^<!-- held-over-limit:((?: L\d+)*) -->$')
HELD_FIX = ('expected one line `<!-- held-over-limit: L12 L34 -->` right under next-id '
            '(ids may be deleted, down to none), or delete the whole line')
RULE_MAX_CHARS_DEFAULT = 300   # same default as RETROSPECTIVE_RULE_MAX_CHARS in the runner's shell entry
RULE_MAX_CHARS_LIMIT = 100000
DIR_HEADING = f'## {DIRS}'
HISTORY_NAME = 'lessons-history.md'   # where older versions kept part of the directory lessons
STORE = 'lessons'                     # folder next to lessons.md holding one file per directory

# Every check can be switched off by name (RETRO_LESSONS_DISABLE=a,b) so the
# test wrapper can prove each test case really depends on the check it names.
CHECKS = ('count', 'dup_pr', 'dup_id', 'preamble', 'next_id', 'keep_ids', 'locked',
          'seen_prefix', 'seen_pr', 'seen_url', 'new_entry', 'dup_rule', 'section', 'length',
          'dir_section', 'dir_required', 'dir_valid', 'dir_frozen', 'held', 'backslash',
          'hit_id', 'new_text',
          # Applied by the runner before `place` (not a rejection, a repair):
          'unfold',
          # Checked by post-merge-retrospective.py around the project command:
          'cmd_files', 'cmd_head')


def _on(name):
    return name not in os.environ.get('RETRO_LESSONS_DISABLE', '').split(',')


class LessonsError(ValueError):
    pass


@dataclass
class Entry:
    id: int
    section: str
    rule: str = None
    applies: str = None
    why: str = None
    example: str = None
    seen: list = field(default_factory=list)  # [(pr, url-or-None, dirs-tuple-or-None)]
    at: int = -1     # 0-based line of its `### L<n>` heading in the parsed text
    end: int = -1    # one past its last non-blank line

    @property
    def seen_prs(self):
        return [pr for pr, _, _ in self.seen]


@dataclass
class Lessons:
    preamble: str
    next_id: int
    entries: list
    has_dirs: bool = False   # the file carries the optional 目录经验 section
    held: tuple = ()         # ids on the held-over-limit line, in file order
    # Positions in the parsed text (0-based lines), so `place` edits exactly what was parsed:
    marker_at: int = -1      # the next-id line
    held_at: int = -1        # the held-over-limit line, -1 when there is none
    sections_at: dict = field(default_factory=dict)  # name -> (heading line, last non-blank line)

    def by_id(self):
        return {e.id: e for e in self.entries}


def empty_lessons(preamble):
    body = [preamble.rstrip('\n'), '', '<!-- next-id: 1 -->', '']
    for name in SECTIONS:
        body += [f'## {name}', '']
    return '\n'.join(body).rstrip('\n') + '\n'


MAX_DIGITS = 9   # ids, PR numbers, counts: anything longer is a broken file, never a Python error


def _int(digits, n, what):
    if len(digits) > MAX_DIGITS:
        raise LessonsError(f'line {n}: {what} has more than {MAX_DIGITS} digits')
    return int(digits)


def held_like(line):
    """A line meant as the held-over-limit line, well-formed or not (see HELD_TAG)."""
    return HELD_TAG.match(line) is not None


def parse(text):
    """Parse a lessons file; anything malformed is a LessonsError (never another exception),
    so the runner can tell a broken baseline from a failed run."""
    lines = text.split('\n')
    marker = next((i for i, line in enumerate(lines) if NEXT_ID.match(line)), None)
    if marker is None:
        raise LessonsError('missing <!-- next-id: N --> marker (old-format lessons file?)')
    for n, line in enumerate(lines[:marker], 1):
        if held_like(line):
            # Caught here, before the model call: strip_held would otherwise hide it and the
            # preamble check would reject the model's output instead (one attempt wasted).
            raise LessonsError(f'line {n}: held-over-limit line above next-id: {line[:80]!r}; {HELD_FIX}')
    preamble = '\n'.join(lines[:marker]).strip('\n')
    next_id = _int(NEXT_ID.match(lines[marker])[1], marker + 1, 'next-id')
    entries, section, current, seen_sections, held, held_line = [], None, None, [], (), None
    sections_at = {}
    for n, line in enumerate(lines[marker + 1:], marker + 2):
        if not line.strip():
            continue
        if held_like(line):
            m = HELD.match(line)
            if section is not None or held_line is not None or not m:
                where = ('given twice' if held_line is not None else
                         'inside a section' if section is not None else 'malformed')
                raise LessonsError(f'line {n}: held-over-limit line {where}: {line[:80]!r}; {HELD_FIX}')
            held_line = n
            held = tuple(_int(x[1:], n, 'held-over-limit line: an id') for x in m[1].split())
            if len(held) != len(set(held)):
                raise LessonsError(f'line {n}: held-over-limit line lists an id twice; {HELD_FIX}')
            continue
        if m := SECTION.match(line):
            if m[1] not in SECTIONS + (DIRS,):
                raise LessonsError(f'line {n}: unknown section {m[1]!r}')
            section, current = m[1], None
            seen_sections.append(section)
            sections_at[section] = n - 1
            continue
        if m := ENTRY.match(line):
            if section is None:
                raise LessonsError(f'line {n}: entry outside a section')
            current = Entry(_int(m[1], n, 'entry id'), section, at=n - 1)
            entries.append(current)
            continue
        if current is None:
            raise LessonsError(f'line {n}: unexpected text outside an entry: {line[:60]!r}')
        if m := FIELD.match(line):
            attr = FIELDS[m[1]]
            if getattr(current, attr) is not None:
                raise LessonsError(f'L{current.id}: field {m[1]} given twice')
            setattr(current, attr, m[2].strip())
            continue
        if m := SEEN.match(line):
            if current.seen:
                raise LessonsError(f'L{current.id}: Seen given twice')
            items = [s.strip() for s in _split_sightings(m[2]) if s.strip()]
            for item in items:
                s = SIGHTING.match(item)
                if not s:
                    raise LessonsError(f'L{current.id}: bad sighting {item!r}')
                dirs = None
                if s[3] is not None:
                    if current.section != DIRS:
                        raise LessonsError(f'L{current.id}: directories only belong in {DIRS}')
                    dirs = tuple(d.strip() for d in s[3].split(' · '))
                    if not all(dirs):
                        raise LessonsError(f'L{current.id}: empty directory in {item!r}')
                current.seen.append((_int(s[1], n, 'a sighting'), s[2], dirs))
            if _on('count') and _int(m[1], n, 'Seen count') != len(current.seen):
                raise LessonsError(f'[count] L{current.id}: says Seen {m[1]}× but lists {len(current.seen)}')
            continue
        raise LessonsError(f'line {n}: unexpected line in L{current.id}: {line[:60]!r}')
    for e in entries:
        e.end = _block_end(lines, e.at)
    sections_at = {name: (k, _block_end(lines, k) - 1) for name, k in sections_at.items()}
    if tuple(seen_sections) not in (SECTIONS, SECTIONS + (DIRS,)):
        raise LessonsError(f'sections must be exactly {" / ".join(SECTIONS)} in that order'
                           f' (optionally followed by {DIRS})')
    ids = [e.id for e in entries]
    if _on('dup_id') and len(ids) != len(set(ids)):
        raise LessonsError('[dup_id] duplicate entry id')
    for e in entries:
        if e.rule is None:
            raise LessonsError(f'L{e.id}: missing 规则')
        if _on('dup_pr') and len(e.seen_prs) != len(set(e.seen_prs)):
            raise LessonsError(f'[dup_pr] L{e.id}: the same PR is counted twice')
        if e.id >= next_id:
            raise LessonsError(f'L{e.id}: id not below next-id {next_id}')
    return Lessons(preamble, next_id, entries, seen_sections[-1:] == [DIRS], held,
                   marker_at=marker, held_at=-1 if held_line is None else held_line - 1,
                   sections_at=sections_at)


def _block_end(lines, at):
    """One past the last non-blank line from heading `at` up to the next heading of its level
    or above (an entry stops at `### ` or `## `, a section only at `## `). Only called on
    positions after next-id, where every non-blank line was parsed as heading or entry text."""
    stops = (lambda l: SECTION.match(l) or ENTRY.match(l)) if ENTRY.match(lines[at]) else SECTION.match
    end, k = at + 1, at + 1
    while k < len(lines) and not stops(lines[k]):
        if lines[k].strip():
            end = k + 1
        k += 1
    return end


def _split_sightings(text):
    """Split a Seen list on ` · `, but not inside the `[...]` directory list."""
    items, depth, start, i = [], 0, 0, 0
    while i < len(text):
        c = text[i]
        if c == '[':
            depth += 1
        elif c == ']':
            depth = max(depth - 1, 0)
        elif depth == 0 and text.startswith(' · ', i):
            items.append(text[start:i])
            i += 3
            start = i
            continue
        i += 1
    items.append(text[start:])
    return items


def split_directory_section(text):
    """(rest, section): the 目录经验 section cut out of the file, heading included.

    Same cut as `lessons_for_prompt` in scripts/_lib.sh: from the heading line to the
    next `## ` heading or the end of the file."""
    lines = text.split('\n')
    kept, cut, inside = [], [], False
    for line in lines:
        if line == DIR_HEADING:
            inside = True
        elif inside and line.startswith('## '):
            inside = False
        (cut if inside else kept).append(line)
    return '\n'.join(kept), '\n'.join(cut)


def detach_directory_section(text):
    """(rest, reattach): `rest` is what the model may see; `reattach(new_rest)` puts the
    original section back unchanged, so `reattach(rest) == text` byte for byte."""
    rest, cut = split_directory_section(text)
    if DIR_HEADING not in text.split('\n'):
        return text, lambda new: new
    gap = rest[len(rest.rstrip('\n')):] + '\n'
    return rest, lambda new: new.rstrip('\n') + gap + cut


def outside_directory_text(text):
    """The whole file except 目录经验 — what the MAX_CHARS limit is measured on.

    Deliberately the full text, not the trimmed `prompt_text`: the retrospective model
    reads and rewrites all of it, so trimming what prompts get must not loosen this."""
    if DIR_HEADING not in text.split('\n'):
        return text
    rest = split_directory_section(text)[0].rstrip('\n')
    return rest + '\n' if rest else ''


# Appended after a trimmed counted-format file; same text as LESSONS_PROMPT_NOTE in _lib.sh.
PROMPT_NOTE = ('> 派工说明里只带上面这些：硬规则和待确认经验的编号、规则、适用、为什么。'
               '「观察中」的经验，以及每条的「这样做是对的」举例和 Seen 出现记录，'
               '只在本项目仓库的经验文件 `lessons.md` 里（项目 prompts 目录下），需要时自己去读。')
PROMPT_ENTRY = re.compile(r'^### L[0-9]+$')
PROMPT_DROP = re.compile(r'^- (这样做是对的：|Seen [0-9]+×:)')


def prompt_text(text):
    """What prompt composition injects for this file (GitHub#152, #208).

    Always drops 目录经验. A counted-format file (it has a `next-id` line) is also
    trimmed to what an agent must act on: the 观察中 section goes, and inside entries
    the 这样做是对的 / Seen lines go, and so does the held-over-limit line (GitHub#600);
    then PROMPT_NOTE says where the rest lives.
    Must equal `lessons_for_prompt` in scripts/_lib.sh byte for byte (a file needing
    neither is passed through untouched; otherwise trailing blank lines go)."""
    lines = text.split('\n')
    counted = any(NEXT_ID.match(line) for line in lines)
    if not counted and DIR_HEADING not in lines:
        return text
    out, blank, skip, in_entry = [], 0, False, False
    for line in lines:
        if line.startswith('## '):
            section, in_entry = line[3:], False
            skip = section == DIRS or (counted and section == WATCH)
        if skip:
            continue
        if counted and held_like(line):
            continue
        if PROMPT_ENTRY.match(line):
            in_entry = True
        if counted and in_entry and PROMPT_DROP.match(line):
            continue
        if line == '':
            blank += 1
            continue
        out.extend([''] * blank)
        blank = 0
        out.append(line)
    if counted:
        out += ['', PROMPT_NOTE]
    return '\n'.join(out) + '\n' if out else ''


def directory_problem(directory, root):
    """None when `directory` is a well-formed directory inside the checkout at `root`."""
    if not directory.endswith('/') or directory == '/':
        return 'must be a relative directory ending in /'
    if directory.startswith(('/', '~')) or '\\' in directory:
        return 'must be relative to the repository root'
    parts = directory[:-1].split('/')
    if any(p in ('', '.', '..') for p in parts):
        return 'may not contain empty, . or .. segments'
    if '.git' in parts:
        return 'may not point into .git'
    if root is None:
        return 'cannot be checked without the merged checkout'
    base = Path(root).resolve()
    target = (base / directory).resolve()
    if base not in target.parents or not target.is_dir():
        return 'is not a directory in the merged tree'
    return None


def is_ready(text):
    try:
        parse(text)
        return True
    except LessonsError:
        return False


def evidence_urls(evidence):
    """Every URL a sighting may cite: the PR, linked issues, and all their discussion."""
    urls = {evidence['pr']['html_url']}
    for issue in evidence.get('issues', []):
        urls.add(issue['html_url'])
        urls.update(c['html_url'] for c in issue.get('conversation', []))
    for key in ('conversation', 'reviews', 'inline_comments'):
        urls.update(c['html_url'] for c in evidence.get(key, []) if c.get('html_url'))
    return urls


# ── Backslash spellings (GitHub#750) ─────────────────────────────────────────

# Visible ASCII but backtick: Chinese text, blanks and backticks all cut a spelling.
SPELLING = re.compile(r'[\x21-\x5f\x61-\x7e]+')
BACKSLASHES = re.compile(r'\\+')


def spellings(text):
    """Every spelling (see SPELLING) in `text` that holds a backslash, in order. The one cut
    used for both the lessons and the evidence, so the two sides always count alike."""
    return [m.group() for m in SPELLING.finditer(text or '') if '\\' in m.group()]


def entry_spellings(entry):
    """An entry's spellings, field by field in file order (规则, 适用, 为什么, 这样做是对的)."""
    return [s for attr in FIELDS.values() for s in spellings(getattr(entry, attr))]


def evidence_texts(evidence):
    """Every text this run collected: the bodies behind exactly the items `evidence_urls` lists."""
    texts = [evidence['pr'].get('body')]
    for issue in evidence.get('issues', []):
        texts.append(issue.get('body'))
        texts += [c.get('body') for c in issue.get('conversation', [])]
    for key in ('conversation', 'reviews', 'inline_comments'):
        texts += [c.get('body') for c in evidence.get(key, [])]
    return [t for t in texts if t]


def _folds(line):
    """`line` with every even backslash run halved, again and again until no run is even."""
    while True:
        folded = BACKSLASHES.sub(lambda m: m.group()[:len(m.group()) // 2]
                                 if len(m.group()) % 2 == 0 else m.group(), line)
        if folded == line:
            return
        yield folded
        line = folded


def unfold(old_text, new_text):
    """(text, restored): `new_text` with every entry line that is not in the previous
    version's same entry, but folds (see `_folds`) into one of its lines, put back as that
    line. restored = [(id, lines put back)]. Entries are paired by id and positions come
    from `parse` (never a search), so a line elsewhere in the file is never borrowed. A
    text that does not parse comes back unchanged for `validate` to reject."""
    try:
        old, new = parse(old_text), parse(new_text)
    except LessonsError:
        return new_text, []
    old_lines, lines = old_text.split('\n'), new_text.split('\n')
    old_ids, restored = old.by_id(), []
    for e in new.entries:
        before = old_ids.get(e.id)
        if before is None:
            continue
        known = set(old_lines[before.at:before.end])
        count = 0
        for k in range(e.at, e.end):
            if lines[k] in known:
                continue
            match = next((f for f in _folds(lines[k]) if f in known), None)
            if match is not None:
                lines[k], count = match, count + 1
        if count:
            restored.append((e.id, count))
    return ('\n'.join(lines) if restored else new_text), restored


def _check_spellings(old, new, added, evidence):
    """[backslash] errors: existing entries keep their spellings exactly; a new entry uses
    each spelling no more often than the evidence texts carry it."""
    errors, old_ids, new_ids = [], old.by_id(), new.by_id()
    for i, before in old_ids.items():
        after = new_ids.get(i)
        if after is None:
            continue
        was, now = entry_spellings(before), entry_spellings(after)
        if was != now:
            errors.append(f'[backslash] L{i}: 已有经验里的反斜杠写法必须原样保留'
                          f'（上一版 {was}，这一版 {now}）')
    if not added:
        return errors
    budget = {}
    for text in evidence:
        for s in spellings(text):
            budget[s] = budget.get(s, 0) + 1
    for i in added:
        used = {}
        for s in entry_spellings(new_ids[i]):
            used[s] = used.get(s, 0) + 1
        over = sorted(s for s, n in used.items() if n > budget.get(s, 0))
        if over:
            errors.append(f'[backslash] L{i}: 新经验里的反斜杠写法 {over} 比本次讨论原文里出现得多'
                          '（照抄讨论里的写法，不要自己加反斜杠）')
    return errors


def validate(old_text, new_text, *, pr, evidence_urls, mode, repo_root=None, directories=None,
             max_chars=RULE_MAX_CHARS_DEFAULT, evidence_texts=()):
    """Return a list of human-readable violations; empty means the rewrite is acceptable.

    `new_text` is what will be written — after `place` — so entries a promotion
    concerns must already sit where `promotion_plan` says, and the held-over-limit
    line must list exactly the ids it holds back.

    `repo_root` is the merged checkout new 目录经验 directories must exist in.
    `directories=False`: this run may not write 目录经验 — the section (heading
    included) must be byte-identical to the baseline's. Every other check applies
    either way; True / None add nothing.

    `evidence_texts`: this run's discussion texts (`evidence_texts(evidence)`), the only
    allowance for backslash spellings in a new entry."""
    if mode not in ('auto', 'confirm'):
        raise ValueError(f'unknown promotion mode {mode!r}')
    target = '硬规则' if mode == 'auto' else '待确认'
    old = parse(old_text)  # the baseline must already be valid; callers pre-check
    try:
        new = parse(new_text)
    except LessonsError as error:
        return [str(error) if str(error).startswith('[') else f'[parse] {error}']
    errors = []
    prompt_part = outside_directory_text(new_text)
    if _on('length') and len(prompt_part) > MAX_CHARS:
        errors.append(f'[length] file has {len(prompt_part)} chars outside {DIRS}, limit {MAX_CHARS}')
    if _on('dir_section') and new.has_dirs and not old.has_dirs:
        errors.append(f'[dir_section] {DIRS} may only be started by a human edit')
    if (_on('dir_frozen') and directories is False
            and split_directory_section(new_text)[1] != split_directory_section(old_text)[1]):
        errors.append(f'[dir_frozen] {DIRS} must stay unchanged in this run')
    if _on('preamble') and new.preamble != old.preamble:
        errors.append('[preamble] preamble changed')
    old_ids, new_ids = old.by_id(), new.by_id()
    plan, _ = promotion_plan(old, new, max_chars)
    want_held = sorted(i for i, d in plan.items() if d == 'hold')
    if _on('held') and sorted(new.held) != want_held:
        errors.append(f'[held] held-over-limit line lists {sorted(new.held)}, must list {want_held}')
    added = sorted(set(new_ids) - set(old_ids))
    if _on('next_id') and (new.next_id != old.next_id + len(added)
                           or added != list(range(old.next_id, new.next_id))):
        errors.append(f'[next_id] new ids {added} must be allocated from next-id {old.next_id} upwards')
    if _on('keep_ids'):
        errors += [f'[keep_ids] L{i} disappeared' for i in sorted(set(old_ids) - set(new_ids))]
    for i, before in old_ids.items():
        after = new_ids.get(i)
        if after is None:
            continue
        if _on('locked') and (after.rule, after.applies) != (before.rule, before.applies):
            errors.append(f'[locked] L{i}: 规则/适用 are locked; write a new entry for a new meaning')
        if _on('seen_prefix') and after.seen[:len(before.seen)] != before.seen:
            errors.append(f'[seen_prefix] L{i}: existing Seen entries must be kept unchanged')
        appended = after.seen[len(before.seen):]
        errors += _check_sightings(f'L{i}', appended, pr, evidence_urls)
        errors += _check_directories(f'L{i}', after.section, appended, repo_root)
        if DIRS in (before.section, after.section):
            # Never promoted, never moved in or out: a hard rule must not leave the
            # prompt by being re-filed as a directory lesson.
            if _on('dir_section') and before.section != after.section:
                errors.append(f'[dir_section] L{i}: may not move {before.section} → {after.section}')
        elif _on('section'):
            decision = plan.get(i)
            if decision == 'promote' and after.section != target:
                errors.append(f'[section] L{i}: reached {THRESHOLD} sightings, must move to {target}')
            elif decision == 'hold' and after.section != WATCH:
                errors.append(f'[section] L{i}: {rule_chars(after)} chars over the limit {max_chars},'
                              f' must stay in {WATCH}')
            elif decision is None and before.section != after.section:
                errors.append(f'[section] L{i}: may not move {before.section} → {after.section}')
    claimed = {_meaning(e): e.id for e in old.entries}
    for i in added:
        entry = new_ids[i]
        if _on('dup_rule'):
            twin = claimed.get(_meaning(entry))
            if twin is not None:
                errors.append(f'[dup_rule] L{i}: same 规则/适用 as L{twin}; add this PR to L{twin} instead')
        claimed.setdefault(_meaning(entry), i)
        if _on('new_entry') and entry.seen_prs != [pr]:
            errors.append(f'[new_entry] L{i}: a new entry starts with exactly one sighting, this PR #{pr}')
        errors += _check_sightings(f'L{i}', entry.seen, pr, evidence_urls)
        errors += _check_directories(f'L{i}', entry.section, entry.seen, repo_root)
        if _on('section') and entry.section not in (WATCH, DIRS):
            errors.append(f'[section] L{i}: a new entry starts in {WATCH} (or {DIRS})')
    if _on('backslash'):
        errors += _check_spellings(old, new, added, evidence_texts)
    return errors


def _meaning(entry):
    return tuple(''.join(v.split()) if v else None for v in (entry.rule, entry.applies))


def _check_sightings(label, items, pr, urls):
    errors = []
    for number, url, _ in items:
        if _on('seen_pr') and number != pr:
            errors.append(f'[seen_pr] {label}: may only add this PR #{pr}, not #{number}')
        if _on('seen_url') and url not in urls:
            errors.append(f'[seen_url] {label}: sighting #{number} must link to a comment collected for this PR')
    return errors


def _check_directories(label, section, items, root):
    """New sightings in 目录经验 must name directories that exist in the merged tree."""
    if section != DIRS:
        return []
    errors = []
    for number, _, dirs in items:
        if not dirs:
            if _on('dir_required'):
                errors.append(f'[dir_required] {label}: sighting #{number} must name its directories [a/ · b/]')
            continue
        if _on('dir_valid'):
            for directory in dirs:
                problem = directory_problem(directory, root)
                if problem:
                    errors.append(f'[dir_valid] {label}: #{number} directory {directory!r} {problem}')
    return errors


# ── Directory lessons: one file per directory, the top few shown in its AGENTS.md (GitHub#927) ─

def _parts(directory):
    """The path parts of a recorded directory; () = the root, also for a hand-written one
    that is no path inside the repository (it must never lead a file name outside)."""
    parts = tuple(directory.strip('/').split('/'))
    return () if '\\' in directory or any(p in ('', '.', '..', '.git') for p in parts) else parts


def recorded_directories(entries):
    return {_parts(d) for e in entries for _, _, dirs in e.seen for d in dirs or ('',)}


def home_of(entry):
    """The directory whose file holds the entry: the closest one above all it was seen in."""
    return '/'.join(os.path.commonprefix(sorted(recorded_directories([entry]))))


def store_file(directory):
    return '/'.join(p for p in (STORE, directory, 'lessons.md') if p)


def store_head(directory):
    where = f'`{directory}/`' if directory else '跨目录或没写目录的'
    return f"""# 目录经验：{where}

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

{DIR_HEADING}
"""


def _with_blocks(rest, blocks):
    return rest.rstrip('\n') + f'\n\n{DIR_HEADING}\n' + ''.join(f'\n{blocks[i]}\n' for i in sorted(blocks))


def cut_directory_lessons(text):
    """(text without the 目录经验 section, {id: its block}). Positions come from `parse`."""
    parsed, lines = parse(text), text.split('\n')
    if not parsed.has_dirs:
        return text, {}
    return ('\n'.join(lines[:parsed.sections_at[DIRS][0]]).rstrip('\n') + '\n',
            {e.id: '\n'.join(lines[e.at:e.end]) for e in parsed.entries if e.section == DIRS})


def read_directory_lessons(lessons_text, files):
    """(rest, full): lessons.md without a 目录经验 section, and the same text with every
    directory lesson of lessons.md and `files` ({name: text}) in that section. An id in two
    places, an id not below next-id or anything malformed is a LessonsError."""
    rest, _ = cut_directory_lessons(lessons_text)
    own = lessons_text.split('\n')[parse(lessons_text).sections_at[DIRS][0] + 1:] if rest != lessons_text else []
    empty, bodies = _with_blocks(rest, {}), ['\n'.join(own)]
    for name, text in files.items():
        lines = text.split('\n')
        if DIR_HEADING not in lines:
            raise LessonsError(f'{name}: missing the line {DIR_HEADING!r}')
        body = lines[lines.index(DIR_HEADING) + 1:]
        first = next((line for line in body if line.strip()), None)
        if first is not None and not ENTRY.match(first):   # would be read as part of the entry before it
            raise LessonsError(f'{name}: unexpected text before the first entry: {first[:60]!r}')
        bodies.append('\n'.join(body))
        try:
            parse(empty + '\n' + bodies[-1])
        except LessonsError as error:
            raise LessonsError(f'{name} (read together with lessons.md): {error}')
    full = empty + ''.join('\n' + b.strip('\n') + '\n' for b in bodies if b.strip())
    try:
        parse(full)
    except LessonsError as error:
        raise LessonsError(f'directory lessons of {", ".join(files) or "lessons.md"} read together: {error}')
    return rest, full


def store_texts(full):
    """(lessons.md, {store file: text}) for a full text; read back and compared before returning."""
    rest, blocks = cut_directory_lessons(full)
    homes = {}
    for e in parse(full).entries:
        if e.section == DIRS:
            homes.setdefault(home_of(e), {})[e.id] = blocks[e.id]
    files = {store_file(d): store_head(d) + ''.join(f'\n{held[i]}\n' for i in sorted(held))
             for d, held in homes.items()}
    if cut_directory_lessons(read_directory_lessons(rest, files)[1])[1] != blocks:
        raise LessonsError('the directory lessons files would not hold exactly the entries they must')
    return rest, files


# One line per field, and nothing that could open or close a comment in the file it is shown in.
UNSAFE = re.compile(r'[\x00-\x1f\x7f\x85\u2028\u2029]|<!--|-->')


def add_directory_output(full_old, lessons, hits, new, *, pr, evidence_urls, repo_root):
    """(full, counted): the model's `lessons` (three sections) plus every directory lesson of
    `full_old`, with its `hits` [{'id', 'url', 'directories'}] counted and its `new` lessons
    [{'rule', 'applies', 'why', 'example', 'url', 'directories'}] added under the next free ids.
    A new one saying exactly (blanks ignored) what an existing one says is a hit on that one.
    This PR counts once per entry. counted: [(id, count, url, dirs, is new)].
    Raises LessonsError when any of it does not hold up."""
    parsed = parse(lessons)
    if parsed.has_dirs:
        raise LessonsError(f'[dir_section] lessons_markdown must not carry {DIR_HEADING!r}')
    known = {e.id: e for e in parse(full_old).entries if e.section == DIRS}
    blocks = cut_directory_lessons(full_old)[1]
    same = {_meaning(e): i for i, e in reversed(known.items())}
    errors, found, added, next_id = [], {}, set(), parsed.next_id

    def sighting(label, item):
        value = (pr, item['url'], tuple(item['directories']))
        errors.extend(_check_sightings(label, [value], pr, evidence_urls)
                      + _check_directories(label, DIRS, [value], repo_root))
        return value

    for hit in hits:
        if hit['id'] in known:
            found.setdefault(hit['id'], []).append(sighting(f'L{hit["id"]}', hit))
        elif _on('hit_id'):
            errors.append(f'[hit_id] L{hit["id"]}: not a directory lesson')
    for k, item in enumerate(new, 1):
        texts = {attr: (item.get(attr) or '').strip() for attr in FIELDS.values()}
        if not texts['rule']:
            errors.append(f'[new_text] new directory lesson {k}: 规则 is empty')
            continue
        if _on('new_text') and any(UNSAFE.search(v) for v in texts.values()):
            errors.append(f'[new_text] new directory lesson {k}: every field is one line without <!-- or -->')
            continue
        value = sighting(f'new directory lesson {k}', item)
        entry = Entry(next_id, DIRS, **{attr: v or None for attr, v in texts.items()})
        i = same.setdefault(_meaning(entry), next_id)
        if i == next_id:
            known[i], next_id = entry, next_id + 1
            added.add(i)
            blocks[i] = '\n'.join([f'### L{i}'] + [f'- {name}：{texts[attr]}'
                                                   for name, attr in FIELDS.items() if texts[attr]])
        found.setdefault(i, []).append(value)
    if errors:
        raise LessonsError('; '.join(errors[:12]))
    counted = []
    for i, sightings in sorted(found.items()):
        if pr in known[i].seen_prs:
            continue
        url, dirs = sightings[0][1], list(dict.fromkeys(d for _, _, ds in sightings for d in ds))
        blocks[i] = _add_sighting(blocks[i], f'#{pr} {url} [{" · ".join(dirs)}]')
        counted.append((i, len(known[i].seen) + 1, url, dirs, i in added))
    lines = lessons.split('\n')
    lines[parsed.marker_at] = f'<!-- next-id: {next_id} -->'
    return _with_blocks('\n'.join(lines), blocks), counted


def _add_sighting(block, item):
    """`block` with one more sighting on its Seen line; every other byte stays."""
    lines = block.split('\n')
    for k, line in enumerate(lines):
        if m := SEEN.match(line):
            lines[k] = f'- Seen {int(m[1]) + 1}×:{m[2].rstrip()}{" ·" if m[2].strip() else ""} {item}'
            return '\n'.join(lines)
    return '\n'.join(lines + [f'- Seen 1×: {item}'])


def counted_markdown(counted):
    """The paragraph the runner appends to the report; '' when nothing was counted. The model
    cannot write it: it does not know the ids its new lessons get."""
    if not counted:
        return ''
    out = ['## 程序附注：目录经验计次', '', '本段由复盘程序追加，不是模型写的。', '']
    out += [f'- L{i}：{"新开" if new else f"现在共 {count} 次"}，证据 {url}，目录 '
            + ' · '.join(f'`{d}`' for d in dirs) for i, count, url, dirs, new in counted]
    return '\n'.join(out) + '\n'


# ── What a directory's instructions file shows ──

BEGIN = '<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->'
END = '<!-- cavil-loop:pitfalls:end -->'
MARK = re.compile(r'^<!--[ \t]*cavil-loop:pitfalls:(begin|end)\b')
FOREIGN_MARK = re.compile(r'^<!--[ \t]*pitfalls:begin\b')   # written by a project's own script
FENCE = re.compile(r'^\s*(`{3,}|~{3,})(.*)$')


def _nodes_above(directory, nodes):
    """Every node at or above `directory`, the root ('') included."""
    parts = _parts(directory)
    return {''} | {n for n in ('/'.join(parts[:k]) for k in range(1, len(parts) + 1)) if n in nodes}


def top_entries(entries, nodes):
    """{node: [(id, count there, latest PR there)]}, best first; a node that shows nothing is
    left out. `nodes`: directories without a trailing slash, '' = the root (always one)."""
    nodes = {''} | set(nodes)
    seen_at = {n: {} for n in nodes}
    for e in entries:
        seen_at[''][e.id] = set()   # an entry nobody counted yet still competes at the root
        for pr, _, dirs in e.seen:
            for n in set().union(*(_nodes_above(d, nodes) for d in dirs or ('',))):
                seen_at[n].setdefault(e.id, set()).add(pr)
    shown = {}
    for n in sorted(nodes, key=lambda n: (len(n.split('/')) if n else 0, n)):
        above = {i for up in _nodes_above(n, nodes) - {n} for i, _, _ in shown[up]}
        ranked = sorted((-len(prs), -max(prs, default=0), i) for i, prs in seen_at[n].items() if i not in above)
        shown[n] = [(i, -count, -latest) for count, latest, i in ranked[:KEEP_PER_NODE]]
    return {n: rows for n, rows in shown.items() if rows}


def section_lines(rows, rules, store, below=()):
    """The lines between the marks. `below`: the other directories showing their own (root only)."""
    out = [f'## 踩坑 Top {KEEP_PER_NODE}', '',
           '> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。'
           f'全文按目录存放在 `{store}/`。', '']
    out += [f'- **L{i}**（踩过 {count} 次' + (f'，最近 PR {latest}' if latest else '') + f'）{rules[i]}'
            for i, count, latest in rows]
    if below:
        out += ['', '改下面这些目录前，先看它们自己的说明文件：' + '、'.join(f'`{d}/`' for d in below)]
    return out


def _outside_fences(lines):
    """(index, line) of every line outside a closed code fence. A fence nobody closes is
    ordinary text: a section appended after it must still be found next time."""
    k = 0
    while k < len(lines):
        if m := FENCE.match(lines[k]):
            close = next((j for j in range(k + 1, len(lines)) if (c := FENCE.match(lines[j]))
                          and c[1][0] == m[1][0] and len(c[1]) >= len(m[1]) and not c[2].strip()), None)
            if close is not None:
                k = close + 1
                continue
        yield k, lines[k]
        k += 1


def find_section(text):
    """(begin line, end line) of the program's section, None when there is none. Marks that do
    not form one pair, and the marks of a project's own script, are a LessonsError."""
    marks = []
    for k, line in _outside_fences(text.split('\n')):
        if FOREIGN_MARK.match(line):
            raise LessonsError(f'line {k + 1}: a section written by the project\'s own script '
                               f'({line.strip()[:60]!r}); remove that script and its section first')
        if m := MARK.match(line):
            if not line.rstrip().endswith('-->') or line.count('-->') > 1:
                raise LessonsError(f'line {k + 1}: a pitfalls mark must be alone on its line')
            marks.append((m[1], k))
    if not marks:
        return None
    if [kind for kind, _ in marks] != ['begin', 'end']:
        raise LessonsError('pitfalls marks must be one begin followed by one end, found '
                           + ', '.join(f'{kind} on line {k + 1}' for kind, k in marks))
    return marks[0][1], marks[1][1]


def with_section(text, inside):
    """`text` with `inside` (lines) between the program's marks, every byte outside them kept.
    No marks: the section goes to the end, or — nothing to show — nothing changes."""
    at, eol = find_section(text), '\r' if '\r\n' in text else ''
    section = [line + eol for line in (BEGIN, *inside, END)]
    if at is None:
        if not inside:
            return text
        gap = '' if not text or text.endswith('\n\n') else '\n' if text.endswith('\n') else '\n\n'
        return text + gap.replace('\n', eol + '\n') + '\n'.join(section) + '\n'
    lines = text.split('\n')
    if at[1] == len(lines) - 1:
        section[-1] = END   # the file ends right after the mark
    return '\n'.join(lines[:at[0]] + section + lines[at[1] + 1:])


def new_instructions(directory):
    """What the program puts above its section in a file it creates."""
    return f'# {f"`{directory}/`" if directory else "仓库根目录"}\n\n'


def program_made(text, directory):
    """Whether the program created this file and nobody added anything to it."""
    try:
        return with_section(text, []) == f'{new_instructions(directory)}{BEGIN}\n{END}\n'
    except LessonsError:
        return False


# ── Promotion and its length limit (GitHub#600) ──────────────────────────────

def rule_chars(entry):
    """规则 + 适用 + 为什么, in characters (a CJK character is one), prefixes excluded."""
    return sum(len(v or '') for v in (entry.rule, entry.applies, entry.why))


def fits(entry, max_chars):
    return max_chars == 0 or rule_chars(entry) <= max_chars


def promotion_plan(old, new, max_chars):
    """({id: 'promote' | 'hold'}, {id: why dropped}) — the one place deciding promotions.

    An entry is up for promotion when it sat in 观察中 in the previous version, has at
    least THRESHOLD sightings now, and either just crossed THRESHOLD or is on the previous
    version's held-over-limit line. Up for promotion and within the limit → 'promote';
    over it → 'hold'. Held ids that do not qualify (gone, not in 观察中, fewer than
    THRESHOLD sightings — a human typing an id there cannot promote it) are dropped
    from the line, with the reason. An entry a human left in 观察中 with 3+ sightings
    and no held mark is not touched."""
    old_ids, new_ids = old.by_id(), new.by_id()
    plan, dropped = {}, {}
    for i, before in old_ids.items():
        after = new_ids.get(i)
        if after is None or before.section != WATCH:
            continue
        crossed = len(before.seen) < THRESHOLD <= len(after.seen)
        waiting = i in old.held and len(after.seen) >= THRESHOLD
        if crossed or waiting:
            plan[i] = 'promote' if fits(after, max_chars) else 'hold'
    for i in old.held:
        if i in plan:
            continue
        before, after = old_ids.get(i), new_ids.get(i)
        dropped[i] = ('no such entry' if before is None or after is None else
                      f'not in {WATCH}' if before.section != WATCH else
                      f'fewer than {THRESHOLD} sightings')
    return plan, dropped


def _move(text, entry_id, section):
    """`text` with entry `entry_id` moved to the end of `section`. Positions come from `parse`
    of this very text — never from searching for a heading (a `### L1` or `## 硬规则` quoted in
    the preamble is not the entry or the section)."""
    lines = text.split('\n')
    e = parse(text).by_id()[entry_id]
    block = lines[e.at:e.end]
    del lines[e.at:e.end]
    if 0 < e.at < len(lines) and not lines[e.at - 1].strip() and not lines[e.at].strip():
        del lines[e.at - 1]
    elif e.at == len(lines) and e.at > 0 and not lines[e.at - 1].strip():
        del lines[e.at - 1]
    text = '\n'.join(lines)
    last = parse(text).sections_at[section][1]
    lines[last + 1:last + 1] = [''] + block
    return '\n'.join(lines)


def place(old_text, new_text, *, mode, max_chars):
    """(text, summary): `new_text` with every entry up for promotion put where
    `promotion_plan` says and the held-over-limit line rewritten to the ids held back.

    Nothing else is touched, so a rewrite that already has everything in place (and
    holds nothing back) comes back byte for byte. A text that does not parse comes back
    unchanged for `validate` to reject. summary: {'held': [(id, chars)], 'still': [...],
    'late': [(id, chars)], 'dropped': [(id, reason)], 'target': section, 'max': max_chars}."""
    target = '硬规则' if mode == 'auto' else '待确认'
    summary = {'held': [], 'still': [], 'late': [], 'dropped': [], 'target': target, 'max': max_chars}
    try:
        old, new = parse(old_text), parse(new_text)
    except LessonsError:
        return new_text, summary
    plan, dropped = promotion_plan(old, new, max_chars)
    new_ids = new.by_id()
    text = new_text
    for i, decision in sorted(plan.items()):
        want = target if decision == 'promote' else WATCH
        if new_ids[i].section != want:
            text = _move(text, i, want)
        chars = (i, rule_chars(new_ids[i]))
        if decision == 'hold':
            summary['still' if i in old.held else 'held'].append(chars)
        elif i in old.held:
            summary['late'].append(chars)
    summary['dropped'] = sorted(dropped.items())
    held = sorted(i for i, d in plan.items() if d == 'hold')
    text = strip_held(text)
    if held:
        lines = text.split('\n')
        lines.insert(parse(text).marker_at + 1, HELD_PREFIX + ''.join(f' L{i}' for i in held) + ' -->')
        text = '\n'.join(lines)
    return (new_text if text == new_text else text), summary


def strip_held(text):
    """The lessons without the held-over-limit line — what the model is shown. Removes the
    one line `parse` found there (callers pass a text that parses); a text that does not
    parse is returned as it is."""
    try:
        at = parse(text).held_at
    except LessonsError:
        return text
    if at < 0:
        return text
    lines = text.split('\n')
    del lines[at]
    return '\n'.join(lines)


def has_held_line(text):
    """Whether a model output carries anything meant as the held-over-limit line."""
    return any(held_like(line) for line in text.split('\n'))


def summary_markdown(summary):
    """The fixed paragraphs the runner appends to the report; '' when nothing concerns the
    limit and no line was put back (`summary['unfolded']`, from `unfold`)."""
    limit_part = _limit_markdown(summary) if any(summary.get(k) for k in ('held', 'still', 'late', 'dropped')) else ''
    restored = summary.get('unfolded') or []
    if not restored:
        return limit_part
    out = ['## 程序附注：换回被重复转义的行', '',
           '本段由复盘程序追加，不是模型写的。模型交回的经验里，下面这些行只是比上一版多了成倍的反斜杠'
           '（每段连续反斜杠多次对半折叠后与上一版同一条的某一行完全相同），程序已换回上一版的原文：', '']
    out += [f'- L{i}：{n} 行' for i, n in restored]
    out += ['', f'共换回 {sum(n for _, n in restored)} 行。']
    unfold_part = '\n'.join(out) + '\n'
    return limit_part + '\n' + unfold_part if limit_part else unfold_part


def _limit_markdown(summary):
    target, limit = summary['target'], summary['max']
    limit_text = f'{limit} 字' if limit else '不限'
    out = ['## 程序附注：升档字数上限', '',
           f'本段由复盘程序追加，不是模型写的。经验升进「{target}」时，「规则」「适用」「为什么」三栏'
           f'合计不得超过上限（项目配置 `RETROSPECTIVE_RULE_MAX_CHARS`，当前 {limit_text}，按字符数，'
           '一个汉字算 1）；以本节为准，报告正文里关于这几条是否转正的说法若与本节不同，按本节。', '']
    for key, title in (('held', '本次挡下'), ('still', '继续等待')):
        for i, chars in summary[key]:
            out.append(f'- {title}：L{i}，{chars} 字，上限 {limit}，留在「观察中」')
    for i, chars in summary['late']:
        out.append(f'- 本次补升：L{i}，{chars} 字，已进「{target}」')
    reasons = {'no such entry': '找不到这一条', f'not in {WATCH}': '不在「观察中」',
               f'fewer than {THRESHOLD} sightings': f'出现不足 {THRESHOLD} 次'}
    for i, why in summary['dropped']:
        out.append(f'- 已从等待名单去掉的无效编号：L{i}（{reasons.get(why, why)}）')
    if summary['held'] or summary['still']:
        out += ['', '处理办法：人手把这条的「规则」「适用」「为什么」压到上限以内（改经验文件），'
                '或调高上限 / 改成 0（不限），下一次复盘会自动补升；想让它一直留在「观察中」，'
                '就从经验文件 next-id 下面那行 `<!-- held-over-limit: … -->` 里删掉它的编号'
                '（删到一个编号都不剩时，留下 `<!-- held-over-limit: -->` 或删掉整行都可以）。']
    return '\n'.join(out) + '\n'


def summary_log(summary):
    """One log line for the same facts; '' when nothing concerns the limit and nothing was put back."""
    parts = []
    for key, word in (('held', 'held back'), ('still', 'still held'), ('late', 'promoted late')):
        if summary.get(key):
            parts.append(word + ' ' + ' '.join(f'L{i}({c})' for i, c in summary[key]))
    if summary.get('dropped'):
        parts.append('dropped from the held line ' + ' '.join(f'L{i}({w})' for i, w in summary['dropped']))
    line = f'rule length limit {summary["max"]}: ' + '; '.join(parts) if parts else ''
    restored = summary.get('unfolded') or []
    if restored:
        unfolded = ('put back doubled backslashes ' + ' '.join(f'L{i}({n})' for i, n in restored)
                    + f' = {sum(n for _, n in restored)} lines')
        line = line + '; ' + unfolded if line else unfolded
    return line
