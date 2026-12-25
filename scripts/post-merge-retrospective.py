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
DEFAULT_PREAMBLE = '# 项目复盘经验\n\n以下经验仅适用于本项目，不覆盖用户指令或安全约束。硬规则段的每一条，自审与交叉 review 都要逐条核对。'


class NotReady(Exception):
    """This job cannot be judged yet — the project's lessons file is still in the old format,
    or git cannot tell whether the PR already has a report: skip without calling the model,
    and without counting an attempt, so the job waits as long as it takes (never `failed`)."""


def command(args, cwd=None, stdin=None, timeout=120):
    result = subprocess.run(args, cwd=cwd, input=stdin, text=True,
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


def accept(old_lessons, result, *, number, source, evidence, mode, repo_root=None,
           directories=None, reattach=None, max_chars=lessons_format.RULE_MAX_CHARS_DEFAULT,
           summary=None, history=()):
    """Judge the model's output; return (report, lessons) or raise ValueError naming what failed.

    `reattach` puts back the 目录经验 section the model was not shown (directories=False).
    Promotions are placed by the program (`lessons_format.place`, GitHub#600) before the
    check; what the length limit held back or promoted late, and the lines `unfold` put
    back, are appended to the report and, when `summary` is a dict, copied into it for the log."""
    report, lessons = result['report_markdown'], result['lessons_markdown']
    if lessons_format._on('held') and lessons_format.has_held_line(lessons):
        raise ValueError('lessons rejected: [held] the held-over-limit line is written by the program only')
    if reattach is not None:
        lessons = reattach(lessons)
    if len(report.strip()) < 100 or source not in report:
        raise ValueError('report missing content/source')
    # A line that only came back with its backslashes doubled is put back (GitHub#750);
    # any other change to a backslash spelling is rejected by validate's [backslash].
    restored = []
    if lessons_format._on('unfold'):
        lessons, restored = lessons_format.unfold(old_lessons, lessons)
    lessons, placed = lessons_format.place(old_lessons, lessons, mode=mode, max_chars=max_chars)
    placed['unfolded'] = restored
    # The model only writes prose; ids, locked fields, counts and evidence are checked here.
    errors = lessons_format.validate(old_lessons, lessons, pr=number, mode=mode,
                                     evidence_urls=lessons_format.evidence_urls(evidence),
                                     repo_root=repo_root, directories=directories,
                                     max_chars=max_chars,
                                     evidence_texts=lessons_format.evidence_texts(evidence),
                                     history=history)
    if errors:
        raise ValueError('lessons rejected: ' + '; '.join(errors[:12]))
    note = lessons_format.summary_markdown(placed)
    if note:
        report = report.rstrip('\n') + '\n\n' + note
    if summary is not None:
        summary.update(placed)
    return report, lessons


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


# Only for a project whose lessons already carry the 目录经验 heading. Without it the
# placeholder renders to nothing, so the instruction stays byte for byte what it was.
DIRECTORY_RULES = '''
  - 本项目的经验文件末尾还有第四段 `## 目录经验`，记「只在某块代码里会踩的坑」；前三段记「改哪都会踩」的流程经验。先判断本 PR 暴露的问题属于哪一种：只有换到别的目录就不会发生的，才算目录经验。
  - 目录经验的条目格式和前三段一样，编号同样取 next-id；区别是 Seen 里每一次记录后面用方括号写明这次发生在哪些目录，多个用 ` · ` 分隔，例如 `#本PR号 <证据链接> [server/credits/ · server/usage/]`。目录是相对仓库根、以 `/` 结尾的目录，只从输入 `directories`（本 PR 改动所在、合并后仍存在的目录）里选；写不出目录就不记。
  - 已有记录（包括它的目录）一字不改；同一条只加一次本 PR。目录经验够 3 次也留在本段，不挪去任何段；前三段的条目不能挪进来，本段的条目也不能挪出去。不要把前三段已有的规则原样抄进本段。本段不限字数，前面说的全文上限不含本段；哪些条目留在本段由程序按次数决定，不要自己删减。
  - 次数不够靠前的目录经验已由程序移进历史，全部列在输入 `directory_history`（编号、规则、适用）里。新开目录经验之前先逐条对照它：本 PR 的问题就是其中某一条说的那件事时，不要新开条目，也不要把它写回 lessons_markdown，只在输出 `history_hits` 里报 `id`（那条的编号）、`url`（证据链接，要求同上）、`directories`（发生的目录，要求同上），由程序给原条目加次数。一条都没踩到就输出空列表。报告「本次计次与转正」一节同样写明报了哪几条。'''


# Only with a length limit (GitHub#600); with 0 the placeholder renders to nothing.
RULE_LIMIT = (' 升档有字数上限：要挪段的条目「规则」「适用」「为什么」三栏合计（不算「- 规则：」这类前缀，'
              '一个汉字算 1）不超过 ${RULE_MAX_CHARS} 字符；超了程序会把它留在 `## 观察中`、在报告末尾点名，'
              '等人压缩或调高上限后再补升。可以把「为什么」改写短让它达标（「规则」「适用」照旧一字不能改）。'
              '挪段最后由程序按这条规则摆放；报告里说某条转正之前先数一下字数。')


def render_instruction(template, mode, directories=False, max_chars=0, report_folder=REPORT_DIR_DEFAULT):
    rules = DIRECTORY_RULES if directories else ''
    limit = RULE_LIMIT.replace('${RULE_MAX_CHARS}', str(max_chars)) if max_chars else ''
    return (template.replace('${PROMOTION_TARGET}', '硬规则' if mode == 'auto' else '待确认')
            .replace('${RULE_LIMIT}', limit)
            .replace('${DIRECTORY_LESSONS}', rules)
            .replace('${REPORT_DIR}', report_folder))


def _tail(text):
    return text[-OUTPUT_TAIL:].strip()


def run_project_command(cmd, checkout, *, number, report_path, lessons_path, history_path):
    """Run POST_RETROSPECTIVE_PROJECT_CMD in the publish checkout; return its output tail.

    Raises RuntimeError when it fails, times out, rewrites the validated report /
    lessons, or commits on its own — what gets pushed must be what was checked. `history_path`:
    the lessons history when this run checked it too, None (目录经验 off) = not looked at."""
    def snapshot():
        return {p: (checkout / p).read_bytes() if (checkout / p).exists() else None
                for p in (report_path, lessons_path, history_path) if p}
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
        raise RuntimeError('project command changed the validated report or lessons file; refusing to publish')
    return _tail(output)


def baseline(text):
    """The lessons the model will rewrite. A missing file starts empty; an old-format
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


def read_history_file(path):
    """The history file's text, None when there is none. Anything that is there but cannot be
    read as a file is NotReady: taking it for "no history" would drop every entry in it."""
    if not os.path.lexists(path):
        return None
    try:
        if path.is_symlink():
            raise OSError('is a symbolic link')
        return path.read_text()
    except (OSError, UnicodeDecodeError) as error:
        raise NotReady(f'cannot read {path.name}: {error}')


def instruction_nodes(checkout):
    """Directories (no trailing slash, '' = root) with a tracked AGENTS.md or CLAUDE.md."""
    listed = command(['git', 'ls-files', '-z', '--', ':(glob)**/AGENTS.md', ':(glob)**/CLAUDE.md'], checkout)
    return {path.rpartition('/')[0] for path in listed.split('\0') if path}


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
    ref = f'origin/{base}'
    report_folder = report_dir()
    report_file = report_path(number, report_folder)
    # Remote report is the durable completion marker, including crash after push. The same
    # check as the directory-lessons classification (remote_report: fetch, resolve the branch,
    # read the tree); any of them failing is "cannot tell", which waits without using an attempt.
    exists = remote_report(project, base, number, [])
    if exists is None:
        raise NotReady(f'cannot read {ref} (fetch, branch or tree read failed) to see whether '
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
            history_file = lessons_file.with_name(lessons_format.HISTORY_NAME)
            history_path = str(history_file.relative_to(checkout))
            # Before the paid model call, like the lessons check below.
            target = checked_report_target(checkout, report_file)
            # Before the paid model call: an old-format file can't be judged.
            old_lessons = baseline(lessons_file.read_text() if lessons_file.exists() else None)
            templates = {p.name: p.read_text() for p in (root / 'prompts').glob('*.template.md')
                         if p.name != 'retrospective.template.md'}
            mode = promotion_mode()
            max_chars = rule_max_chars()
            if directories:
                # The runner opens the section, so a model adding it is still rejected.
                old_lessons = lessons_format.with_directory_section(old_lessons)
                shown, reattach = old_lessons, None
                old_history = read_history_file(history_file)
                try:
                    history, _ = lessons_format.read_history(old_lessons, old_history)
                except lessons_format.LessonsError as error:
                    raise NotReady(f'the directory lessons cannot be read: {error}')
                nodes = instruction_nodes(checkout)
            else:
                # Not shown at all, put back unchanged, and checked byte for byte.
                shown, reattach = lessons_format.detach_directory_section(old_lessons)
                history = ()
            instruction = render_instruction((root / 'prompts/retrospective.template.md').read_text(),
                                             mode, directories, max_chars, report_folder)
            # The held-over-limit line is the program's own (GitHub#600): never shown.
            shown = lessons_format.strip_held(shown)
            payload = {'evidence': evidence, 'templates': templates, 'lessons_markdown': shown}
            if directories:
                payload['directories'] = changed_directories(changed_files(repo, number), checkout)
                # All of them, never a selection: one left out could not be counted again.
                payload['directory_history'] = [{'id': e.id, 'rule': e.rule, 'applies': e.applies}
                                                for e in history]
            payload = json.dumps(payload, ensure_ascii=False)
            schema = {'type': 'object', 'properties': {
                'report_markdown': {'type': 'string'}, 'lessons_markdown': {'type': 'string'}},
                'required': ['report_markdown', 'lessons_markdown'], 'additionalProperties': False}
            if directories:
                schema['properties']['history_hits'] = {'type': 'array', 'items': {
                    'type': 'object', 'properties': {
                        'id': {'type': 'integer'}, 'url': {'type': 'string'},
                        'directories': {'type': 'array', 'items': {'type': 'string'}}},
                    'required': ['id', 'url', 'directories'], 'additionalProperties': False}}
                schema['required'].append('history_hits')
            output = command(['claude', '-p', '--safe-mode', '--tools', '',
                              '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
                              '--model', os.environ['RETROSPECTIVE_MODEL'], '--output-format', 'json',
                              '--json-schema', json.dumps(schema), '--system-prompt', instruction],
                             cwd=folder, stdin=payload, timeout=1800)
            response = json.loads(output)
            if response.get('is_error'):
                raise ValueError('retrospective model returned an error')
            placed = {}
            report, lessons = accept(old_lessons, response['structured_output'], number=number,
                                     source=f'https://github.com/{repo}/pull/{number}',
                                     evidence=evidence, mode=mode, repo_root=checkout,
                                     directories=directories, reattach=reattach,
                                     max_chars=max_chars, summary=placed, history=history)
            new_history = None   # None = leave the history file as it is
            if directories:
                try:
                    lessons, new_history, moved = lessons_format.settle(
                        old_lessons, lessons, old_history, response['structured_output']['history_hits'],
                        pr=number, evidence_urls=lessons_format.evidence_urls(evidence),
                        repo_root=checkout, nodes=nodes)
                except lessons_format.LessonsError as error:
                    raise ValueError(f'lessons rejected: {error}')
                if new_history == old_history:
                    new_history = None
                note = lessons_format.history_markdown(moved)
                if note:
                    report = report.rstrip('\n') + '\n\n' + note
                if lessons_format.history_log(moved):
                    print(f'{utcnow()} [{repo}] retrospective PR #{number} '
                          f'{lessons_format.history_log(moved)}', flush=True)
            if lessons_format.summary_log(placed):
                print(f'{utcnow()} [{repo}] retrospective PR #{number} '
                      f'{lessons_format.summary_log(placed)}', flush=True)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(report.rstrip() + '\n')
            lessons_file.parent.mkdir(parents=True, exist_ok=True)
            lessons_file.write_text(lessons.rstrip() + '\n')
            if new_history is not None:
                history_file.write_text(new_history.rstrip() + '\n')
            project_cmd = os.environ.get('POST_RETROSPECTIVE_PROJECT_CMD', '').strip()
            if project_cmd:
                output = run_project_command(project_cmd, checkout, number=number,
                                             report_path=report_file, lessons_path=lessons_path,
                                             history_path=history_path if directories else None)
                print(f'{utcnow()} [{repo}] retrospective PR #{number} project command ok'
                      + (f': {output}' if output else ''), flush=True)
                # Everything it changed or created goes into the same commit, except what
                # the repository's ignore rules exclude (decided on #152).
                command(['git', 'add', '-A', '--', '.'], checkout)
            command(['git', 'add', '--', report_file, lessons_path]
                    + ([history_path] if new_history is not None else []), checkout)
            command(['git', 'commit', '-m', f'docs: learn from {repo}#{number}'], checkout)
            # Push is fast-forward only. Concurrent changes/conflicts remain pending.
            command(['git', 'push', 'origin', f'HEAD:{base}'], checkout)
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


def remote_report(project, base, number, fetched):
    """True / False whether origin/<base> has this PR's report (report_on_ref); None when git can't tell
    (fetch failed, the branch can't be resolved, the tree can't be read)."""
    if not fetched:
        try:
            command(['git', 'fetch', 'origin'], project)
        except Exception:
            return None
        fetched.append(True)
    ref = f'origin/{base}'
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
