"""Directory lessons: one file per directory, the top five shown in its AGENTS.md (GitHub#927).

`Ranking`, `Section` and `Home` check the text rules on fixed input. Everything else runs the
real entry in the sandbox of tests/retrospective_cutoff_test.py; the model stand-in reports
the hits and new lessons a case puts into `plan.json`.

Run by tests/retrospective-directory-history.test.sh.
"""
import json
import os
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import retrospective_cutoff_test as base  # noqa: E402
from retrospective_cutoff_test import LESSONS, NEW, U, rl  # noqa: E402

PROMPTS = LESSONS.rpartition('/')[0]
HISTORY = f'{PROMPTS}/lessons-history.md'
APP = 'src/app/'

MODEL = r'''#!/usr/bin/env python3
import json, os, sys
d = os.environ['FAKE_DIR']
args, payload = sys.argv[1:], json.loads(sys.stdin.read())
n = len([p for p in os.listdir(d) if p.startswith('model-')]) + 1
json.dump({'instruction': args[args.index('--system-prompt') + 1], 'input': payload,
           'schema': json.loads(args[args.index('--json-schema') + 1])},
          open(os.path.join(d, f'model-{n}.json'), 'w'), ensure_ascii=False)
plan = json.load(open(os.path.join(d, 'plan.json')))
url = payload['evidence']['conversation'][0]['html_url']
text = payload['lessons_markdown']
if plan.get('watch'):   # a new entry in 观察中 takes the next id before any directory lesson does
    pr = payload['evidence']['pr']['html_url'].rsplit('/', 1)[1]
    text = text.replace(f'next-id: {plan["watch"]} ', f'next-id: {plan["watch"] + 1} ').rstrip('\n')
    text += f'\n\n### L{plan["watch"]}\n- 规则：流程规则\n- Seen 1×: #{pr} {url}\n'
output = {'report_markdown': f'# 复盘\n\n来源：{payload["evidence"]["pr"]["html_url"]}\n\n' + '内容。' * 40,
          'lessons_markdown': text}
if 'directory_lessons' in payload:
    output['directory_hits'] = [{'id': h['id'], 'url': h.get('url', url), 'directories': h['dirs']}
                                for h in plan['hits']]
    output['new_directory_lessons'] = [
        {'rule': x['rule'], 'applies': x.get('applies', ''), 'why': x.get('why', ''), 'example': '',
         'url': x.get('url', url), 'directories': x['dirs']} for x in plan['new']]
print(json.dumps({'is_error': False, 'structured_output': output}))
'''


def block(n, prs, where=APP, rule=None, why=None):
    """A directory entry seen in `prs`; `where` is one directory for all, or one per PR ('' = none)."""
    where = [where] * len(prs) if isinstance(where, str) else where
    seen = ' · '.join(f'#{p} {U}/pull/{p}#x' + (f' [{d}]' if d else '') for p, d in zip(prs, where))
    return (f'### L{n}\n- 规则：{rule or f"规则 {n}"}\n- 适用：场景 {n}\n'
            + (f'- 为什么：{why}\n' if why else '') + f'- Seen {len(prs)}×: {seen}')


def lessons(next_id, blocks=None, preamble='说明。'):
    """blocks=None: no 目录经验 section (today's shape); a list: the older shape."""
    head = f'# 项目复盘经验\n\n{preamble}\n\n<!-- next-id: {next_id} -->\n\n## 硬规则\n\n## 待确认\n\n## 观察中\n'
    return head + ('\n## 目录经验\n' + ''.join(f'\n{b}\n' for b in blocks) if blocks is not None else '')


def older(blocks):
    return '# 历史\n\n人写的说明。\n\n## 目录经验\n' + ''.join(f'\n{b}\n' for b in blocks)


def store(directory):
    return f'{PROMPTS}/{rl.store_file(directory)}'


def stored(directory, blocks):
    return rl.store_head(directory) + ''.join(f'\n{b}\n' for b in blocks)


def shown(text):
    """The ids the program's section lists, in order; None when the file or the section is missing."""
    if text is None or (at := rl.find_section(text)) is None:
        return None
    return [int(x) for x in re.findall(r'^- \*\*L(\d+)\*\*', '\n'.join(text.split('\n')[at[0]:at[1]]), re.M)]


class Ranking(unittest.TestCase):
    def taken(self, blocks, nodes):
        top = rl.top_entries(rl.parse(lessons(1000, blocks)).entries, nodes)
        return {n: [i for i, _, _ in rows] for n, rows in top.items()}

    def test_次数按不同PR向上汇总_同数按最近PR再按编号(self):
        blocks = [block(1, [10, 11], ['a/x/', 'a/y/']), block(2, [12, 13], 'b/'), block(3, [9, 13], 'b/'),
                  # PR 20 hit two subdirectories: once in a/ and once in the root, not twice.
                  block(4, [20], 'a/x/ · a/y/'), block(5, [20], 'a/'), block(6, [1, 2, 3], 'b/')]
        self.assertEqual(self.taken(blocks, {'', 'a', 'a/x', 'a/y', 'b'}),
                         {'': [6, 2, 3, 1, 4], 'a': [5]})

    def test_上层取走的下层不再取_兄弟目录互不排除(self):
        top = [block(n, [1, 2, 3, 4], 'c/') for n in range(1, 6)]
        shared = block(6, [5, 6], ['a/x/', 'a/y/'])
        a_level = [block(n, [7, 8, 9], 'a/') for n in range(7, 12)]
        self.assertEqual(self.taken(top + [shared] + a_level, {'a', 'a/x', 'a/y', 'c'}),
                         {'': [1, 2, 3, 4, 5], 'a': [7, 8, 9, 10, 11], 'a/x': [6], 'a/y': [6]})

    def test_显示的次数是本目录及以下的_没写目录的算到根(self):
        top = rl.top_entries(rl.parse(lessons(9, [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]
                                              + [block(6, [4, 8], ['a/gone/', 'b/'])])).entries, {'a'})
        self.assertEqual(top['a'], [(6, 1, 4)])
        self.assertEqual(self.taken([block(8, [6], '')], {'a'}), {'': [8]})


class Home(unittest.TestCase):
    def home(self, prs, where):
        return rl.home_of(rl.parse(lessons(9, [block(1, prs, where)])).entries[0])

    def test_放在所有目录的共同上层(self):
        for where, home in ((['a/b/'], 'a/b'), (['a/b/ · a/c/'], 'a'), (['a/b/', 'a/b/c/'], 'a/b'),
                            (['ab/', 'a/'], ''), (['a/b/', ''], ''), ([''], '')):
            self.assertEqual(self.home(list(range(1, len(where) + 1)), where), home, where)

    def test_手写的越界目录只会落在根那份(self):
        for bad in ('../../etc/', '/etc/', 'a/../../b/', '.git/hooks/', 'a//b/', 'a\\b/'):
            self.assertIn(self.home([1], [bad]), ('', 'etc'), bad)   # a leading / is only dropped
            self.assertNotIn('..', rl.store_file(self.home([1], [bad])))


class Section(unittest.TestCase):
    INSIDE = ['## 新', '', '- 一条']

    def put(self, text, inside=None):
        return rl.with_section(text, self.INSIDE if inside is None else inside)

    def test_没有标记加在末尾_原文逐字节是开头_再写一次不变(self):
        for text in ('# 标题\n', '# 标题', '# 标题\n\n', '# 标题\r\n\r\n正文\r\n', '# 标题\n\n```\n没关的代码块\n'):
            with self.subTest(text=text):
                once = self.put(text)
                self.assertTrue(once.startswith(text))
                self.assertEqual(once.count('- 一条'), 1)
                self.assertEqual(self.put(once), once)
                self.assertEqual('\r\n' in text, '- 一条\r\n' in once)

    def test_有标记原地更新_前后逐字节不变_标记不在中间也行(self):
        before, after = '# 标题\n\n前\n', '\n后面 <!-- 注释 -->\n没有结尾换行'
        text = f'{before}{rl.BEGIN}\n旧\n{rl.END}{after}'
        self.assertEqual(self.put(text), f'{before}{rl.BEGIN}\n' + '\n'.join(self.INSIDE) + f'\n{rl.END}{after}')
        self.assertEqual(self.put(text, []), f'{before}{rl.BEGIN}\n{rl.END}{after}')
        self.assertEqual(self.put(f'{rl.BEGIN}\n{rl.END}'), f'{rl.BEGIN}\n' + '\n'.join(self.INSIDE) + f'\n{rl.END}')

    def test_代码块里和行中间的标记不算(self):
        text = f'# 标题\n\n~~~~md\n```\n{rl.BEGIN}\n~~~\n<!-- pitfalls:begin x -->\n~~~~\n\n说明 `{rl.BEGIN}`\n'
        self.assertIsNone(rl.find_section(text))
        self.assertTrue(self.put(text).startswith(text))
        self.assertEqual(self.put(self.put(text)), self.put(text))

    def test_没东西可列又没有标记_不动(self):
        self.assertEqual(self.put('# 标题', []), '# 标题')

    def test_标记不成对或重复报错(self):
        pair = f'{rl.BEGIN}\n{rl.END}\n'
        for text in (rl.BEGIN, rl.END, f'{rl.END}\n{rl.BEGIN}', pair + pair, f'{rl.BEGIN}\n{pair}',
                     f'{rl.BEGIN} 多余的字\n{rl.END}'):
            with self.subTest(text=text), self.assertRaises(rl.LessonsError):
                rl.find_section(text)
        self.assertEqual(rl.find_section(pair), (0, 1))


class Book(base.Sandbox):
    def setUp(self):
        super().setUp()
        (self.bin / 'claude').write_text(MODEL)
        self.n = 500

    def seed(self, text, files=None, links=None):
        """Base branch = lessons.md `text`, src/app/main.py, `files` {path: text} and `links`; nothing else."""
        self.git('fetch', '-q', 'origin', cwd=self.project)
        self.git('reset', '-q', '--hard', 'origin/main', cwd=self.project)
        self.git('rm', '-rqf', '.', cwd=self.project)
        for name, body in (files or {}).items():
            (self.project / name).parent.mkdir(parents=True, exist_ok=True)
            (self.project / name).write_bytes(body.encode())
        for name, to in (links or {}).items():
            (self.project / name).parent.mkdir(parents=True, exist_ok=True)
            (self.project / name).symlink_to(to)
        self.publish(text)

    def change(self, files):
        """A human's commit on top of what the last round pushed; None deletes."""
        self.git('fetch', '-q', 'origin', cwd=self.project)
        self.git('reset', '-q', '--hard', 'origin/main', cwd=self.project)
        for name, body in files.items():
            if body is None:
                self.git('rm', '-rq', name, cwd=self.project)
            else:
                (self.project / name).parent.mkdir(parents=True, exist_ok=True)
                (self.project / name).write_text(body)
        self.git('add', '-A', cwd=self.project)
        self.git('commit', '-qm', 'human', cwd=self.project)
        self.git('push', '-q', 'origin', 'HEAD:main', cwd=self.project)

    def round(self, hits=(), new=(), expect='done', job=None, watch=None):
        n = job or self.n
        self.n = max(self.n, n) + 1
        self.prs[str(n)] = NEW
        if job:   # the same job, its state kept; only its hour has passed
            (self.queue / f'pr-{n}.json').write_text(json.dumps({**self.read_job(n), 'retry_after': 0}) + '\n')
        else:
            self.job(n, NEW)
        (self.fake / 'plan.json').write_text(json.dumps({'hits': list(hits), 'new': list(new), 'watch': watch}))
        self.assertEqual(self.run_round(), 0, self.out)
        result = self.read_job(n)
        self.assertEqual(result['status'], expect, self.out)
        return n, result

    def tree(self):
        """{path: text} of the base branch, reports left out."""
        names = self.git('--git-dir', str(self.origin), 'ls-tree', '-r', '--name-only', '-z', 'main').split('\0')
        return {p: self.on_origin(p) for p in names if p and not p.startswith('docs/retrospectives/')}

    def sections(self):
        return {p: shown(t) for p, t in self.tree().items() if p.endswith(('AGENTS.md', 'CLAUDE.md'))}

    def commits(self):
        return int(self.git('--git-dir', str(self.origin), 'rev-list', '--count', 'main'))

    def report(self, n):
        return self.on_origin(f'docs/retrospectives/pr-{n}.md')

    def url(self, n):
        return f'{U}/pull/{n}#issuecomment-{n}00'

    def waits(self, needle, **kw):
        """One round that must stop before the model, cost no attempt and change nothing."""
        before, calls = self.tree(), len(self.model_calls())
        n, job = self.round(expect='pending', **kw)
        self.assertIn(needle, job['error'])
        self.assertEqual((job['attempts'], len(self.model_calls()), self.tree()), (0, calls, before))
        return n   # the job stays, not due for an hour; `round(job=n)` runs this very one again


class Storing(Book):
    def test_旧段和历史文件一起搬进各目录_原文不变_同一个提交_再跑一次不动(self):
        blocks = {1: block(1, [1, 2], ['src/app/', 'src/lib/'], why='写 `\\^1`'), 2: block(2, [3], 'src/app/'),
                  3: block(3, [4], ''), 4: block(4, [5], 'gone/deep/'), 5: block(5, [6], 'src/app/ · tools/')}
        self.seed(lessons(6, [blocks[2], blocks[1], blocks[4]]),
                  {HISTORY: older([blocks[5], blocks[3]]), 'src/lib/x': 'x\n', 'tools/x': 'x\n'})
        before = self.commits()
        n, _ = self.round()
        tree = self.tree()
        self.assertEqual({p: t for p, t in tree.items() if p.startswith(PROMPTS)},
                         {LESSONS: lessons(6), store(''): stored('', [blocks[3], blocks[5]]),
                          store('src'): stored('src', [blocks[1]]), store('src/app'): stored('src/app', [blocks[2]]),
                          store('gone/deep'): stored('gone/deep', [blocks[4]])})
        self.assertEqual(self.commits(), before + 1)
        self.assertNotIn('程序附注：目录经验', self.report(n))
        self.assertIn(f'-{HISTORY}', self.out)
        self.round()
        self.assertEqual(self.tree(), tree)
        self.assertIn('files changed: none', self.out)

    def test_踩到旧的加次数_搬到共同上层_新开的由程序编号(self):
        old = [block(1, [1]), block(2, [2])]
        self.seed(lessons(3), {store('src/app'): stored('src/app', old), 'src/lib/x': 'x\n'})
        n, _ = self.round(hits=[{'id': 2, 'dirs': ['src/lib/']}], watch=3,
                          new=[{'rule': '新的 `a b`', 'applies': '甲', 'why': '乙', 'dirs': [APP]}])
        self.assertEqual(self.model_calls()[0]['input']['directory_lessons'],
                         [{'id': i, 'rule': f'规则 {i}', 'applies': f'场景 {i}'} for i in (1, 2)])
        self.assertEqual(len(self.model_calls()), 1)
        tree, at = self.tree(), f'#{n} {self.url(n)}'
        fresh = f'### L4\n- 规则：新的 `a b`\n- 适用：甲\n- 为什么：乙\n- Seen 1×: {at} [{APP}]'
        self.assertEqual(tree[store('src/app')], stored('src/app', [old[0], fresh]))
        self.assertEqual(tree[store('src')], stored('src', [
            f'{old[1].replace("Seen 1×", "Seen 2×")} · {at} [src/lib/]']))
        self.assertIn('next-id: 5 ', tree[LESSONS])
        self.assertIn('### L3\n- 规则：流程规则', tree[LESSONS])
        self.assertIn(f'- L2：现在共 2 次，证据 {self.url(n)}，目录 `src/lib/`', self.report(n))
        self.assertIn(f'- L4：新开，证据 {self.url(n)}，目录 `{APP}`', self.report(n))
        self.assertIn('counted L2 L4', self.out)

    def test_一字不差的新经验并回原编号_同时上报也只加一次_目录合并_不占编号(self):
        old = [block(1, [50], rule='写 `\\^L` 匹配换页')]
        self.seed(lessons(2), {store('src/app'): stored('src/app', old)})
        n, _ = self.round(hits=[{'id': 1, 'dirs': [APP]}, {'id': 1, 'dirs': [APP, 'src/']}],
                          new=[{'rule': '写  `\\^L` 匹配换页', 'applies': '场景 1', 'dirs': [APP]}])
        once = f'{old[0].replace("Seen 1×", "Seen 2×")} · #{n} {self.url(n)} [{APP} · src/]'
        tree = self.tree()
        self.assertEqual((tree[LESSONS], tree[store('src')]), (lessons(2), stored('src', [once])))
        self.assertNotIn(store('src/app'), tree)
        # The same PR again (its report was removed): counted once, nothing moves.
        self.change({f'docs/retrospectives/pr-{n}.md': None})
        self.job(n, NEW)
        self.round(hits=[{'id': 1, 'dirs': [APP]}], job=n)
        self.assertIsNotNone(self.report(n))
        self.assertEqual(self.tree(), tree)

    def test_不合规的输出整份作废_合规的写入(self):
        self.seed(lessons(3), {store('src/app'): stored('src/app', [block(1, [1]), block(2, [2])])})
        before, commits = self.tree(), self.commits()
        good = {'rule': '好的', 'dirs': [APP]}
        cases = [('hit_id', {'hits': [{'id': 99, 'dirs': [APP]}]}),
                 ('seen_url', {'hits': [{'id': 1, 'dirs': [APP], 'url': f'{U}/pull/1'}]}),
                 ('dir_valid', {'hits': [{'id': 1, 'dirs': ['src/none/']}]}),
                 ('dir_required', {'hits': [{'id': 1, 'dirs': []}]}),
                 ('seen_url', {'new': [good | {'url': f'{U}/pull/1'}]}),
                 ('dir_valid', {'new': [good | {'dirs': ['../']}]}), ('dir_required', {'new': [good | {'dirs': []}]}),
                 ('new_text', {'new': [good | {'rule': '两\n行'}]}), ('new_text', {'new': [good | {'rule': ' '}]}),
                 ('new_text', {'new': [good | {'why': f'跳出 {rl.END}'}]}),
                 ('new_text', {'new': [good | {'applies': '没关的 <!-- 注释'}]}),
                 ('backslash', {'new': [good | {'rule': '写 `\\\\^L`'}]})]
        for name, plan in cases:
            with self.subTest(name=name, plan=plan):
                n, job = self.round(expect='pending', hits=[{'id': 2, 'dirs': [APP]}, *plan.get('hits', [])],
                                    new=plan.get('new', []))
                self.assertIn(f'[{name}]', job['error'])
                self.assertEqual((job['attempts'], self.tree(), self.commits()), (1, before, commits))
                (self.queue / f'pr-{n}.json').unlink()
        self.round(hits=[{'id': 2, 'dirs': [APP]}], new=[good])
        text = self.tree()[store('src/app')]
        self.assertEqual((text.count('Seen 2×'), text.count('规则：好的')), (1, 1))


class Showing(Book):
    def test_只有根目录有说明文件_每个踩过坑的子目录都新建自己的前5条(self):
        root = [block(n, [1, 2, 3, n + 10], 'one/') for n in range(1, 6)]
        one = [block(n, list(range(20, 32 - n)), 'one/') for n in range(6, 12)]    # L6 six times … L11 once
        two = [block(12, [40], 'two/'), block(13, [41], 'two/deep/')]
        three = [block(14, [42], 'three/')]
        code = {f'{d}/x': 'x\n' for d in ('one', 'two/deep', 'three', 'quiet')}
        self.seed(lessons(15), code | {'AGENTS.md': '# 项目\n\n人写的。', store(''): stored('', root + one + two + three)})
        self.round()
        tree = self.tree()
        self.assertEqual(self.sections(), {'AGENTS.md': [6, 7, 8, 5, 4], 'one/AGENTS.md': [3, 2, 1, 9, 10],
                                           'two/AGENTS.md': [13, 12], 'three/AGENTS.md': [14]})
        self.assertTrue(tree['AGENTS.md'].startswith('# 项目\n\n人写的。\n\n' + rl.BEGIN))
        self.assertIn('改下面这些目录前，先看它们自己的说明文件：`one/`、`three/`、`two/`\n', tree['AGENTS.md'])
        self.assertEqual(tree['three/AGENTS.md'], '\n'.join([
            '# `three/`', '', rl.BEGIN, '## 踩坑 Top 5', '',
            '> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。'
            f'全文按目录存放在 `{PROMPTS}/lessons/`。', '', '- **L14**（踩过 1 次，最近 PR 42）规则 14', rl.END, '']))
        self.round()
        self.assertEqual(self.tree(), tree)
        # L11 is hit twice more: it gets into the five of one/, and L10, which it pushes out, is not lost.
        for _ in range(2):
            self.round(hits=[{'id': 11, 'dirs': ['one/']}])
        self.assertEqual(self.sections()['one/AGENTS.md'], [3, 2, 1, 11, 9])
        self.assertIn(one[4], self.tree()[store('one')])

    def test_已有的说明文件_只动自动段_只有CLAUDE写CLAUDE_两份都有写AGENTS(self):
        top = [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]
        rest = [block(6, [4], 'a/'), block(7, [5], 'b/'), block(8, [6], 'c/')]
        a = f'# a\r\n\r\n```\n{rl.BEGIN}\n```\r\n尾巴没有换行'
        b = f'# b\n\n{rl.BEGIN}\n旧的\n{rl.END}\n\n后面人写的\n'
        self.seed(lessons(9, top + rest), {'AGENTS.md': '# r\n', 'z/x': 'x\n', 'a/AGENTS.md': a, 'b/CLAUDE.md': b,
                                           'c/AGENTS.md': '# c\n', 'c/CLAUDE.md': f'# c2\n{rl.BEGIN}\n旧\n{rl.END}\n'})
        self.round()
        raw = self.git('--git-dir', str(self.origin), 'cat-file', 'blob', 'main:a/AGENTS.md')
        self.assertEqual(self.sections(), {'AGENTS.md': [1, 2, 3, 4, 5], 'a/AGENTS.md': [6], 'b/CLAUDE.md': [7],
                                           'c/AGENTS.md': [8], 'c/CLAUDE.md': []})
        self.assertIn('尾巴没有换行', raw)
        after = self.tree()
        self.assertTrue(after['b/CLAUDE.md'].startswith(f'# b\n\n{rl.BEGIN}\n## 踩坑'))
        self.assertTrue(after['b/CLAUDE.md'].endswith(f'规则 7\n{rl.END}\n\n后面人写的\n'))
        self.assertEqual(after['c/CLAUDE.md'], f'# c2\n{rl.BEGIN}\n{rl.END}\n')

    def test_不新建的目录_经验算到上一层(self):
        top = [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]
        rest = [block(6, [4], 'web/public/img/'), block(7, [5], 'web/.cache/'), block(8, [6], 'web/gone/'),
                block(9, [7], 'web/built/'), block(10, [8], 'web/static/')]
        files = {f'{d}/x': 'x\n' for d in ('z', 'web/public/img', 'web/.cache', 'web/static', 'idle')}
        self.seed(lessons(11, top + rest), files | {'.gitignore': 'web/built/AGENTS.md\n', 'web/built/x': 'x\n',
                                                    'web/static/AGENTS.md': '# 会原样发布\n'})
        self.round()
        self.assertEqual(self.sections(), {'AGENTS.md': [1, 2, 3, 4, 5], 'web/AGENTS.md': [10, 9, 8, 7, 6],
                                           'web/static/AGENTS.md': None})

    def test_自动建的文件不再需要就删_人加过字的留下(self):
        top = [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]
        self.seed(lessons(8, top + [block(6, [4], 'a/'), block(7, [5], 'b/')]),
                  {'z/x': 'x\n', 'a/x': 'x\n', 'b/x': 'x\n', 'c/x': 'x\n'})
        self.round()
        self.assertEqual(self.sections(), {'AGENTS.md': [1, 2, 3, 4, 5], 'a/AGENTS.md': [6], 'b/AGENTS.md': [7]})
        # The code of a/ goes away: the generated file alone does not keep the directory alive.
        self.change({'a/x': None, 'b/AGENTS.md': self.tree()['b/AGENTS.md'] + '\n人加的一行\n'})
        self.round()
        self.assertEqual(self.sections(), {'AGENTS.md': [1, 2, 3, 4, 5], 'b/AGENTS.md': [7]})
        # L7 reaches the root's five: b/ has nothing left to show, the human's line stays.
        for _ in range(3):
            self.round(hits=[{'id': 7, 'dirs': ['b/']}])
        self.assertEqual(self.sections(), {'AGENTS.md': [7, 1, 2, 3, 4], 'b/AGENTS.md': [], 'z/AGENTS.md': [5]})
        self.assertEqual(self.tree()['b/AGENTS.md'], f'# `b/`\n\n{rl.BEGIN}\n{rl.END}\n\n人加的一行\n')

    def test_链接写到它指向的仓库内文件_被别的目录占用的算到上层(self):
        top = [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]
        self.seed(lessons(9, top + [block(6, [4], 'a/'), block(7, [5], 'b/')]),
                  {'AGENTS.md': '# r\n', 'z/x': 'x\n', 'docs/a.md': '# a\n', 'b/x': 'x\n'},
                  {'CLAUDE.md': 'AGENTS.md', 'a/AGENTS.md': '../docs/a.md', 'b/AGENTS.md': '../AGENTS.md'})
        self.round()
        self.assertEqual(shown(self.on_origin('AGENTS.md')), [1, 2, 3, 4, 5])
        self.assertEqual(shown(self.on_origin('docs/a.md')), [6])
        modes = self.git('--git-dir', str(self.origin), 'ls-tree', '-r', 'main', '--', 'CLAUDE.md', 'a', 'b/AGENTS.md')
        self.assertEqual([line.split()[0] for line in modes.splitlines()], ['120000'] * 3)
        self.assertIn('规则 7', self.on_origin(store('b')))


    # Each folder below is at the top: under a shared parent, one folder turned away would make the
    # parent show the lessons of all of them and hide what happens to the others.
    TOP = [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]

    def test_链接指向公开目录_或被公开目录链接_都不写_算到上层(self):
        rest = [block(n, [n], f'{d}/') for n, d in ((6, 'out'), (7, 'served'), (8, 'dir'), (9, 'ok'))]
        old = f'# 旧\n{rl.BEGIN}\n旧段\n{rl.END}\n'
        self.seed(lessons(10, self.TOP + rest),
                  {'z/x': 'x\n', 'web/public/out.md': '# 公开\n', 'served/AGENTS.md': '# 被链接\n', 'dir/x': 'x\n',
                   'docs/ok.md': '# 正常\n', 'web/public/AGENTS.md': old, 'idle/AGENTS.md': old},
                  {'out/AGENTS.md': '../web/public/out.md', 'ok/AGENTS.md': '../docs/ok.md',
                   'web/static/a.md': '../../served/AGENTS.md', 'web/static/dir': '../../dir'})
        before = self.tree()
        self.round()
        tree = self.tree()
        self.assertEqual((shown(tree['AGENTS.md']), shown(tree['docs/ok.md'])), ([1, 2, 3, 4, 5], [9]))
        for path in ('web/public/out.md', 'web/public/AGENTS.md', 'served/AGENTS.md'):
            self.assertEqual(tree[path], before[path], path)
        self.assertNotIn('dir/AGENTS.md', tree)
        self.assertEqual(tree['idle/AGENTS.md'], f'# 旧\n{rl.BEGIN}\n{rl.END}\n')   # emptying does run elsewhere
        for n, d in ((6, 'out'), (7, 'served'), (8, 'dir')):   # not shown, but kept
            self.assertIn(rest[n - 6], tree[store(d)])

    def test_公开目录的链接指向还没建的说明文件_不建_别的照建(self):
        cases = {'straight': {'public/a.md': '../a/AGENTS.md'},
                 'link to a link': {'public/a.md': '../mid.md', 'mid.md': 'a/AGENTS.md'},
                 'by way of a folder': {'public/shared': '../shared', 'shared/a.md': '../a/AGENTS.md'},
                 'the published folder is a link': {'static': 'a'}}
        for name, links in cases.items():
            with self.subTest(name=name):
                self.seed(lessons(8, self.TOP + [block(6, [6], 'a/'), block(7, [7], 'ok/')]),
                          {f'{d}/x': 'x\n' for d in ('z', 'a', 'ok', 'shared')},
                          {**links, 'public/loop.md': 'loop.md'})   # leading nowhere: no reason to stop
                self.round()
                self.assertEqual(self.sections(), {'AGENTS.md': [1, 2, 3, 4, 5], 'ok/AGENTS.md': [7]})
                self.assertIn('规则 6', self.on_origin(store('a')))

    def test_公开链接绕出仓库又指回项目_更新到新提交后也读不到_无关的位置不受影响(self):
        out = self.project.parent
        (out / 'alias').symlink_to(self.project)
        (out / 'media/pics').mkdir(parents=True)
        (out / 'media/logo.txt').write_text('logo\n')
        self.git('worktree', 'add', '-q', '--detach', str(out / 'other/tree'), cwd=self.project)
        cases = {'absolute': f'{self.project}/a/AGENTS.md', 'by way of a link outside': f'{out}/alias/a/AGENTS.md',
                 'relative, seen from the project': f'../../{self.project.name}/a/AGENTS.md',
                 'another worktree': f'{out}/other/tree/a/AGENTS.md', 'the folder': f'{self.project}/a',
                 # `via` is new in this commit: the project's own folder does not have it yet
                 'a link only the commit has': f'{self.project}/via/AGENTS.md'}
        for name, to in cases.items():
            for there in ({}, {'a/AGENTS.md': '# 人写的\n'}):
                with self.subTest(name=name, there=bool(there)):
                    self.seed(lessons(8, self.TOP + [block(6, [6], 'a/'), block(7, [7], 'ok/')]),
                              {**{f'{d}/x': 'x\n' for d in ('z', 'a', 'ok')}, **there},
                              {'public/a': to, 'public/logo.txt': f'{out}/media/logo.txt', 'public/pics': f'{out}/media/pics',
                               **({'via': 'a'} if '/via/' in to else {})})
                    if '/via/' in to:
                        (self.project / 'via').unlink()
                    self.round()
                    self.change({'touched': f'{name} {len(there)}\n'})   # the project moves on to what was pushed
                    self.git('checkout', '-q', '--detach', 'origin/main', cwd=out / 'other/tree')
                    link = self.project / 'public/a'
                    readable = [p.read_text() for p in ([link] if link.is_file() else link.glob('*.md'))]
                    self.assertEqual([t for t in readable if '规则 6' in t], [])
                    self.assertEqual(self.sections(), {'AGENTS.md': [1, 2, 3, 4, 5], 'ok/AGENTS.md': [7],
                                                       **dict.fromkeys(there)})
                    self.assertIn('规则 6', self.on_origin(store('a')))


class Waiting(Book):
    """What a human has to look at first: no model call, no attempt, nothing written."""
    def test_目录经验文件读不懂或编号冲突(self):
        one = stored('src/app', [block(1, [1])])
        cases = {'no heading': '# 没有标题\n', 'empty': '', 'stray text': stored('x', ['- 为什么：没有编号']),
                 'other section': one + '\n## 观察中\n', 'id not below next-id': stored('x', [block(9, [2])]),
                 'wrong count': stored('x', [block(2, [2]).replace('Seen 1×', 'Seen 3×')]),
                 'id in both': stored('x', [block(1, [2])])}
        for name, text in cases.items():
            for path in (store('x'), HISTORY):
                with self.subTest(name=name, path=path):
                    self.seed(lessons(3), {store('src/app'): one, path: text})
                    self.waits(path.rpartition('/')[2] if path == HISTORY else 'lessons/x/lessons.md')
        self.seed(lessons(3), {store('src/app'): one, store('x'): stored('x', [block(2, [2])])})
        self.round()
        self.assertEqual(len(self.model_calls()), 1)

    def test_经验文件或目录是链接(self):
        for path, to in ((HISTORY, '/nonexistent'), (f'{PROMPTS}/lessons', '/tmp'), (store('a'), '../lessons.md')):
            with self.subTest(path=path):
                self.seed(lessons(2), {}, {path: to})
                self.waits('symbolic link')

    def test_说明文件或忽略规则挡住_改好后同一任务继续(self):
        old = lessons(2, [block(1, [1])])
        cases = {'pitfalls marks': ({'src/AGENTS.md': f'# s\n{rl.BEGIN}\n'}, {}, {'src/AGENTS.md': '# s\n'}),
                 "project's own script": ({'src/AGENTS.md': '# s\n<!-- pitfalls:begin 由 x 生成 -->\n<!-- pitfalls:end -->\n'},
                                          {}, {'src/AGENTS.md': '# s\n'}),
                 'does not lead to a plain file': ({}, {'src/AGENTS.md': '/etc/hostname'}, {'src/AGENTS.md': None}),
                 'AGENTS.md is excluded by the ignore rules': ({'.gitignore': '/AGENTS.md\n'}, {}, {'.gitignore': ''}),
                 # Only the folder one existing lesson has to move into.
                 'lessons/src/app/lessons.md is excluded': ({'.gitignore': f'{PROMPTS}/lessons/src/\n'}, {},
                                                            {'.gitignore': ''}),
                 'public/a.md is published': ({'public/a.md': '# 公开\n'}, {'AGENTS.md': 'public/a.md'}, {'AGENTS.md': None})}
        # The root's file, there or not yet, and the store: what a link in a published folder leads to.
        for name, files, to in (('有根说明', {'AGENTS.md': '# r\n'}, '../AGENTS.md'), ('还没有根说明', {}, '../AGENTS.md'),
                                ('整个仓库_还没有根说明', {}, '..'), ('经验文件夹', {}, f'../{PROMPTS}/lessons'),
                                ('经验子目录', {}, f'../{PROMPTS}/lessons/src')):
            cases[name] = files, {'public/a': to}, {'public/a': None}
        for name, (files, links, fix) in cases.items():
            needle = 'is published as it is' if 'public/a' in links else name
            with self.subTest(name=name):
                self.seed(old, files, links)
                n = self.waits(needle)
                self.change(fix)
                self.round(job=n)
                self.assertEqual(shown(self.on_origin('AGENTS.md')), [1])
                self.assertIsNotNone(self.report(n))

    def test_公开链接通到仓库外说不清的地方_改好后同一任务继续(self):
        out = self.project.parent
        self.git('clone', '-q', str(self.origin), str(out / 'clone'), cwd=out)
        (out / 'copy/src').mkdir(parents=True)
        (out / 'copy/AGENTS.md').write_text('# 部署出来的一份\n')
        (out / 'media').mkdir()
        cases = {'not there': '/nonexistent/x.md', 'another clone': f'{out}/clone',
                 'a folder of a copy without git': f'{out}/copy/src'}
        for name, to in cases.items():
            with self.subTest(name=name):
                self.seed(lessons(2, [block(1, [1])]), {}, {'public/a': to, 'public/media': f'{out}/media'})
                n = self.waits('public/a is in a public / static folder and leads out of the repository')
                self.change({'public/a': None})
                self.round(job=n)
                self.assertEqual(shown(self.on_origin('AGENTS.md')), [1])

    def test_模型带出的新目录提交不了_只付一次钱_改好后同一任务继续(self):
        self.seed(lessons(1), {'.gitignore': f'{PROMPTS}/lessons/src/\n'})
        before = self.tree()
        new = [{'rule': '新的', 'dirs': [APP]}]
        n, job = self.round(new=new, expect='pending')
        self.assertIn('lessons/src/app/lessons.md is excluded', job['error'])
        self.assertEqual((job['attempts'], len(self.model_calls()), self.tree()), (0, 1, before))
        self.waits('lessons/src/app/lessons.md is excluded', job=n, new=new)
        self.change({'.gitignore': ''})
        self.round(job=n, new=new)
        self.assertEqual(len(self.model_calls()), 2)
        self.assertIn('规则：新的', self.on_origin(store('src/app')))

    def test_git查询连续失败_不耗次数_恢复后同一任务继续(self):
        real = (self.bin / 'git').read_text()
        for query in ('check-ignore', 'ls-files'):
            with self.subTest(query=query):
                self.seed(lessons(2, [block(1, [1])]))
                fault = f'[ "$1" = {query} ] && {{ echo "fatal: injected" >&2; exit 128; }}\n'
                (self.bin / 'git').write_text(real.replace('\n', '\n' + fault, 1))
                n = None
                for _ in range(4):   # more rounds than a job has attempts
                    n = self.waits(f'git {query} failed (128): fatal: injected', job=n)
                (self.bin / 'git').write_text(real)
                calls = len(self.model_calls())
                self.round(job=n)
                self.assertEqual(len(self.model_calls()), calls + 1)
                self.assertIsNotNone(self.report(n))
                self.assertEqual(self.sections(), {'AGENTS.md': [1]})


class ProjectCommand(Book):
    def test_复盘后命令改了经验文件或显示段所在的文件被拒_改别的照常(self):
        self.seed(lessons(2, [block(1, [1])]), {'AGENTS.md': '# r\n'})
        before = self.tree()
        for cmd in (f'echo x >> {store("src/app")}', 'echo x >> AGENTS.md', 'rm AGENTS.md',
                    f'mkdir -p {PROMPTS}/lessons/new && echo x > {store("new")}'):
            with self.subTest(cmd=cmd):
                self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='{cmd}'"]
                n, job = self.round(expect='pending')
                self.assertIn('changed the validated', job['error'])
                self.assertEqual(self.tree(), before)
                (self.queue / f'pr-{n}.json').unlink()
        for to in ('../AGENTS.md', f'{self.project}/AGENTS.md', '/nonexistent'):   # a new link publishes it
            with self.subTest(to=to):
                self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='mkdir public && ln -s {to} public/a'"]
                n, job = self.round(expect='pending')
                self.assertIn('after the project command: ', job['error'])
                self.assertEqual((job['attempts'], self.tree()), (1, before))
                (self.queue / f'pr-{n}.json').unlink()
        for cmd, needle in (('mkdir public && ln -s ../docs public/docs', 'docs/out is in a public'),
                            ('echo /AGENTS.md > .gitignore', None)):   # an old link becomes public; a tracked file stays
            with self.subTest(cmd=cmd):
                self.seed(lessons(2, [block(1, [1])]), {'AGENTS.md': '# r\n'}, {'docs/out': '/nonexistent'})
                self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='{cmd}'"]
                n, job = self.round(expect='pending' if needle else 'done')
                self.assertEqual(job.get('attempts', 0), 1 if needle else 0)
                self.assertIn(needle or '', job.get('error') or '')
                (self.queue / f'pr-{n}.json').unlink()
        self.extra_cfg = ["POST_RETROSPECTIVE_PROJECT_CMD='echo ran > ran.txt'"]
        self.round()
        self.assertEqual((self.on_origin('ran.txt'), self.sections()), ('ran\n', {'AGENTS.md': [1]}))

    def deleting(self, cmd):
        """Two rounds that each delete a file: the old history file, then an AGENTS.md the program made.

        `cmd` None = no project command. Each round must push exactly one commit holding the deletion,
        the report and whatever the command created or modified."""
        self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='{cmd}'"] if cmd else []
        top = [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]
        self.seed(lessons(7, top), {HISTORY: older([block(6, [4], 'a/')]), 'z/x': 'x\n', 'a/x': 'x\n', 'log': '0\n'})
        for gone, moved in ((HISTORY, store('a')), ('a/AGENTS.md', None)):
            with self.subTest(cmd=cmd, gone=gone):
                self.assertIn(gone, self.tree())
                if moved is None:   # the code of a/ goes away, so its generated AGENTS.md is no longer needed
                    self.change({'a/x': None})
                before, log = self.commits(), self.on_origin('log')
                n, job = self.round()
                tree = self.tree()
                self.assertEqual((job['attempts'], self.commits()), (0, before + 1))
                self.assertIn(f'-{gone}', self.out)
                self.assertNotIn(gone, tree)
                self.assertIsNotNone(self.report(n))
                if moved:
                    self.assertEqual(tree[moved], stored('a', [block(6, [4], 'a/')]))
                self.assertEqual(tree['log'], log + (f'{n}\n' if cmd else ''))
                self.assertEqual(tree.get(f'new-{n}'), f'{n}\n' if cmd else None)

    def test_复盘要删文件_配没配命令都进同一个提交(self):
        write = 'echo $RETROSPECTIVE_PR | tee -a log > new-$RETROSPECTIVE_PR'
        for cmd in (None, write, f'{write} && git add -A'):   # the last one stages the deletion by itself
            self.deleting(cmd)

    def test_命令跑完后查不清_不耗次数_恢复后同一任务继续(self):
        real, media = (self.bin / 'git').read_text(), self.project.parent / 'media'
        media.mkdir()
        # `.after` is what the command leaves: git fails only from then on, in that checkout.
        self.extra_cfg = ["POST_RETROSPECTIVE_PROJECT_CMD='touch .after'"]
        for query in ('check-ignore', 'ls-files'):
            with self.subTest(query=query):
                self.seed(lessons(2, [block(1, [1])]))
                before, calls, n = self.tree(), len(self.model_calls()), None
                fault = f'[ -e .after ] && [ "$1" = {query} ] && {{ echo "fatal: injected" >&2; exit 128; }}\n'
                (self.bin / 'git').write_text(real.replace('\n', '\n' + fault, 1))
                for _ in range(4):   # more rounds than a job has attempts
                    n, job = self.round(expect='pending', job=n)
                    self.assertIn(f'git {query} failed (128): fatal: injected', job['error'])
                    self.assertEqual((job['attempts'], self.tree()), (0, before))
                self.assertEqual(len(self.model_calls()), calls + 4)   # it did get past the model and the command
                (self.bin / 'git').write_text(real)
                self.round(job=n)
                self.assertEqual((self.on_origin('.after'), self.sections()), ('', {'AGENTS.md': [1]}))
        # A place outside that was there before the command and is not afterwards: not the repository's doing.
        self.seed(lessons(2, [block(1, [1])]), {}, {'public/media': str(media)})
        before = self.tree()
        self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='mv {media} {media}.away'"]
        n, job = self.round(expect='pending')
        self.assertIn('public/media is in a public / static folder and leads out', job['error'])
        self.assertEqual((job['attempts'], self.tree()), (0, before))
        self.waits('public/media is in a public / static folder and leads out', job=n)   # found before the model now
        media.with_name('media.away').rename(media)
        self.extra_cfg = []
        self.round(job=n)
        self.assertEqual(self.sections(), {'AGENTS.md': [1]})


class Off(Book):
    def test_开关关掉_不给模型看也不动_连坏的也不读(self):
        self.switch = 'false'
        self.seed(lessons(9, [block(1, [1])]), {HISTORY: '坏的历史\n', store('a'): '坏的\n',
                                                'AGENTS.md': f'# r\n{rl.BEGIN}\n旧\n'})
        before = self.tree()
        n, _ = self.round()
        model = self.model_calls()[0]
        self.assertEqual(sorted(model['input']), ['evidence', 'lessons_markdown', 'templates'])
        self.assertEqual(sorted(model['schema']['properties']), ['lessons_markdown', 'report_markdown'])
        self.assertNotIn('directory_', model['instruction'])
        self.assertEqual(self.tree(), before)
        self.assertIsNotNone(self.report(n))

    def off_round(self, files, cmd):
        """One round with a project command, which must go through at the first try."""
        self.switch = 'false'
        self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='{cmd}'"]
        self.seed(lessons(9), files)
        n, job = self.round()
        self.assertEqual(job['attempts'], 0)
        self.assertIsNotNone(self.report(n))

    def test_开关关掉_历史位置是同名目录_复盘后命令照跑(self):
        self.off_round({f'{HISTORY}/a.txt': 'x\n'}, 'echo ran > ran.txt')
        self.assertEqual((self.on_origin('ran.txt'), self.on_origin(f'{HISTORY}/a.txt')), ('ran\n', 'x\n'))

    def test_开关关掉_复盘后命令可以改同名文件和说明文件(self):
        self.off_round({HISTORY: '项目自己的文件\n', 'AGENTS.md': '# r\n'}, f'echo x | tee -a {HISTORY} >> AGENTS.md')
        self.assertEqual((self.on_origin(HISTORY), self.on_origin('AGENTS.md')), ('项目自己的文件\nx\n', '# r\nx\n'))


if __name__ == '__main__':
    unittest.main(verbosity=0 if os.environ.get('QUIET') else 1)
