# ── Post-merge retrospective: rules moved from the root AGENTS.md (GitHub#658); read before changing ──
# Post-merge retrospective (`scripts/retrospective_lessons.py`, `scripts/post-merge-retrospective.py`,
# `prompts/retrospective.template.md`; the optional `## 目录经验` directory-lessons section and
# `POST_RETROSPECTIVE_PROJECT_CMD`, GitHub#152) → `tests/retrospective-lessons.test.sh` (~5 s) and
# `tests/retrospective-directory-lessons.test.sh` (~2 s; its group 4 composes the four real templates
# with this repo's real lessons file and checks every hard rule's fields against the parser); the
# machine-wide lock (`CAVIL_RETROSPECTIVE_LOCK` in `_names.sh`, never derived from the skill directory
# — a release directory is not a git checkout, GitHub#165) → `tests/retrospective-global-lock.test.sh`
# (~1 s, real shell entry on a non-git and a git copy). What of the project's lessons a dispatch
# carries is decided here alone (`prompt_section`, GitHub#938; `lessons_section` in `_lib.sh` runs this
# file as a command and keeps the result per work number, so worker and reviewer read the same bytes)
# → `tests/retrospective-directory-lessons.test.sh`. Any new check goes into `CHECKS` and gets its own case in
# `tests/retrospective_lessons_test.py`. The length limit on promotions (GitHub#600:
# `RETROSPECTIVE_RULE_MAX_CHARS`, the `<!-- held-over-limit: … -->` line under next-id) →
# `tests/retrospective-rule-limit.test.sh` (~30 s, real entry in the cutoff sandbox) plus the
# `RuleLimit*` cases there and the registered-default check in `tests/project_config_retro_test.py`.
# Who may promote is decided by one function, `promotion_plan`: `place` (run by the program before
# validation — promotions are no longer the model's job) and `validate` both use it, so never add a
# second eligibility rule next to it. Eligible = in 观察中 in the previous version, 3+ sightings now, and
# either just crossed 3 or on the previous held line — a human typing an id onto the line never
# promotes it. The line is the program's alone: the model neither sees nor can write it, a broken one
# makes the baseline `NotReady` (uncounted), and prompt composition leaves it out. Every edit `place` makes
# (moving an entry, removing / inserting the line) uses the positions `parse` returned for that very
# text (`Entry.at` / `.end`, `sections_at`, `marker_at`, `held_at`) — never a search for a heading,
# which picked up a `### L1` quoted in the preamble (PR #601 review round 2). Which lines are the
# program's line is one rule, `HELD_TAG` (comment opening at the line start, optional blanks,
# `held-over-limit:`) — a comment that merely mentions the name is ordinary text (PR #601 review round 3). `parse` raises only
# `LessonsError` (numbers over 9 digits included), so a broken baseline is always `NotReady` and never
# costs an attempt. The limit accepts exactly what the settings dialog saves (plain decimal, no
# leading zeros; `tests/project_config_retro_test.py` runs one batch through both). A mistyped limit
# stops `main()` before the queue is touched. The model reports only what changes and the program
# merges it (GitHub#936): `merge_output` is the one place that counts, numbers and words entries, for
# both kinds of lessons. Every edit of lessons.md keeps the bytes of all lines it does not name, line
# ends and trailing blanks included — go through `split_lines` / `join_lines`, never
# `text.split('\n')`, and never write a normalised text back → `Shape` in
# `tests/retrospective_rule_limit_test.py` (real pushes, raw bytes). Which PRs a run
# may touch (GitHub#168: `RETROSPECTIVE_DIRECTORY_LESSONS`, default true; the start-time file
# `retrospectives/directory-lessons.json`, never `cursor.json`; `sync_directory_state` / `classify` in
# the runner) → `tests/retrospective-directory-cutoff.test.sh` (~7 s; real shell entry in `env -i`,
# local bare origin, single-file faults injected from a `sitecustomize`). While on,
# every unfinished job merged before the start time is
# marked `skipped` *before* at most one is retrospected — never stop classifying at the first eligible
# job, never look at retry times while classifying; a start time that cannot be read or written pauses
# the whole queue (it cannot tell what to skip), and turning the switch off must leave evidence
# (marker says off, marker removed, or the `cursor.json` note) or a later "on" reuses the old start;
# an unreadable start-time file is never taken for "off", and the start recorded for a `cursor.json`
# note keeps it as `consumed` so a note that could not be cleared is not a new off; "is the report
# already on the base branch" is unknown, not "no", when the branch or tree cannot be read. When the
# run may not write directory lessons the model is not shown them and an old section stays
# byte for byte (checked by `dir_frozen`). The recovery steps in
# `docs/operations{,.zh}.md` (behind `<!-- retro-dir-recovery:begin -->`) are run verbatim by the
# test; keep the two copies identical. Directory lessons live one file per directory and the top
# few are shown in each directory's AGENTS.md (GitHub#927): text rules in the "Directory lessons"
# part below, git and files in `DirectoryBook` in the runner → `tests/retrospective-directory-history.test.sh`
# (~25 s; real entry in the cutoff sandbox plus unit cases)
#
"""Project lessons file: parse it, merge a model's report into it, and check the result.

After every merged PR the retrospective model reports which lessons the PR hit, new
ones, and better wording for two free fields; `merge_output` puts that into the previous
version. Whatever lands in the "hard rules" section becomes something every later
self-review and cross review must check line by line. So the model is trusted with
prose only: ids, counts and promotions are written here, and `validate` checks the
merged file against the previous one once more, whoever made the mistake. The model
never copies an entry, so the file needs no limit on its length (GitHub#936).

File shape (one file, the section an entry sits in *is* its state):

    <preamble — locked>
    <!-- next-id: 13 -->

    ## 硬规则
    ### L7
    - 规则：<one checkable sentence>          locked
    - 适用：<when it applies>                 locked (optional; presence locked too)
    - 为什么：<why>                           free
    - 这样做是对的：<a good example>           free
    - 并入：L36    or    - 停用：<reason>     optional, 硬规则 only; written by a human edit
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
  entry is owed. `merge_output` counts such a copy on the existing entry.
  Only verbatim copies (any whitespace ignored) are caught; telling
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
  the model never sees it. Entries already in 硬规则 / 待确认 are never measured.
* Marks (GitHub#938): an entry in 硬规则 may carry one line, `- 并入：L36` (the rule is said by L36
  too) or `- 停用：<reason>`. Neither goes into prompts any more, while id, text and sightings stay
  and sightings go on being counted. Only a human edit writes or changes them (`mark`). A
  merge target sits in 硬规则 and carries no mark itself, so there are no chains or loops; anything
  else is a broken file, for the retrospective and for a dispatch alike.
* Prompts (`prompt_section`): the PROMPT_MAX unmarked entries of 硬规则 with the most different PRs,
  the PRs of the entries merged into one counted with it (`ranked`); 待确认 has the same limit.
* Backslash spellings (GitHub#750): a model reading a text as a JSON string can copy
  `\\` as two real characters and double every backslash. A *spelling* is a
  maximal run of visible ASCII but backtick (`SPELLING`) holding at least one backslash.
  `validate` requires an existing entry's spellings, field by field in order, to be
  exactly the previous version's — a rewritten 为什么 / 这样做是对的 has to keep them —
  and a new entry's spellings to occur no more often than in this run's evidence texts
  (`evidence_texts`, cut by the same `spellings`). To change an existing one, a human
  edits the file.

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
  hits and new lessons; `merge_output` counts, allocates ids and words the entry.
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
import sys
from dataclasses import dataclass, field
from pathlib import Path

SECTIONS = ('硬规则', '待确认', '观察中')
WATCH = '观察中'
DIRS = '目录经验'
THRESHOLD = 3
KEEP_PER_NODE = 5       # directory lessons shown per directory
PROMPT_MAX = 15         # entries of 硬规则, and of 待确认, a dispatch carries; the same for every project
FIELDS = {'规则': 'rule', '适用': 'applies', '为什么': 'why', '这样做是对的': 'example'}

NEXT_ID = re.compile(r'^<!-- next-id: (\d+) -->$')
SECTION = re.compile(r'^## (\S+)$')
ENTRY = re.compile(r'^### L(\d+)$')
FIELD = re.compile(r'^- (规则|适用|为什么|这样做是对的)：(.+)$')
SEEN = re.compile(r'^- Seen (\d+)×:(.*)$')
MARKED = re.compile(r'^- (并入|停用)：(.+)$')
SIGHTING = re.compile(r'^#(\d+)(?: (https://\S+))?(?: \[([^\[\]]*)\])?$')
HELD_PREFIX = '<!-- held-over-limit:'   # what the program writes
# Which lines are the program's line, well-formed or not: an HTML comment opening at the start
# of the line, optional blanks, then the tag and a colon. The one identity rule, used by the
# parser and the model-output check. A comment that merely mentions the name is ordinary text.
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
          'seen_prefix', 'seen_pr', 'seen_url', 'new_entry', 'dup_rule', 'section',
          'dir_section', 'dir_required', 'dir_valid', 'dir_frozen', 'held', 'backslash',
          'hit_id', 'new_text', 'mark',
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
    merged_into: int = None   # 并入: the entry that says this rule too
    retired: str = None       # 停用: why it is no longer handed out
    seen: list = field(default_factory=list)  # [(pr, url-or-None, dirs-tuple-or-None)]
    at: int = -1     # 0-based line of its `### L<n>` heading in the parsed text
    end: int = -1    # one past its last non-blank line

    @property
    def seen_prs(self):
        return [pr for pr, _, _ in self.seen]

    @property
    def mark(self):
        return self.merged_into, self.retired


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


LINE_END = re.compile(r'\r\n|\n|\r')


def split_lines(text):
    """[[line, its line end]]; joined again (`join_lines`) they are `text` byte for byte. Indexes are
    those of `text.split('\\n')` in a file with only `\\n`: the last line has the end ''."""
    out, at = [], 0
    for m in LINE_END.finditer(text):
        out.append([text[at:m.start()], m.group()])
        at = m.end()
    return out + [[text[at:], '']]


def join_lines(lines):
    return ''.join(line + end for line, end in lines)


def line_texts(text):
    return [line for line, _ in split_lines(text)]


def plain(text):
    """`text` with every line end written as `\\n`."""
    return '\n'.join(line_texts(text))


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
    so the runner can tell a broken baseline from a failed run. Every kind of line end counts,
    mixed ones too; positions are indexes into `split_lines(text)`."""
    lines = line_texts(text)
    marker = next((i for i, line in enumerate(lines) if NEXT_ID.match(line)), None)
    if marker is None:
        raise LessonsError('missing <!-- next-id: N --> marker (old-format lessons file?)')
    for n, line in enumerate(lines[:marker], 1):
        if held_like(line):
            # Caught here, before the model call: as part of the preamble it would never be
            # rewritten, and the entries it names would wait forever.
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
        if m := MARKED.match(line):
            if current.mark != (None, None):
                raise LessonsError(f'L{current.id}: more than one 并入 / 停用 line')
            if current.section != SECTIONS[0]:
                raise LessonsError(f'L{current.id}: 并入 / 停用 only belong in {SECTIONS[0]}')
            value = m[2].strip()
            if m[1] == '停用':
                current.retired = value
            elif target := re.fullmatch(r'L(\d+)', value):
                current.merged_into = _int(target[1], n, '并入: an id')
            else:
                raise LessonsError(f'L{current.id}: 并入 must name one entry like L36, not {value[:60]!r}')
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
    rules = {e.id: e for e in entries if e.section == SECTIONS[0]}
    for e in entries:
        if (i := e.merged_into) is None:
            continue
        if i == e.id:
            raise LessonsError(f'L{e.id}: 并入 L{i} is the entry itself')
        if i not in rules:
            raise LessonsError(f'L{e.id}: 并入 L{i}, but there is no L{i} in {SECTIONS[0]}')
        if rules[i].mark != (None, None):
            raise LessonsError(f'L{e.id}: 并入 L{i}, but L{i} is itself marked 并入 / 停用')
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
    """(rest, section): the 目录经验 section (always the last one) from its heading to the end of
    the file, and everything before it but the one blank line separating them, byte for byte."""
    parsed = parse(text)
    if not parsed.has_dirs:
        return text, ''
    lines, at = split_lines(text), parsed.sections_at[DIRS][0]
    before = at - 1 if not lines[at - 1][0].strip() else at
    return join_lines(lines[:before]), join_lines(lines[at:])


# ── What a dispatch carries (GitHub#938) ─────────────────────────────────────

def by_count(count, latest, entry_id):
    """Sort key of every "most often hit first" list: most PRs, then the latest PR, then the lowest id."""
    return -count, -latest, entry_id


def ranked(lessons, section):
    """[(entry, its PRs)] of a section's unmarked entries, most often hit first. The PRs of the
    entries merged into one count with it, each PR once."""
    prs = {e.id: set(e.seen_prs) for e in lessons.entries if e.section == section and e.mark == (None, None)}
    for e in lessons.entries:
        if e.merged_into in prs:
            prs[e.merged_into] |= set(e.seen_prs)
    known = lessons.by_id()
    return [(known[i], prs[i]) for i in sorted(prs, key=lambda i: by_count(len(prs[i]), max(prs[i], default=0), i))]


NO_RULES = '本项目暂无硬规则'


def prompt_section(text):
    """The project's lessons as a dispatch carries them; None = the base branch has no such file.

    A counted file: its preamble, the PROMPT_MAX first entries of 硬规则 and of 待确认 (id, 规则, 适用,
    为什么), and how many there are. A file nobody counts in is carried as it is and never becomes
    part of the hard-rule table. Anything in between — broken, or a counted file that lost its
    next-id line — is a LessonsError: a list nobody can vouch for stops the dispatch."""
    if text is None:
        return f'# 项目复盘经验\n\n{NO_RULES}：项目仓库的主干上没有经验文件。\n'
    lines = line_texts(text)
    if not any(NEXT_ID.match(line) for line in lines):
        entry = None
        for line in lines:
            if line.startswith('#'):
                entry = ENTRY.match(line)
            elif entry and SEEN.match(line):
                raise LessonsError(f'L{entry[1]} has a Seen line but the file has no <!-- next-id: N --> line')
        return (text.rstrip('\r\n') + f'\n\n> {NO_RULES}：上面这份经验是手写的，没有计次，当参考读，不进硬规则核对表。\n')
    lessons = parse(text)
    out, note = [lessons.preamble, ''], []
    for section in SECTIONS[:2]:
        rows = ranked(lessons, section)
        if not rows and section != SECTIONS[0]:
            continue
        out += [f'## {section}', '']
        for e, _ in rows[:PROMPT_MAX]:
            out += [f'### L{e.id}', *(f'- {name}：{getattr(e, attr)}' for name, attr in FIELDS.items()
                                      if attr != 'example' and getattr(e, attr)), '']
        if not rows:
            out += [NO_RULES, '']
        elif section == SECTIONS[0]:
            note.append(f'硬规则共 {len(rows)} 条，本次带 {min(len(rows), PROMPT_MAX)} 条（踩到的不同 PR 多的在前，'
                        f'最多 {PROMPT_MAX} 条）。逐条核对只核对带上的这几条；没带上的不用核对，也不据此打回。')
        elif len(rows) > PROMPT_MAX:
            note.append(f'待确认共 {len(rows)} 条，本次带 {PROMPT_MAX} 条。')
    note.append('每条只带编号、规则、适用、为什么。其余的条目、举例和出现记录在项目仓库的经验文件 `lessons.md` 里'
                '（项目 prompts 目录下），需要时自己去读。')
    return '\n'.join([*out, '> ' + ''.join(note)]) + '\n'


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
    """Return a list of human-readable violations; empty means the new version is acceptable.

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
        if _on('mark') and after.mark != before.mark:
            errors.append(f'[mark] L{i}: 并入 / 停用 may only be changed by a human edit')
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
        if _on('mark') and entry.mark != (None, None):
            errors.append(f'[mark] L{i}: 并入 / 停用 may only be written by a human edit')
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


def with_blocks(rest, blocks):
    """Every lesson as one text: lessons.md without its 目录经验 section, and that section."""
    return rest.rstrip('\n') + f'\n\n{DIR_HEADING}\n' + ''.join(f'\n{blocks[i]}\n' for i in sorted(blocks))


def directory_blocks(text):
    """{id: its lines as one text, line ends as `\\n`} of every directory lesson in `text`."""
    lines = line_texts(text)
    return {e.id: '\n'.join(lines[e.at:e.end]) for e in parse(text).entries if e.section == DIRS}


def read_directory_lessons(lessons_text, files):
    """(rest, full): lessons.md without a 目录经验 section (`split_directory_section`), and the
    same text with every directory lesson of lessons.md and `files` ({name: text}) in that section.
    An id in two places, an id not below next-id or anything malformed is a LessonsError."""
    rest, own = split_directory_section(lessons_text)
    empty, bodies = with_blocks(rest, {}), ['\n'.join(line_texts(own)[1:])]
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
    """{store file: text} for a full text; read back and compared before returning."""
    rest, blocks = split_directory_section(full)[0], directory_blocks(full)
    homes = {}
    for e in parse(full).entries:
        if e.section == DIRS:
            homes.setdefault(home_of(e), {})[e.id] = blocks[e.id]
    files = {store_file(d): store_head(d) + ''.join(f'\n{held[i]}\n' for i in sorted(held))
             for d, held in homes.items()}
    if directory_blocks(read_directory_lessons(rest, files)[1]) != blocks:
        raise LessonsError('the directory lessons files would not hold exactly the entries they must')
    return files


# ── The model's output merged into the previous version (GitHub#152, #936) ───

# One line per field, and nothing that could open or close a comment in the file it is shown in.
UNSAFE = re.compile(r'[\x00-\x1f\x7f\x85\u2028\u2029]|<!--|-->')


REWRITABLE = ('why', 'example')


def merge_output(lessons, output, *, pr, evidence_urls, repo_root=None, full=None):
    """(lessons, blocks, counted): what the model reported, put into the previous version.

    `lessons` is lessons.md as it is. `output['lesson_hits']` [{'id', 'url'}] count this PR on an
    entry; `['new_lessons']` [{'rule', 'applies', 'why', 'example', 'url'}] go to the end of 观察中
    under the next free ids; `['lesson_rewrites']` [{'id', 'field', 'text'}] replace 为什么 or
    这样做是对的. With `full` (every lesson, `read_directory_lessons`) `['directory_hits']` and
    `['new_directory_lessons']` do the same for the directory lessons, each item with its
    `directories`; `blocks` is then {id: text} of all of them, otherwise None.

    A new one saying exactly (blanks ignored) what an existing one of its kind says is a hit on that
    one. This PR counts once per entry. counted: [(id, count, url, dirs or None, is new)].
    Raises LessonsError when any of it does not hold up."""
    parsed, errors = parse(lessons), []
    next_id = parsed.next_id
    general = {e.id: e for e in parsed.entries if e.section != DIRS}
    rewrites = _checked_rewrites(general, output['lesson_rewrites'], errors)

    def gather(known, section, what, hits, new):
        """[(id, its entry, count, url, dirs, is new)] of this kind, in id order."""
        nonlocal next_id
        known, same = dict(known), {_meaning(e): i for i, e in reversed(known.items())}
        found, added = {}, set()

        def sighting(label, item):
            value = (pr, item['url'], tuple(item['directories']) if section == DIRS else None)
            errors.extend(_check_sightings(label, [value], pr, evidence_urls)
                          + _check_directories(label, section, [value], repo_root))
            return value

        for hit in hits:
            if hit['id'] in known:
                found.setdefault(hit['id'], []).append(sighting(f'L{hit["id"]}', hit))
            elif _on('hit_id'):
                errors.append(f'[hit_id] L{hit["id"]}: not a {what}')
        for k, item in enumerate(new, 1):
            texts = {attr: (item.get(attr) or '').strip() for attr in FIELDS.values()}
            if not texts['rule']:
                errors.append(f'[new_text] new {what} {k}: 规则 is empty')
                continue
            if _on('new_text') and any(UNSAFE.search(v) for v in texts.values()):
                errors.append(f'[new_text] new {what} {k}: every field is one line without <!-- or -->')
                continue
            value = sighting(f'new {what} {k}', item)
            entry = Entry(next_id, section, **{attr: v or None for attr, v in texts.items()})
            i = same.setdefault(_meaning(entry), next_id)
            if i == next_id:
                known[i], next_id = entry, next_id + 1
                added.add(i)
            found.setdefault(i, []).append(value)
        rows = []
        for i, sightings in sorted(found.items()):
            if pr not in known[i].seen_prs:
                dirs = list(dict.fromkeys(d for _, _, ds in sightings for d in ds)) if section == DIRS else None
                rows.append((i, known[i], len(known[i].seen) + 1, sightings[0][1], dirs, i in added))
        return rows

    rows = gather(general, WATCH, 'lesson of the first three sections', output['lesson_hits'], output['new_lessons'])
    blocks, dir_rows = None, []
    if full is not None:
        blocks = directory_blocks(full)
        dir_rows = gather({e.id: e for e in parse(full).entries if e.section == DIRS}, DIRS, 'directory lesson',
                          output['directory_hits'], output['new_directory_lessons'])
    if errors:
        raise LessonsError('; '.join(errors[:12]))

    text = _with_next_id(lessons, next_id)
    for i, attr, value in rewrites:
        text = _with_field(text, i, attr, value)
    for i, entry, _, url, _, new in rows:
        if new:
            text = _with_entry(text, _sighted(_entry_lines(entry), f'#{pr} {url}'))
        else:
            text = _with_sighting(text, i, f'#{pr} {url}')
    for i, entry, _, url, dirs, new in dir_rows:
        before = _entry_lines(entry) if new else blocks[i].split('\n')
        blocks[i] = '\n'.join(_sighted(before, f'#{pr} {url} [{" · ".join(dirs)}]'))
    return text, blocks, [(i, count, url, dirs, new) for i, _, count, url, dirs, new in rows + dir_rows]


def _checked_rewrites(general, rewrites, errors):
    """[(id, field, text)]; what may not be rewritten goes to `errors`."""
    out, seen = [], set()
    for item in rewrites:
        i, attr, value = item['id'], item['field'], item['text'].strip()
        if i not in general:
            errors.append(f'[hit_id] L{i}: not a lesson of the first three sections, cannot be rewritten')
        elif attr not in REWRITABLE:
            errors.append(f'[locked] L{i}: {attr} may not be rewritten, only {" / ".join(REWRITABLE)}')
        elif (i, attr) in seen:
            errors.append(f'[new_text] L{i}: {attr} rewritten twice')
        elif not value or UNSAFE.search(value):
            errors.append(f'[new_text] L{i}: {attr} must be one non-empty line without <!-- or -->')
        elif value != getattr(general[i], attr):
            out.append((i, attr, value))
        seen.add((i, attr))
    return out


# Each edit below takes its position from `parse` of the very text it changes, touches only the
# lines it names and leaves every other byte, line ends included, as it was.

def _insert(lines, at, texts, eol):
    """New lines before index `at`; a last line without a line end gets one first."""
    if at and not lines[at - 1][1]:
        lines[at - 1][1] = eol
    lines[at:at] = [[text, eol] for text in texts]


def _eol(lines, parsed):
    """The line end new lines get: the one of the next-id line."""
    return lines[parsed.marker_at][1]


def _with_next_id(text, next_id):
    parsed, lines = parse(text), split_lines(text)
    if next_id != parsed.next_id:
        lines[parsed.marker_at][0] = f'<!-- next-id: {next_id} -->'
    return join_lines(lines)


def _with_field(text, entry_id, attr, value):
    """The entry's `attr` line rewritten, or put in after the fields that come before it."""
    parsed, lines = parse(text), split_lines(text)
    e, order = parsed.by_id()[entry_id], list(FIELDS.values())
    after = e.at
    for k in range(e.at, e.end):
        if m := FIELD.match(lines[k][0]):
            if FIELDS[m[1]] == attr:
                lines[k][0] = f'- {m[1]}：{value}'
                return join_lines(lines)
            if order.index(FIELDS[m[1]]) < order.index(attr):
                after = k
    name = next(name for name, a in FIELDS.items() if a == attr)
    _insert(lines, after + 1, [f'- {name}：{value}'], _eol(lines, parsed))
    return join_lines(lines)


def _with_sighting(text, entry_id, item):
    parsed, lines = parse(text), split_lines(text)
    e = parsed.by_id()[entry_id]
    before = [line for line, _ in lines[e.at:e.end]]
    after = _sighted(before, item)
    for k, line in enumerate(after[:len(before)]):
        lines[e.at + k][0] = line
    if len(after) > len(before):
        _insert(lines, e.end, after[len(before):], _eol(lines, parsed))
    return join_lines(lines)


def _with_entry(text, entry_lines):
    """A new entry after the last non-blank line of 观察中; blanks at the end stay at the end."""
    parsed, lines = parse(text), split_lines(text)
    _insert(lines, parsed.sections_at[WATCH][1] + 1, ['', *entry_lines], _eol(lines, parsed))
    return join_lines(lines)


def _entry_lines(entry):
    return [f'### L{entry.id}'] + [f'- {name}：{getattr(entry, attr)}'
                                   for name, attr in FIELDS.items() if getattr(entry, attr)]


def _sighted(lines, item):
    """An entry's lines with one more sighting on its Seen line, added at the end if there is none."""
    for k, line in enumerate(lines):
        if m := SEEN.match(line):
            seen = f'- Seen {int(m[1]) + 1}×:{m[2].rstrip()}{" ·" if m[2].strip() else ""} {item}'
            return lines[:k] + [seen] + lines[k + 1:]
    return lines + [f'- Seen 1×: {item}']


def counted_markdown(counted, promoted=(), target=''):
    """The paragraph the runner appends to the report; '' when nothing was counted. The model
    cannot write it: it does not know the ids its new lessons get, nor who is promoted."""
    if not counted:
        return ''
    out = ['## 程序附注：本次计次', '', '本段由复盘程序追加，不是模型写的；编号、次数和转正以本段为准。', '']
    for i, count, url, dirs, new in counted:
        out.append(f'- {"目录经验 " if dirs is not None else ""}L{i}：{"新开" if new else f"现在共 {count} 次"}'
                   + (f'，转入「{target}」' if i in promoted else '') + f'，证据 {url}'
                   + ('，目录 ' + ' · '.join(f'`{d}`' for d in dirs) if dirs is not None else ''))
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
        rows = [(i, len(prs), max(prs, default=0)) for i, prs in seen_at[n].items() if i not in above]
        shown[n] = sorted(rows, key=lambda row: by_count(row[1], row[2], row[0]))[:KEEP_PER_NODE]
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
    parsed, lines = parse(text), split_lines(text)
    e, eol = parsed.by_id()[entry_id], _eol(lines, parsed)
    block = lines[e.at:e.end]
    del lines[e.at:e.end]
    if e.at > 0 and not lines[e.at - 1][0].strip() and (e.at == len(lines) or not lines[e.at][0].strip()):
        del lines[e.at - 1]
    last = parse(join_lines(lines)).sections_at[section][1]
    _insert(lines, last + 1, [''], eol)
    lines[last + 2:last + 2] = [[line, end or eol] for line, end in block]
    return join_lines(lines)


def _with_held(text, ids):
    """`text` with the held-over-limit line listing exactly `ids`; no ids, no line."""
    parsed, lines = parse(text), split_lines(text)
    line = HELD_PREFIX + ''.join(f' L{i}' for i in ids) + ' -->'
    if parsed.held_at < 0:
        if ids:
            _insert(lines, parsed.marker_at + 1, [line], _eol(lines, parsed))
    elif not ids:
        del lines[parsed.held_at]
    elif sorted(parsed.held) != ids:
        lines[parsed.held_at][0] = line
    return join_lines(lines)


def place(old_text, new_text, *, mode, max_chars):
    """(text, summary): `new_text` with every entry up for promotion put where
    `promotion_plan` says and the held-over-limit line rewritten to the ids held back.

    Nothing else is touched, so a text that already has everything in place comes back
    byte for byte. A text that does not parse comes back
    unchanged for `validate` to reject. summary: {'held': [(id, chars)], 'still': [...],
    'late': [(id, chars)], 'promoted': [id], 'dropped': [(id, reason)], 'target': section,
    'max': max_chars}."""
    target = '硬规则' if mode == 'auto' else '待确认'
    summary = {'held': [], 'still': [], 'late': [], 'promoted': [], 'dropped': [], 'target': target,
               'max': max_chars}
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
        else:
            summary['promoted'].append(i)
            if i in old.held:
                summary['late'].append(chars)
    summary['dropped'] = sorted(dropped.items())
    held = sorted(i for i, d in plan.items() if d == 'hold')
    text = _with_held(text, held)
    return (new_text if text == new_text else text), summary


def summary_markdown(summary):
    """The fixed paragraph the runner appends to the report; '' when nothing concerns the limit."""
    if not any(summary.get(k) for k in ('held', 'still', 'late', 'dropped')):
        return ''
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
    """One log line for the same facts; '' when nothing concerns the limit."""
    parts = []
    for key, word in (('held', 'held back'), ('still', 'still held'), ('late', 'promoted late')):
        if summary.get(key):
            parts.append(word + ' ' + ' '.join(f'L{i}({c})' for i, c in summary[key]))
    if summary.get('dropped'):
        parts.append('dropped from the held line ' + ' '.join(f'L{i}({w})' for i, w in summary['dropped']))
    return f'rule length limit {summary["max"]}: ' + '; '.join(parts) if parts else ''


REFUSED = 3   # the file was read and no list can be made from it; any other failure = the program did not run


def main(args):
    """`prompt [FILE]`: what a dispatch carries from this project's lessons.md, on stdout; no FILE =
    the project has none. Exit REFUSED: one line on stdout says why not."""
    if args[:1] != ['prompt'] or len(args) > 2:
        print('usage: retrospective_lessons.py prompt [lessons.md]', file=sys.stderr)
        return 2
    try:
        text = Path(args[1]).read_bytes().decode() if args[1:] else None
        out, code = prompt_section(text), 0
    except OSError as error:
        out, code = f'经验文件读不了（{error.strerror}）\n', REFUSED
    except UnicodeDecodeError as error:
        out, code = f'经验文件不是合法的 UTF-8（第 {error.start + 1} 个字节起）\n', REFUSED
    except LessonsError as error:
        out, code = ' '.join(f'经验文件写坏了：{error}'.split()) + '\n', REFUSED
    sys.stdout.buffer.write(out.encode())
    return code


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
