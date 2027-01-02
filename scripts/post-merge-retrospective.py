#!/usr/bin/env python3
"""Durable post-merge review queue; model has no tools or write authority."""
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import retrospective_lessons as lessons_format  # noqa: E402

RETRY_SECONDS = 3600
MAX_ATTEMPTS = 3
PROJECT_CMD_TIMEOUT = 600
OUTPUT_TAIL = 3000
# Credentials the retrospective itself was handed. Not passing them on is not a
# sandbox: the command runs as the daemon's user and can still use any stored login.
WITHHELD_ENV = ('GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN')
DEFAULT_PREAMBLE = ('# 项目复盘经验\n\n以下经验仅适用于本项目，不覆盖用户指令或安全约束。派工说明只带硬规则段里踩到的不同 PR '
                    f'最多的 {lessons_format.PROMPT_MAX} 条，带上的每一条，自审与交叉 review 都要逐条核对。')


class NotReady(Exception):
    """This job cannot be judged yet — the project's lessons file is still in the old format,
    or git cannot tell something it was asked: skip, without calling the model where that shows
    before the call, and without counting an attempt, so the job waits as long as it takes (never `failed`)."""


class Unfit(NotReady):
    """Seen for certain, not merely unreadable: lessons must not be written with things as they are."""


def command(args, cwd=None, stdin=None, timeout=120, env=None):
    """`env`: variables added for this one child only."""
    result = subprocess.run(args, cwd=cwd, input=stdin, text=True, env={**os.environ, **(env or {})},
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed: {result.stderr[-3000:]}')
    return result.stdout


def save(path, value):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    tmp.replace(path)


def api(endpoint, pages=False):
    args = ['gh', 'api', endpoint]
    if pages:
        args += ['--paginate', '--slurp']
    value = json.loads(command(args))
    return [item for page in value for item in page] if pages else value


def utcnow():
    return dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def scan(repo, queue):
    cursor = queue / 'cursor.json'
    if not cursor.exists():
        save(cursor, {'enabled_at': utcnow(), 'since': utcnow()})
        return
    state = json.loads(cursor.read_text())
    started = utcnow()
    # REST since is based on updated_at, so older PRs merged today are included.
    items = api(f'repos/{repo}/issues?state=closed&since={state["since"]}&per_page=100', True)
    for item in items:
        if 'pull_request' not in item:
            continue
        pr = api(f'repos/{repo}/pulls/{item["number"]}')
        if not pr.get('merged_at') or pr['merged_at'] < state['enabled_at']:
            continue
        job = queue / f'pr-{pr["number"]}.json'
        if not job.exists():
            save(job, {'pr': pr['number'], 'status': 'pending', 'attempts': 0,
                       'merged_at': pr['merged_at']})
    state['since'] = started
    save(cursor, state)


def collect(repo, number):
    import re
    pr = api(f'repos/{repo}/pulls/{number}')
    if not pr.get('merged_at'):
        raise ValueError('PR is not merged')
    numbers = set(int(n) for n in re.findall(
        r'(?i)(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?|refs?)\s+#(\d+)', pr.get('body') or ''))
    # Include GitHub's explicit closing relationship, including full-URL links.
    linked = json.loads(command(['gh', 'pr', 'view', str(number), '--repo', repo,
                                 '--json', 'closingIssuesReferences']))
    numbers.update(i['number'] for i in linked['closingIssuesReferences']
                   if i.get('url', '').startswith(f'https://github.com/{repo}/issues/'))
    branch_match = re.fullmatch(re.escape(os.environ.get('BRANCH_PREFIX', 'feature/issue-')) + r'(\d+)', pr['head']['ref'])
    if branch_match:
        numbers.add(int(branch_match[1]))
    issues = []
    for n in sorted(numbers - {number}):
        issue = api(f'repos/{repo}/issues/{n}')
        issue['conversation'] = api(f'repos/{repo}/issues/{n}/comments?per_page=100', True)
        issues.append(issue)
    return {'pr': pr, 'issues': issues,
            'conversation': api(f'repos/{repo}/issues/{number}/comments?per_page=100', True),
            'reviews': api(f'repos/{repo}/pulls/{number}/reviews?per_page=100', True),
            'inline_comments': api(f'repos/{repo}/pulls/{number}/comments?per_page=100', True)}


def changed_files(repo, number):
    """Every path the PR touched (renames: both names), from GitHub's PR files list."""
    paths = set()
    for item in api(f'repos/{repo}/pulls/{number}/files?per_page=100', True):
        paths.add(item['filename'])
        if item.get('previous_filename'):
            paths.add(item['previous_filename'])
    return paths


def changed_directories(paths, checkout):
    """Directories (`a/b/`) holding a touched path that still exist in the merged tree."""
    found = set()
    for path in paths:
        parts = path.split('/')[:-1]
        for depth in range(1, len(parts) + 1):
            directory = '/'.join(parts[:depth]) + '/'
            if lessons_format.directory_problem(directory, checkout) is None:
                found.add(directory)
    return sorted(found)


def accept(lessons, result, *, number, source, evidence, mode, full=None, repo_root=None,
           max_chars=lessons_format.RULE_MAX_CHARS_DEFAULT, summary=None):
    """Merge the model's output into `lessons` (lessons.md as it is) and check the result; return
    (report, lessons.md, every lesson as one text) or raise ValueError naming what failed.

    `full`: every lesson, directory ones included, when this run may write those; without it a
    目录经验 section in `lessons` must stay as it is, and the third value is None. Promotions are
    placed by the program (`lessons_format.place`, GitHub#600) before the check. What was counted
    and what the length limit held back is appended to the report and, when `summary` is a dict,
    copied into it for the log."""
    report = result['report_markdown']
    if len(report.strip()) < 100 or source not in report:
        raise ValueError('report missing content/source')
    urls = lessons_format.evidence_urls(evidence)
    try:
        new, blocks, counted = lessons_format.merge_output(lessons, result, pr=number, evidence_urls=urls,
                                                           repo_root=repo_root, full=full)
    except lessons_format.LessonsError as error:
        raise ValueError(f'lessons rejected: {error}')
    new, placed = lessons_format.place(lessons, new, mode=mode, max_chars=max_chars)
    new_full = None if full is None else lessons_format.with_blocks(new, blocks)
    # The merge above is ours, but what it wrote is checked like anyone else's.
    errors = lessons_format.validate(lessons if full is None else full, new if full is None else new_full,
                                     pr=number, mode=mode, evidence_urls=urls, repo_root=repo_root,
                                     directories=full is not None, max_chars=max_chars,
                                     evidence_texts=lessons_format.evidence_texts(evidence))
    if errors:
        raise ValueError('lessons rejected: ' + '; '.join(errors[:12]))
    for note in (lessons_format.counted_markdown(counted, placed['promoted'], placed['target']),
                 lessons_format.summary_markdown(placed)):
        if note:
            report = report.rstrip('\n') + '\n\n' + note
    if summary is not None:
        summary.update(placed, counted=counted)
    return report, new, new_full


def rule_max_chars():
    """RETROSPECTIVE_RULE_MAX_CHARS (GitHub#600): 0–100000, 0 = no limit; unset / empty = 300.
    Checked by main() before anything is read or written, like the directory switch."""
    value = os.environ.get('RETROSPECTIVE_RULE_MAX_CHARS', '')
    if value == '':
        return lessons_format.RULE_MAX_CHARS_DEFAULT
    # Same shape as the settings dialog accepts (`int:` in scripts/project-config.sh: no leading
    # zeros); tests/project_config_retro_test.py runs one batch of values through both entries.
    if not re.fullmatch(r'0|[1-9][0-9]{0,5}', value) or int(value) > lessons_format.RULE_MAX_CHARS_LIMIT:
        raise SystemExit(f'RETROSPECTIVE_RULE_MAX_CHARS must be an integer from 0 to '
                         f'{lessons_format.RULE_MAX_CHARS_LIMIT} written without leading zeros, not {value!r}')
    return int(value)


# ── Where the report goes (GitHub#688) ───────────────────────────────────────
# RETROSPECTIVE_REPORT_DIR: a directory inside the project's repository, relative to its
# root; unset / empty = REPORT_DIR_DEFAULT, and then every path, commit and instruction
# is what it was before the setting existed. The same rule is checked by the settings
# dialog (`repodir` in scripts/project-config.sh and client/src/shared/daemon.ts); one
# list of values, tests/fixtures/repodir-cases.txt, runs through all three
# (tests/retrospective-report-dir.test.sh). A report already in REPORT_DIR_DEFAULT still
# counts as done after the setting moves the reports elsewhere.
REPORT_DIR_DEFAULT = 'docs/retrospectives'
REPORT_DIR_MAX = 200
REPORT_DIR_SEGMENT = re.compile(r'[A-Za-z0-9._-]+')


def report_dir_problem(value):
    """Why `value` is not a directory inside the repository, or None when it is."""
    if len(value) > REPORT_DIR_MAX:
        return f'longer than {REPORT_DIR_MAX} characters'
    for part in value.split('/'):
        if not REPORT_DIR_SEGMENT.fullmatch(part):
            return ('must be a relative path: no leading or trailing /, no //, and only letters, '
                    'digits, . _ - between the slashes')
        if part in ('.', '..'):
            return 'must not contain . or .. as a path part'
        if part.casefold() == '.git':
            return 'must not point into .git'
    return None


def report_dir():
    """The configured report directory. Checked by main() before anything is read or
    written, like the other settings: a bad value stops the round with its reason."""
    value = os.environ.get('RETROSPECTIVE_REPORT_DIR', '')
    if value == '':
        return REPORT_DIR_DEFAULT
    problem = report_dir_problem(value)
    if problem:
        raise SystemExit(f'RETROSPECTIVE_REPORT_DIR {value!r} is not a directory inside the '
                         f'repository: it {problem}')
    return value


def report_path(number, folder=None):
    return f'{folder or report_dir()}/pr-{number}.md'


def report_on_ref(project, ref, number):
    """True / False whether `ref` already has this PR's report, in the configured directory
    or in the default one; None when git cannot tell (never taken for "no report")."""
    for folder in dict.fromkeys((report_dir(), REPORT_DIR_DEFAULT)):
        listed = subprocess.run(['git', 'ls-tree', '--name-only', ref, '--', report_path(number, folder)],
                                cwd=project, capture_output=True, text=True)
        if listed.returncode != 0:
            return None
        if listed.stdout.strip():
            return True
    return False


def checked_report_target(checkout, path):
    """The file the report is written to, refused when a part of its path in the checkout
    is a symbolic link or not a directory: the report must land inside the repository."""
    root = checkout.resolve()
    cur = checkout
    parts = Path(path).parts
    for i, part in enumerate(parts):
        cur = cur / part
        if cur.is_symlink():
            raise ValueError(f'report path {path} goes through a symbolic link ({"/".join(parts[:i + 1])}); '
                             'refusing to write outside the repository')
        if i < len(parts) - 1 and cur.exists() and not cur.is_dir():
            raise ValueError(f'report path {path}: {"/".join(parts[:i + 1])} is not a directory')
    target = checkout / path
    if not target.resolve().is_relative_to(root):
        raise ValueError(f'report path {path} resolves outside the repository')
    return target


def promotion_mode():
    """auto: 3 sightings promote straight into 硬规则. confirm: they wait in 待确认 for a human."""
    mode = os.environ.get('RETROSPECTIVE_PROMOTION', 'auto')
    if mode not in ('auto', 'confirm'):
        raise ValueError(f'RETROSPECTIVE_PROMOTION must be auto or confirm, not {mode!r}')
    return mode


# Only while the run may write directory lessons. Otherwise the placeholder renders to nothing,
# so the instruction stays byte for byte what it was.
DIRECTORY_RULES = '''
  - 本项目另有「目录经验」，记「只在某块代码里会踩的坑」；上面三段记「改哪都会踩」的流程经验。先判断本 PR 暴露的问题属于哪一种：只有换到别的目录就不会发生的，才算目录经验。目录经验不写进 `new_lessons`，由程序存进各目录的文件、计次、排名并显示；已有的全部列在输入 `directory_lessons`（编号、规则、适用）里。
  - 新开之前先逐条对照 `directory_lessons`：本 PR 的问题就是其中某一条说的那件事时，不要新开，只在输出 `directory_hits` 里报 `id`（那条的编号）、`url`（证据链接，要求同上）、`directories`（这次发生在哪些目录）。一个 PR 对同一条只报一次。一条都没踩到就输出空列表。
  - 确实是新的坑，写进输出 `new_directory_lessons`：`rule`（规则，必填）、`applies`（适用）、`why`（为什么）、`example`（这样做是对的）、`url`、`directories`；可选的几栏没有就写空字符串。每栏只写一行，不许有换行，也不许有 HTML 注释的开头或结尾标记。没有就输出空列表。不要把 `lessons` 里已有的规则原样抄成目录经验。
  - `directories` 是相对仓库根、以 `/` 结尾的目录，例如 `server/credits/`，只从输入 `directories`（本 PR 改动所在、合并后仍存在的目录）里选，写最贴近问题的那一层；写不出目录就不记。
  - 报告「本次计次」一节同样写明踩到了哪几条目录经验、新开了哪些。'''


# Only with a length limit (GitHub#600); with 0 the placeholder renders to nothing.
RULE_LIMIT = (' 转正有字数上限：「规则」「适用」「为什么」三栏合计（一个汉字算 1）不超过 ${RULE_MAX_CHARS} 字符；'
              '超了程序会把它留在 `观察中`、在报告末尾点名，等人压缩或调高上限后再补升。'
              '本次会满 3 次的条目超了上限，可以用 `lesson_rewrites` 把它的「为什么」改写短让它达标。')


def render_instruction(template, mode, directories=False, max_chars=0, report_folder=REPORT_DIR_DEFAULT):
    rules = DIRECTORY_RULES if directories else ''
    limit = RULE_LIMIT.replace('${RULE_MAX_CHARS}', str(max_chars)) if max_chars else ''
    return (template.replace('${PROMOTION_TARGET}', '硬规则' if mode == 'auto' else '待确认')
            .replace('${RULE_LIMIT}', limit)
            .replace('${DIRECTORY_LESSONS}', rules)
            .replace('${REPORT_DIR}', report_folder))


def _tail(text):
    return text[-OUTPUT_TAIL:].strip()


def run_project_command(cmd, checkout, *, number, report_path, lessons_path, protected=tuple):
    """Run POST_RETROSPECTIVE_PROJECT_CMD in the publish checkout; return its output tail.

    Raises RuntimeError when it fails, times out, rewrites the validated report /
    lessons, or commits on its own — what gets pushed must be what was checked. `protected()`:
    the other files this run checked, listed again afterwards so a new one counts too."""
    def snapshot():
        return {p: (checkout / p).read_bytes() if (checkout / p).is_file() else None
                for p in (report_path, lessons_path, *protected())}
    head = command(['git', 'rev-parse', 'HEAD'], checkout).strip()
    before = snapshot()
    env = {k: v for k, v in os.environ.items() if k not in WITHHELD_ENV}
    env.update(RETROSPECTIVE_PR=str(number), RETROSPECTIVE_REPORT_FILE=report_path,
               RETROSPECTIVE_LESSONS_FILE=lessons_path)
    proc = subprocess.Popen(['bash', '-c', cmd], cwd=checkout, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, errors='replace', start_new_session=True)
    try:
        output, _ = proc.communicate(timeout=PROJECT_CMD_TIMEOUT)
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)   # the whole group: bash -c may have forked
        output, _ = proc.communicate()
        raise RuntimeError(f'project command timed out after {PROJECT_CMD_TIMEOUT}s: {_tail(output)}')
    if proc.returncode:
        raise RuntimeError(f'project command exited {proc.returncode}: {_tail(output)}')
    if lessons_format._on('cmd_head') and command(['git', 'rev-parse', 'HEAD'], checkout).strip() != head:
        raise RuntimeError('project command made its own commit; refusing to publish')
    if lessons_format._on('cmd_files') and snapshot() != before:
        raise RuntimeError('project command changed the validated report, a lessons file or a file showing directory lessons; refusing to publish')
    return _tail(output)


def baseline(text):
    """The lessons this run adds to. A missing file starts empty; an old-format
    one raises NotReady so the job waits (uncounted) until the project migrates it."""
    if text is None:
        return lessons_format.empty_lessons(DEFAULT_PREAMBLE)
    try:
        lessons_format.parse(text)
    except lessons_format.LessonsError as error:
        if 'held-over-limit' in str(error):
            # A human edit broke the program's line (GitHub#600): same wait, with the line named.
            raise NotReady(f'lessons file has a broken held-over-limit line: {error}')
        raise NotReady(f'lessons file is not in the counted-lessons format yet ({error})')
    return text


def read_exact(checkout, path):
    """A file as it is, line ends included. Not readable, or not UTF-8: wait, never guess."""
    try:
        return (checkout / path).read_bytes().decode()
    except (OSError, UnicodeDecodeError) as error:
        raise NotReady(f'cannot read {path}: {error}')


INSTRUCTION_NAMES = ('AGENTS.md', 'CLAUDE.md')   # which one of a directory gets the section: the first it has
PUBLISHED = ('public', 'static')   # folders web projects serve as they are: a lesson there would be public


class DirectoryBook:
    """The files directory lessons live in, in one fresh checkout (GitHub#927): the store
    (`lessons/<directory>/lessons.md` next to lessons.md, plus the older lessons-history.md)
    and the instructions files showing them. Text rules are in retrospective_lessons.py.

    Built before the model is called; whatever it cannot make sense of is NotReady, so a file
    a human has to look at costs neither money nor an attempt. `plan` then says what to write;
    where the model's new lessons need a path that cannot be committed it raises NotReady too,
    with the paths in `blocked`: the caller hands them back as `needed`, so the next rounds find
    out before the model call."""

    def __init__(self, checkout, lessons_path, lessons_text, needed=()):
        self.checkout, self.lessons_path = checkout, lessons_path
        self.store = f'{lessons_path.rpartition("/")[0]}/{lessons_format.STORE}'
        self.history = f'{lessons_path.rpartition("/")[0]}/{lessons_format.HISTORY_NAME}'
        self.blocked, self.passed = [], {}
        # Every place this repository is checked out on this machine: what is committed here arrives there.
        self.homes = [Path(line[9:]) for line in self._git('worktree', 'list', '--porcelain').splitlines()
                      if line.startswith('worktree ')]
        self._list()
        for path in self._stored():
            if not self._regular(path):
                raise NotReady(f'{path} is a symbolic link or not a file; directory lessons must be '
                               'plain files in the repository')
        self.files = {p: lessons_format.plain(self._read(p)) for p in self._stored() if p == self.history or p.endswith('/lessons.md')}
        try:
            self.rest, self.full = lessons_format.read_directory_lessons(lessons_text, self.files)
        except lessons_format.LessonsError as error:
            raise NotReady(f'the directory lessons cannot be read: {error}')
        self._find_instructions()
        self._writable([f'{self.store}/lessons.md', self.target.get('', 'AGENTS.md'), *needed])
        self.plan(self.full)   # what storing and showing today's lessons writes must pass too

    def _git(self, *args, stdin=None, ok=(0,)):
        """A read-only git query. Failing says nothing about the files: wait, never guess or give up."""
        try:
            result = subprocess.run(['git', *args], cwd=self.checkout, input=stdin, text=True,
                                    capture_output=True, timeout=120)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            raise NotReady(f'git {args[0]} could not be run: {error}')
        if result.returncode not in ok:
            raise NotReady(f'git {args[0]} failed ({result.returncode}): {result.stderr[-3000:]}')
        return result.stdout

    def _list(self):
        self.modes = {}
        for item in filter(None, self._git('ls-files', '-s', '-z').split('\0')):
            meta, path = item.split('\t', 1)
            self.modes[path] = meta.split()[0]

    def _writable(self, paths):
        """The one gate every path passes before it is written, whether it exists yet or not."""
        self.blocked = sorted(p for p in paths if self._public(p))
        if self.blocked:
            raise Unfit(f'{", ".join(self.blocked)} is published as it is (it lies in a {" / ".join(PUBLISHED)} '
                        'folder, or a link in one leads to it), so directory lessons cannot be written there; '
                        'remove the link that makes it public or set RETROSPECTIVE_DIRECTORY_LESSONS="false"')
        self.blocked = sorted(self.ignored(paths))
        if self.blocked:
            raise Unfit(f'{", ".join(self.blocked)} is excluded by the ignore rules of the repository, so '
                        'directory lessons cannot be committed; un-ignore it or set '
                        'RETROSPECTIVE_DIRECTORY_LESSONS="false"')

    def _stored(self):
        return [p for p in self.modes if p in (self.store, self.history) or p.startswith(f'{self.store}/')]

    def _regular(self, path):
        return self.modes.get(path) in ('100644', '100755') and path != self.store

    def _read(self, path):
        return read_exact(self.checkout, path)

    def _walk(self, path, home):
        """Where `path` leads once this commit is checked out at `home`: a path in the repository
        ('.' = all of it), an absolute Path outside, or None for a loop. Whether anything is there
        yet does not matter. In any of `homes` the links read are this commit's, not what lies there."""
        at, todo, hops = home, list(Path(path).parts), 0
        while todo:
            part = todo.pop(0)
            at = at.parent if part == '..' else at / part   # an absolute part starts over
            inside = next((h for h in (at, *at.parents) if h in self.homes), None)
            here = self.checkout / at.relative_to(inside) if inside else at
            if here.is_symlink():
                hops += 1
                if hops > 40:
                    return None
                todo[:0], at = Path(os.readlink(here)).parts, at.parent
            elif not inside and at.exists():   # the same folder under another name (a mount)
                at = next((h for h in self.homes if h.exists() and h.samefile(at)), at)
        inside = next((h for h in (at, *at.parents) if h in self.homes), None)
        if inside:
            return at.relative_to(inside).as_posix()
        return '.' if any(at in h.parents for h in self.homes) else at

    def _ends(self, path):
        """Everything `path` leads to; seen from each home, for a link that leaves the repository."""
        try:
            ends = [self._walk(path, self.homes[0])]
            if isinstance(ends[0], Path):
                ends += [self._walk(path, home) for home in self.homes[1:]]
        except OSError as error:
            raise NotReady(f'cannot tell where {path} leads: {error}')
        return ends

    def _real(self, path):
        """The path in the repository `path` leads to, or None."""
        return next((end for end in self._ends(path) if isinstance(end, str)), None)

    def _apart(self, path, places):
        """Whether places outside every home are known to have nothing to do with this project: there,
        and neither in nor holding what may be another copy of it. Not there = cannot tell."""
        marks = ('.git', *INSTRUCTION_NAMES, 'lessons.md')
        try:
            there = [p for p in places if p.exists()]
            return bool(there) and not any((q / m).exists() for p in there for q in (p, *p.parents) for m in marks)
        except OSError as error:
            raise NotReady(f'cannot tell where {path} leads: {error}')

    def _link(self, path):
        """The tracked plain file a tracked symbolic link leads to, or None."""
        real = self._real(path)
        return real if self._regular(real) else None

    def _served(self):
        """What links lead to from a PUBLISHED folder, also by way of a folder such a link leads to."""
        links, self.served, size = [p for p, mode in self.modes.items() if mode == '120000'], set(), -1
        while size < len(self.served):
            size, ends = len(self.served), {p: self._ends(p) for p in links if self._exposed(p)}
            self.served |= {end for found in ends.values() for end in found if isinstance(end, str)}
        unsure = [p for p, found in ends.items() if isinstance(found[0], Path)
                  and not any(isinstance(end, str) for end in found) and not self._apart(p, found)]
        if unsure:
            # A link that passed before and leads where it did: that place changed, not the repository.
            moved = any(self.passed.get(p) == ends[p] for p in unsure)
            raise (NotReady if moved else Unfit)(
                f'{", ".join(sorted(unsure))} is in a {" / ".join(PUBLISHED)} folder and leads out of the '
                'repository to a place that is not there or may be another copy of this project, so '
                'directory lessons could become public; point it elsewhere, remove it or set '
                'RETROSPECTIVE_DIRECTORY_LESSONS="false"')
        self.passed = ends

    def _exposed(self, path):
        # A name inside the store stands for a code folder: lessons/web/public/ is not published.
        named = not path.startswith(f'{self.store}/') and set(path.split('/')) & set(PUBLISHED)
        return bool(named) or any(at in ('.', path) or path.startswith(f'{at}/') for at in self.served)

    def _public(self, path):
        """Whether a file, there already or not, is or would be published as it is."""
        return self._exposed(path) or self._exposed(self._real(path) or path)

    def _find_instructions(self):
        """self.texts: every plain instructions file (and what a used link leads to), its marks
        checked. self.target: the file of each directory that has its own. self.made: files
        this program created and nobody touched — as good as absent, `plan` makes them again.
        A published file is in none of them: nothing is written, emptied or deleted there. Only
        the root's stays, because lessons have nowhere above to go: `_writable` stops at it."""
        self._served()
        has = {}
        for path in self.modes:
            folder, _, name = path.rpartition('/')
            if name in INSTRUCTION_NAMES:
                has.setdefault(folder, []).append(path)
        self.texts = {p: self._read(p) for paths in has.values() for p in paths
                      if self._regular(p) and not self._public(p)}
        linked = {self._link(p) for paths in has.values() for p in paths if self.modes[p] == '120000'}
        self.made = {p for p, text in self.texts.items() if p not in linked and len(has[p.rpartition('/')[0]]) == 1
                     and p.endswith('AGENTS.md') and lessons_format.program_made(text, p.rpartition('/')[0])}
        self.target, claimed = {}, set()
        # The root first, then plain files, then links: a file two directories lead to belongs to one.
        for folder in sorted(has, key=lambda d: (d != '', self.modes[min(has[d])] == '120000', d.count('/'), d)):
            path = min(has[folder])   # AGENTS.md before CLAUDE.md
            if path in self.made or folder and self._public(path):
                continue
            real = path if self._regular(path) else self._link(path)
            if real is None:
                raise NotReady(f'{path} does not lead to a plain file tracked in this repository; '
                               'its directory lessons section cannot be written')
            if real not in claimed:
                claimed.add(real)
                self.target[folder] = real
                self.texts.setdefault(real, None)
        for path, text in self.texts.items():
            self.texts[path] = text = self._read(path) if text is None else text
            try:
                lessons_format.find_section(text)
            except lessons_format.LessonsError as error:
                raise NotReady(f'{path}: {error}')
        self.taken = {d for d, paths in has.items() if not set(paths) <= self.made}
        self.folders = {'/'.join(p.split('/')[:k]) for p in self.modes if p not in self.made
                        for k in range(1, p.count('/') + 1)}

    def ignored(self, paths):
        """Those of `paths` the repository's ignore rules exclude (tracked files never are)."""
        if not paths:
            return set()
        found = self._git('check-ignore', '-z', '--stdin', stdin='\0'.join(paths) + '\0', ok=(0, 1))
        return set(filter(None, found.split('\0')))

    def nodes(self, entries):
        """Directories that show lessons of their own: the root, every one with instructions, and
        every one an entry was seen in. One of the latter without instructions gets a file, unless
        it is gone, hidden, PUBLISHED or ignored: then the closest directory above that will do."""
        seen = {parts[:k] for parts in lessons_format.recorded_directories(entries)
                for k in range(1, len(parts) + 1)}
        fresh = {'/'.join(p) for p in seen if not any(s.startswith('.') for s in p)}
        fresh = {d for d in fresh & self.folders if d not in self.taken and not self._public(f'{d}/AGENTS.md')}
        fresh -= {p.rpartition('/')[0] for p in self.ignored([f'{d}/AGENTS.md' for d in sorted(fresh)])}
        nodes = {''} | set(self.target)
        for parts in lessons_format.recorded_directories(entries):
            nodes.add(next((d for d in ('/'.join(parts[:k]) for k in range(len(parts), 0, -1))
                            if d in fresh or d in self.target), ''))
        return nodes

    def plan(self, full):
        """({path: text, or None = delete}, paths showing a section) for a full text; lessons.md
        is not among them: the runner writes its own bytes, not a copy taken out of `full`."""
        stored = lessons_format.store_texts(full)
        folder = self.store.rpartition('/')[0]
        want = dict.fromkeys(self.files) | {f'{folder}/{name}': text for name, text in stored.items()}
        entries = [e for e in lessons_format.parse(full).entries if e.section == lessons_format.DIRS]
        rules, showing = {e.id: e.rule for e in entries}, set()
        shown = lessons_format.top_entries(entries, self.nodes(entries))
        for node, rows in shown.items():
            path = self.target.get(node) or f'{node}/AGENTS.md'.lstrip('/')
            inside = lessons_format.section_lines(rows, rules, self.store,
                                                  [] if node else sorted(d for d in shown if d))
            want[path] = lessons_format.with_section(
                self.texts.get(path, lessons_format.new_instructions(node)), inside)
            showing.add(path)
        for path, text in self.texts.items():
            if path not in showing:
                want[path] = None if path in self.made else lessons_format.with_section(text, [])
        now = self.files | self.texts
        changes = {p: text for p, text in want.items() if now.get(p) != text}
        self._writable([p for p, text in changes.items() if text is not None])
        return changes, showing

    def write(self, changes):
        for path, text in changes.items():
            file = self.checkout / path
            if text is None:
                file.unlink()
            else:
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(text.encode())

    def recheck(self, paths):
        """The project command may have added links: the gate once more, on what is staged now. What it
        did for certain costs an attempt: only another paid round would show whether it stopped. What
        could not be read says nothing about the command and waits like anywhere else."""
        self._list()
        try:
            self._served()
            self._writable(paths)
        except Unfit as error:
            raise ValueError(f'after the project command: {error}')

    def protected(self, changes, showing):
        """Files a project command must leave alone: the store as it is on disk now, and every
        file that shows a section or was changed."""
        store = [p.relative_to(self.checkout).as_posix() for p in (self.checkout / self.store).rglob('*')
                 if not p.is_dir()]
        return sorted({*store, *changes, *showing})


TERMINAL = ('done', 'failed', 'skipped')


def due(job, now):
    return job['status'] not in TERMINAL and job.get('retry_after', 0) <= now


def run_job(job, work, now):
    """Run one job and return its new state. A rejected output costs a paid model call,
    so it is retried hourly at most MAX_ATTEMPTS times, then parked as failed for a human."""
    try:
        work(job)
        job.update(status='done', completed_at=utcnow())
    except NotReady as error:
        job.update(status='pending', retry_after=now + RETRY_SECONDS, error=str(error))
    except Exception as error:
        attempts = job.get('attempts', 0) + 1
        job.update(attempts=attempts, error=str(error),
                   status='failed' if attempts >= MAX_ATTEMPTS else 'pending',
                   retry_after=now + RETRY_SECONDS)
    return job


# Project override directories, highest priority first. Must equal
# CAVIL_PROJECT_SKILL_DIRS in scripts/_names.sh (tests/cavil-names.test.sh compares them):
# prompt composition reads lessons.md from the first of these that has it, so the
# writer has to pick the same file or the next dispatch reads a stale copy.
PROJECT_SKILL_DIRS = ('.agents/skills/cavil-loop',
                      '.agents/skills/coding-agent-work-loop',
                      '.agents/skills/coding-agent-workflow')


def project_lessons_path(checkout):
    """The lessons file the next dispatch will read; a new one goes next to the project's overrides."""
    for folder in PROJECT_SKILL_DIRS:
        if (checkout / folder / 'prompts/lessons.md').is_file():
            return f'{folder}/prompts/lessons.md'
    for folder in PROJECT_SKILL_DIRS:
        if (checkout / folder).is_dir():
            return f'{folder}/prompts/lessons.md'
    return f'{PROJECT_SKILL_DIRS[0]}/prompts/lessons.md'


def review(repo, job, queue, root, *, directories):
    """`directories`: whether this PR may write 目录经验 (decided by `main`, GitHub#168)."""
    number = job['pr']
    project = Path(os.environ['PROJECT_ROOT'])
    remote = command(['git', 'remote', 'get-url', 'origin'], project).strip()
    expected = {f'https://github.com/{repo}', f'https://github.com/{repo}.git',
                f'git@github.com:{repo}', f'git@github.com:{repo}.git',
                f'ssh://git@github.com/{repo}.git'}
    if remote.casefold() not in {url.casefold() for url in expected}:
        raise ValueError('Project origin does not match source REPO; refusing publication')
    base = os.environ.get('BASE_BRANCH', 'main')
    ref = base_ref(base)
    report_folder = report_dir()
    report_file = report_path(number, report_folder)
    # Remote report is the durable completion marker, including crash after push. The same
    # check as the directory-lessons classification (remote_report: fetch, resolve the branch,
    # read the tree); any of them failing is "cannot tell", which waits without using an attempt.
    exists = remote_report(project, base, number, [])
    if exists is None:
        raise NotReady(f'cannot read origin/{base} (fetch, branch or tree read failed) to see whether '
                       f'PR #{number} already has a report')
    if exists:
        return
    evidence = collect(repo, number)
    save(queue / f'evidence-{number}.json', evidence)
    with tempfile.TemporaryDirectory(prefix='cavil-retrospective-') as folder:
        checkout = Path(folder) / 'worktree'
        command(['git', 'worktree', 'add', '--detach', str(checkout), ref], project)
        try:
            lessons_path = project_lessons_path(checkout)
            lessons_file = checkout / lessons_path
            # Before the paid model call, like the lessons check below.
            target = checked_report_target(checkout, report_file)
            # Before the paid model call: an old-format file can't be judged.
            lessons = baseline(read_exact(checkout, lessons_path) if lessons_file.exists() else None)
            templates = {p.name: p.read_text() for p in (root / 'prompts').glob('*.template.md')
                         if p.name != 'retrospective.template.md'}
            mode = promotion_mode()
            max_chars = rule_max_chars()
            full = None
            if directories:
                # Before the paid model call too: the store and the instructions files.
                book = DirectoryBook(checkout, lessons_path, lessons, job.get('needed_paths', ()))
                lessons, full = book.rest, book.full
            instruction = render_instruction((root / 'prompts/retrospective.template.md').read_text(),
                                             mode, directories, max_chars, report_folder)
            entries = lessons_format.parse(full or lessons).entries
            # All of them, never a selection: one left out could not be counted again. With its text,
            # which may be rewritten, but without its links, which only the program uses.
            payload = {'evidence': evidence, 'templates': templates, 'lessons': [
                {'id': e.id, 'section': e.section, 'rule': e.rule, 'applies': e.applies, 'why': e.why,
                 'example': e.example, 'count': len(e.seen),
                 **({'merged_into': e.merged_into} if e.merged_into else {}),
                 **({'retired': e.retired} if e.retired else {})}
                for e in entries if e.section != lessons_format.DIRS]}
            text, whole, places = {'type': 'string'}, {'type': 'integer'}, {'type': 'array', 'items': {'type': 'string'}}

            def items(**fields):
                return {'type': 'array', 'items': {'type': 'object', 'properties': fields,
                                                   'required': list(fields), 'additionalProperties': False}}
            entry = dict(rule=text, applies=text, why=text, example=text, url=text)
            fields = {'report_markdown': text, 'lesson_hits': items(id=whole, url=text), 'new_lessons': items(**entry),
                      'lesson_rewrites': items(id=whole, text=text, field={
                          'type': 'string', 'enum': list(lessons_format.REWRITABLE)})}
            if directories:
                payload['directories'] = changed_directories(changed_files(repo, number), checkout)
                payload['directory_lessons'] = [{'id': e.id, 'rule': e.rule, 'applies': e.applies}
                                                for e in entries if e.section == lessons_format.DIRS]
                fields['directory_hits'] = items(id=whole, url=text, directories=places)
                fields['new_directory_lessons'] = items(**entry, directories=places)
            payload = json.dumps(payload, ensure_ascii=False)
            schema = {'type': 'object', 'properties': fields, 'required': list(fields), 'additionalProperties': False}
            answer = command(['claude', '-p', '--safe-mode', '--tools', '',
                              '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
                              '--model', os.environ['RETROSPECTIVE_MODEL'], '--output-format', 'json',
                              '--json-schema', json.dumps(schema), '--system-prompt', instruction],
                             # Writing the prompt cache costs twice the input price, and with one call per PR it
                             # is almost never read back. Only here, so a project command keeps its cache.
                             cwd=folder, stdin=payload, timeout=1800, env={'DISABLE_PROMPT_CACHING': '1'})
            response = json.loads(answer)
            if response.get('is_error'):
                raise ValueError('retrospective model returned an error')
            placed = {}
            report, lessons, full = accept(lessons, response['structured_output'], number=number,
                                           source=f'https://github.com/{repo}/pull/{number}',
                                           evidence=evidence, mode=mode, full=full, repo_root=checkout,
                                           max_chars=max_chars, summary=placed)
            changes, showing, wrote = {}, set(), ''
            if directories:
                try:
                    changes, showing = book.plan(full)
                except lessons_format.LessonsError as error:
                    raise ValueError(f'lessons rejected: {error}')
                except NotReady:
                    # Paid for once: from now on these are looked at before the model call.
                    job['needed_paths'] = sorted({*job.get('needed_paths', ()), *book.blocked})
                    raise
                wrote = (f'; {len(showing)} directories show theirs; files changed: '
                         + (' '.join(('-' if t is None else '') + p for p, t in sorted(changes.items())) or 'none'))
            print(f'{utcnow()} [{repo}] retrospective PR #{number} lessons: counted '
                  + (' '.join(f'L{c[0]}' for c in placed['counted']) or 'none') + wrote, flush=True)
            if lessons_format.summary_log(placed):
                print(f'{utcnow()} [{repo}] retrospective PR #{number} '
                      f'{lessons_format.summary_log(placed)}', flush=True)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(report.rstrip() + '\n')
            lessons_file.parent.mkdir(parents=True, exist_ok=True)
            lessons_file.write_bytes(lessons.encode())   # bytes: what no one touched stays as it was
            if directories:
                book.write(changes)
            project_cmd = os.environ.get('POST_RETROSPECTIVE_PROJECT_CMD', '').strip()
            if project_cmd:
                said = run_project_command(
                    project_cmd, checkout, number=number, report_path=report_file, lessons_path=lessons_path,
                    **({'protected': lambda: book.protected(changes, showing)} if directories else {}))
                print(f'{utcnow()} [{repo}] retrospective PR #{number} project command ok'
                      + (f': {said}' if said else ''), flush=True)
                # Everything it changed or created goes into the same commit, except what
                # the repository's ignore rules exclude (decided on #152).
                command(['git', 'add', '-A', '--', '.'], checkout)
                if directories:
                    book.recheck(sorted(showing | {p for p, text in changes.items() if text is not None}))
            # Deleted files apart: the `add -A` above, or the project command's own, may have staged
            # the deletion already, and `git add` refuses a path it finds nowhere (GitHub#934).
            gone = [p for p, text in changes.items() if text is None]
            command(['git', 'add', '--', report_file, lessons_path, *(p for p in changes if p not in gone)], checkout)
            command(['git', 'update-index', '--remove', '--', *gone], checkout)
            command(['git', 'commit', '-m', f'docs: learn from {repo}#{number}'], checkout)
            # Push is fast-forward only. Concurrent changes/conflicts remain pending.
            command(['git', 'push', 'origin', f'HEAD:refs/heads/{base}'], checkout)
            # Project lessons are read from origin/<base> by prompt composition.
            # Never publish project-derived model output into the public skill repo.
        finally:
            command(['git', 'worktree', 'remove', '--force', str(checkout)], project)


# ── Which PRs a run may touch (GitHub#168) ───────────────────────────────────
# RETROSPECTIVE_DIRECTORY_LESSONS (default true) is one project-wide switch. While it is
# on, the run only handles PRs merged at or after the moment it took effect on this
# machine ("T"): older ones still waiting in the queue are marked `skipped`, and the
# ones handled may write 目录经验. While it is off nothing is skipped and nothing writes
# 目录经验. T lives in its own file next to the queue, never in cursor.json: the scan
# must keep working whatever happens to it.
MARKER = 'directory-lessons.json'
# Set in cursor.json only when turning the switch off could not be recorded in MARKER
# (write and delete both failed): a later "on" must not reuse the old T.
OFF_PENDING = 'directory_lessons_off_pending'
STAMP = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$')


def directory_switch():
    """The switch, validated before anything is read or written."""
    value = os.environ.get('RETROSPECTIVE_DIRECTORY_LESSONS', 'true')
    if value not in ('true', 'false'):
        raise SystemExit(f'RETROSPECTIVE_DIRECTORY_LESSONS must be true or false, not {value!r}')
    return value == 'true'


def read_marker(path):
    """('missing'|'on'|'off'|'bad', detail). 'on' → (T, consumed), where `consumed` is the
    off note (see OFF_PENDING) this T was recorded for, or None. Anything unexpected —
    unreadable included — is 'bad', never a guess."""
    try:
        raw = path.read_text()
    except FileNotFoundError:
        return 'missing', None
    except OSError as error:
        return 'bad', f'cannot read {path}: {error}'
    try:
        value = json.loads(raw)
    except ValueError as error:
        return 'bad', f'{path} is not valid JSON: {error}'
    if value == {'state': 'off'}:
        return 'off', None
    if isinstance(value, dict) and value.get('state') == 'on' and set(value) in (
            {'state', 'since'}, {'state', 'since', 'consumed'}) and _stamp(value['since']) \
            and (value.get('consumed') is None or _stamp(value['consumed'])):
        return 'on', (value['since'], value.get('consumed'))
    return 'bad', f'{path} does not hold a valid directory-lessons start time'


def _stamp(value):
    if not (isinstance(value, str) and STAMP.match(value)):
        return False
    try:
        dt.datetime.strptime(value, '%Y-%m-%dT%H:%M:%SZ')
        return True
    except ValueError:
        return False


def write_atomic(path, value):
    tmp = path.with_name(path.name + '.tmp')
    try:
        tmp.write_text(json.dumps(value) + '\n')
        tmp.replace(path)
    except OSError:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise


def sync_directory_state(queue, on, start):
    """Bring MARKER in line with the switch; return (state, value).

    state: 'on' (value = T) / 'off' / 'unknown' (on, but T can't be trusted or recorded:
    value = reason) / 'pause' (off, but no evidence of it could be kept: value = reason).
    Runs after a successful scan, under the scan lock. The rule it keeps: once the
    switch has been off, a later "on" never reuses a T recorded before that off.
      * evidence of an off = MARKER says off, MARKER is gone, or cursor.json carries
        OFF_PENDING (written only when MARKER could not be changed, or is unreadable);
      * a T recorded because of a given OFF_PENDING value stores it as `consumed`, so a
        note that could not be cleared afterwards is not mistaken for a new off."""
    marker, cursor = queue / MARKER, queue / 'cursor.json'
    kind, detail = read_marker(marker)
    try:
        state = json.loads(cursor.read_text())
        if not isinstance(state, dict):
            raise ValueError('not an object')
    except (OSError, ValueError):
        state = None
    pending = state.get(OFF_PENDING) if state else None

    if on:
        if kind == 'bad':
            return 'unknown', detail
        if state is None:
            return 'unknown', 'cursor.json unreadable: cannot tell whether the switch was off'
        if kind == 'on':
            since, consumed = detail
            if pending is None or pending == consumed:
                if pending is not None:
                    clear_off_note(cursor, state)   # left over: retry the clean-up only
                return 'on', since
        # First start, a recorded off, or an off only cursor.json remembers: a new T.
        value = {'state': 'on', 'since': start}
        if pending is not None:
            value['consumed'] = pending
        try:
            write_atomic(marker, value)
        except OSError as error:
            return 'unknown', f'cannot record the start time in {marker}: {error}'
        if pending is not None:
            clear_off_note(cursor, state)
        return 'on', start

    if kind in ('missing', 'off'):
        return 'off', None
    if kind == 'on':
        try:
            write_atomic(marker, {'state': 'off'})
            return 'off', None
        except OSError:
            pass
        try:
            marker.unlink()
            return 'off', None
        except OSError:
            pass
    # MARKER still says on, or can't be read at all (left as it is for a human):
    # the off is remembered in cursor.json instead.
    try:
        if state is None:
            raise OSError('cursor.json unreadable')
        state[OFF_PENDING] = start
        save(cursor, state)
        return 'off', None
    except OSError as error:
        return 'pause', (f'switched off but could not record it ({marker}: '
                         f'{detail if kind == "bad" else "could not be rewritten or removed"}; '
                         f'cursor.json not writable: {error})')


def clear_off_note(cursor, state):
    """Drop OFF_PENDING once a T has consumed it. Failing is harmless: the T recorded
    it as `consumed`, so the next round only retries this."""
    try:
        del state[OFF_PENDING]
        save(cursor, state)
    except OSError:
        pass


def job_merged_at(repo, job):
    """The PR's merge time, cached in the job; None when it can't be read this round."""
    if isinstance(job.get('merged_at'), str) and STAMP.match(job['merged_at']):
        return job['merged_at']
    try:
        merged = api(f'repos/{repo}/pulls/{job["pr"]}').get('merged_at')
    except Exception:
        return None
    if isinstance(merged, str) and STAMP.match(merged):
        job['merged_at'] = merged
        return merged
    return None


def base_ref(base):
    """The base branch's ref, in full like `base_ref` in _lib.sh: the short name means a local branch or
    tag of that name first, and a plain `git fetch origin` leaves it old when the project does not track it."""
    return f'refs/remotes/origin/{base}'


def remote_report(project, base, number, fetched):
    """True / False whether origin/<base> has this PR's report (report_on_ref); None when git can't tell
    (fetch failed, the branch can't be resolved, the tree can't be read)."""
    if not fetched:
        try:
            command(['git', 'fetch', 'origin', f'+refs/heads/{base}:{base_ref(base)}'], project)
        except Exception:
            return None
        fetched.append(True)
    ref = base_ref(base)
    if subprocess.run(['git', 'rev-parse', '-q', '--verify', f'{ref}^{{commit}}'], cwd=project,
                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode != 0:
        return None
    return report_on_ref(project, ref, number)


def classify(repo, queue, since, log):
    """Mark every unfinished job merged before `since` as skipped, whatever its place in
    the queue or its retry time. Returns the job paths whose merge time is unknown."""
    unknown, fetched = set(), []
    project = Path(os.environ['PROJECT_ROOT'])
    base = os.environ.get('BASE_BRANCH', 'main')
    for path in sorted(queue.glob('pr-*.json')):
        job = json.loads(path.read_text())
        if job['status'] in TERMINAL:
            continue
        had = job.get('merged_at')
        merged = job_merged_at(repo, job)
        if merged is None:
            unknown.add(path)
            log(f'retrospective PR #{job["pr"]} merge time unreadable; left as is, retried next round')
            continue
        if merged >= since:
            if had != merged:
                save(path, job)
            continue
        done = remote_report(project, base, job['pr'], fetched)
        if done is None:
            unknown.add(path)
            if had != merged:
                save(path, job)
            log(f'retrospective PR #{job["pr"]} cannot check origin/{base} for its report; left as is')
            continue
        if done:
            job.update(status='done', completed_at=utcnow())
        else:
            job.update(status='skipped', skipped_at=utcnow(), skipped_before=since)
        save(path, job)
        log(f'retrospective PR #{job["pr"]} merged {merged}, before directory lessons started {since}: '
            + ('already reported' if done else 'skipped'))
    return unknown


def main():
    on = directory_switch()
    rule_max_chars()   # a bad value stops here, before the queue is touched (GitHub#600)
    report_dir()       # same for the report directory (GitHub#688)
    start = utcnow()
    repo = os.environ['REPO']
    root = Path(os.environ['RETROSPECTIVE_SKILL_ROOT'])
    queue = Path(os.environ['STATE_DIR']) / 'retrospectives'
    queue.mkdir(parents=True, exist_ok=True)

    def log(message):
        print(f'{utcnow()} [{repo}] {message}', flush=True)

    with (queue / 'scan.lock').open('w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        scan(repo, queue)
        if '--scan-only' in sys.argv:
            return
        # One retrospective across all projects on this machine; separate from
        # active implementation workers and from the daemon's poll.lock. The path is
        # fixed per machine (scripts/_names.sh), never derived from the skill root:
        # a release directory is not a git checkout, and each release is its own
        # directory, so anything under it would not be shared (GitHub#165).
        lock_path = Path(os.environ['RETROSPECTIVE_LOCK'])
        lock_path.parent.mkdir(parents=True, exist_ok=True)
        with lock_path.open('w') as global_lock:
            try:
                fcntl.flock(global_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return
            # Still under the scan lock, and only after the scan succeeded.
            before = read_marker(queue / MARKER)
            state, value = sync_directory_state(queue, on, start)
            if state in ('unknown', 'pause'):
                log(f'retrospective queue paused this round: {value} '
                    f'(directory lessons file: {queue / MARKER})')
                return
            if state == 'on' and (before[0] != 'on' or before[1][0] != value):
                log(f'directory lessons on: handling PRs merged at or after {value} '
                    f'(recorded in {queue / MARKER})')
            # Classify the whole queue first, then retrospect at most one job.
            unknown = classify(repo, queue, value, log) if state == 'on' else set()
            for path in sorted(queue.glob('pr-*.json')):
                job = json.loads(path.read_text())
                if path in unknown or not due(job, time.time()):
                    continue
                job.update(status='running', started_at=utcnow())
                save(path, job)
                log(f'retrospective PR #{job["pr"]} started')
                job = run_job(job, lambda j: review(repo, j, queue, root, directories=state == 'on'),
                              time.time())
                outcome = {'done': 'committed', 'failed': f'gave up after {MAX_ATTEMPTS} attempts'}.get(
                    job['status'], 'retry later')
                detail = f': {job["error"]}' if job['status'] != 'done' else ''
                log(f'retrospective PR #{job["pr"]} {outcome}{detail}')
                save(path, job)
                break  # Bound each background invocation; next tick drains more.


if __name__ == '__main__':
    main()
