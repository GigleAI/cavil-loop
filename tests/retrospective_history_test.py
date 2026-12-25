"""Directory lessons kept by count, the rest in lessons-history.md (GitHub#927).

`Ranking` checks which entries each directory takes, on fixed input. Everything else runs
the real entry in the sandbox of tests/retrospective_cutoff_test.py; the model stand-in
reports the hits and adds the directory entries a case puts into `plan.json`.

Run by tests/retrospective-directory-history.test.sh.
"""
import json
import os
import re
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import retrospective_cutoff_test as base  # noqa: E402
from retrospective_cutoff_test import LESSONS, NEW, U, rl  # noqa: E402

HISTORY = LESSONS.replace('lessons.md', 'lessons-history.md')
APP = 'src/app/'

MODEL = r'''#!/usr/bin/env python3
import json, os, re, sys
sys.path.insert(0, os.environ['RL_DIR'])
import retrospective_lessons as rl
d = os.environ['FAKE_DIR']
args, payload = sys.argv[1:], json.loads(sys.stdin.read())
n = len([p for p in os.listdir(d) if p.startswith('model-')]) + 1
json.dump({'instruction': args[args.index('--system-prompt') + 1], 'input': payload,
           'schema': json.loads(args[args.index('--json-schema') + 1])},
          open(os.path.join(d, f'model-{n}.json'), 'w'), ensure_ascii=False)
plan = json.load(open(os.path.join(d, 'plan.json')))
pr = int(payload['evidence']['pr']['html_url'].rsplit('/', 1)[1])
url = payload['evidence']['conversation'][0]['html_url']
text = payload['lessons_markdown']
for new in plan.get('new', []):
    nid = rl.parse(text).next_id
    text = text.replace(f'<!-- next-id: {nid} -->', f'<!-- next-id: {nid + 1} -->')
    block = f'### L{nid}\n- 规则：{new["rule"]}\n- 适用：{new["applies"]}\n- Seen 1×: #{pr} {url}'
    if new.get('watch'):
        text = text.replace('\n## 目录经验', f'\n{block}\n\n## 目录经验')
    else:
        text = text.rstrip('\n') + f'\n\n{block} [{new["dir"]}]\n'
output = {'report_markdown': f'# 复盘\n\n来源：{payload["evidence"]["pr"]["html_url"]}\n\n' + '内容。' * 40,
          'lessons_markdown': text}
if 'directory_history' in payload:
    output['history_hits'] = [{'id': h['id'], 'url': h.get('url', url), 'directories': h['dirs']}
                              for h in plan.get('hits', [])]
print(json.dumps({'is_error': False, 'structured_output': output}))
'''


def block(n, prs, where=APP, rule=None, why=None):
    """A directory entry seen in `prs`; `where` is one directory for all, or one per PR ('' = none)."""
    where = [where] * len(prs) if isinstance(where, str) else where
    seen = ' · '.join(f'#{p} {U}/pull/{p}#x' + (f' [{d}]' if d else '') for p, d in zip(prs, where))
    return (f'### L{n}\n- 规则：{rule or f"规则 {n}"}\n- 适用：场景 {n}\n'
            + (f'- 为什么：{why}\n' if why else '') + f'- Seen {len(prs)}×: {seen}')


def lessons(blocks, next_id, preamble='说明。'):
    head = f'# 项目复盘经验\n\n{preamble}\n\n<!-- next-id: {next_id} -->\n\n## 硬规则\n\n## 待确认\n\n## 观察中\n\n## 目录经验\n'
    return head + ''.join(f'\n{b}\n' for b in blocks)


def history(blocks, head='# 历史\n\n人写的说明。'):
    return f'{head}\n\n## 目录经验\n' + ''.join(f'\n{b}\n' for b in blocks)


class Ranking(unittest.TestCase):
    def taken(self, blocks, nodes):
        return {n: ids for n, ids in rl.kept_entries(rl.parse(lessons(blocks, 1000)).entries, nodes).items() if ids}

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

    def test_没有说明文件或已删除的目录算到最近的上层_没写目录的算到根(self):
        top = [block(n, [1, 2, 3], 'z/') for n in range(1, 6)]
        rest = [block(6, [4], 'a/gone/deep/'), block(7, [5], 'ab/'), block(8, [6], '')]
        self.assertEqual(self.taken(top + rest, {'a'}), {'': [1, 2, 3, 4, 5], 'a': [6]})
        self.assertEqual(self.taken([block(8, [6], '')], {'a'}), {'': [8]})


class History(base.Sandbox):
    def setUp(self):
        super().setUp()
        (self.bin / 'claude').write_text(MODEL)
        self.n = 500

    def seed(self, text, hist=None, files=()):
        """Lessons, history (None = no file) and extra files on the base branch."""
        if self.on_origin(LESSONS) is not None:
            self.git('fetch', '-q', 'origin', cwd=self.project)
            self.git('reset', '-q', '--hard', 'origin/main', cwd=self.project)
        for name in files:
            (self.project / name).parent.mkdir(parents=True, exist_ok=True)
            (self.project / name).write_text('x\n')
        path = self.project / HISTORY
        if hist is not None:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(hist)
        elif path.is_file():
            path.unlink()
        self.publish(text)

    def round(self, hits=(), new=(), expect='done', job=None):
        n = job or self.n
        self.n = max(self.n, n) + 1
        self.prs[str(n)] = NEW
        self.job(n, NEW)
        (self.fake / 'plan.json').write_text(json.dumps({'hits': list(hits), 'new': list(new)}))
        self.assertEqual(self.run_round(), 0, self.out)
        result = self.read_job(n)
        self.assertEqual(result['status'], expect, self.out)
        return n, result

    def files(self):
        return self.on_origin(LESSONS), self.on_origin(HISTORY)

    def ids(self, text):
        return [int(x) for x in re.findall(r'^### L(\d+)$', text or '', re.M)]

    def commits(self):
        return int(self.git('--git-dir', str(self.origin), 'rev-list', '--count', 'main'))

    def pushed(self):
        return self.git('--git-dir', str(self.origin), 'show', '--name-only', '--format=', 'main').split()

    def url(self, n):
        return f'{U}/pull/{n}#issuecomment-{n}00'


class Moves(History):
    def test_首次落选新建历史_原文编号次数不变_同一个提交_不进派工说明(self):
        blocks = [block(n, range(1, 10 - n), why=f'写 `\\^{n}`') for n in range(1, 8)]
        self.seed(lessons(blocks, 8))
        before = self.commits()
        n, _ = self.round()
        kept, hist = self.files()
        self.assertEqual((self.ids(kept), self.ids(hist)), ([1, 2, 3, 4, 5], [6, 7]))
        self.assertEqual(kept, lessons(blocks[:5], 8))
        self.assertEqual(hist, rl.HISTORY_HEAD + f'\n{blocks[5]}\n\n{blocks[6]}\n')
        self.assertEqual(self.commits(), before + 1)
        self.assertEqual(sorted(self.pushed()), sorted([LESSONS, HISTORY, f'docs/retrospectives/pr-{n}.md']))
        self.assertIn('to history L6 L7', self.out)
        self.assertNotIn('程序附注：历史', self.on_origin(f'docs/retrospectives/pr-{n}.md'))
        # What the next dispatch would be given: the shell's own composition, on this project.
        self.git('fetch', '-q', 'origin', cwd=self.project)
        lookup = subprocess.run(['bash', '-c', 'source "$1/_lib.sh" >/dev/null 2>&1; '
                                 'lessons_for_prompt "$(find_project_prompt_file lessons.md lessons)"', '_',
                                 str(base.RELEASE / 'scripts')], capture_output=True, text=True,
                                env={'HOME': str(self.t / 'home'), 'PATH': f'{self.bin}:/usr/bin:/bin',
                                     'CODING_AGENT_CONFIG': str(self.t / 'config')})
        self.assertIn('## 硬规则', lookup.stdout, lookup.stderr)
        self.assertNotIn('规则 6', lookup.stdout)

    def test_节点是有说明文件的目录_只有CLAUDE也算_没纳入git的不算(self):
        root = [block(n, [1, 2, 3, 4]) for n in range(1, 6)]
        rest = [block(6, [5], 'src/one/'), block(7, [6], 'src/two/'), block(8, [7], 'src/three/')]
        self.seed(lessons(root + rest, 9), files=['src/one/AGENTS.md', 'src/two/CLAUDE.md', 'src/three/README.md'])
        self.round()
        kept, hist = self.files()
        self.assertEqual((self.ids(kept), self.ids(hist)), ([1, 2, 3, 4, 5, 6, 7], [8]))

    def test_没有落选就不建历史文件(self):
        self.seed(lessons([block(1, [1])], 2))
        self.round(new=[{'rule': '新', 'applies': '新', 'dir': APP}])
        kept, hist = self.files()
        self.assertEqual((self.ids(kept), hist), ([1, 2], None))

    def test_31条历史_踩到第31条_次数加1_够了回到前5_挤下的进历史(self):
        top = [block(n, [100 + n, 200 + n, 300 + n]) for n in range(1, 6)]
        old = [block(n, [400 - n]) for n in range(6, 37)]   # 31 entries; L36 ranks last
        self.seed(lessons(top, 37), history(old))
        before, calls = self.commits(), len(self.model_calls())
        n, _ = self.round(hits=[{'id': 36, 'dirs': [APP]}])
        self.assertEqual((self.commits(), len(self.model_calls())), (before + 1, calls + 1))
        sent = self.model_calls()[-1]['input']['directory_history']
        self.assertEqual(sent, [{'id': i, 'rule': f'规则 {i}', 'applies': f'场景 {i}'} for i in range(6, 37)])
        kept, hist = self.files()
        self.assertEqual(kept, lessons(top, 37))
        once = f'{old[-1].replace("Seen 1×", "Seen 2×")} · #{n} {self.url(n)} [{APP}]'
        self.assertEqual(hist, history(old[:-1] + [once]))
        report = self.on_origin(f'docs/retrospectives/pr-{n}.md')
        self.assertIn(f'- L36：现在共 2 次，证据 {self.url(n)}，目录 `{APP}`', report)
        self.assertNotIn('已回到', report)
        # The third sighting: as many as the top five, and the latest PR.
        n, _ = self.round(hits=[{'id': 36, 'dirs': [APP]}])
        kept, hist = self.files()
        self.assertEqual((self.ids(kept), self.ids(hist)), ([2, 3, 4, 5, 36], list(range(6, 36)) + [1]))
        self.assertIn(top[0], hist)
        self.assertIn('Seen 3×', kept.split('### L36')[1])
        self.assertIn('已回到 `lessons.md`', self.on_origin(f'docs/retrospectives/pr-{n}.md'))
        self.assertIn('counted L36; to history L1; back from history L36', self.out)

    def test_经验文件说明里引用了条目和段名_只动真正的条目(self):
        quoted = '说明里举例：\n### L6\n## 目录经验（示例）'
        blocks = [block(n, range(1, 10 - n)) for n in range(1, 7)]
        self.seed(lessons(blocks, 7, preamble=quoted))
        self.round()
        kept, hist = self.files()
        self.assertEqual(kept, lessons(blocks[:5], 7, preamble=quoted))
        self.assertEqual(self.ids(hist), [6])


class Merging(History):
    def setUp(self):
        super().setUp()
        self.top = [block(n, [100 + n, 200 + n, 300 + n]) for n in range(1, 6)]
        self.old = [block(6, [50], rule='写 `\\^L` 匹配换页'), block(7, [51])]
        self.seed(lessons(self.top, 8), history(self.old))

    def test_一字不差的新经验并回原编号_同时上报也只加一次_目录合并(self):
        self.seed(lessons(self.top, 8), history(self.old), files=['src/lib/x'])
        n, _ = self.round(hits=[{'id': 6, 'dirs': [APP]}, {'id': 6, 'dirs': [APP, 'src/']}],
                          new=[{'rule': '写  `\\^L` 匹配换页', 'applies': '场景 6', 'dir': APP}])
        kept, hist = self.files()
        self.assertEqual(kept, lessons(self.top, 9))   # L8 is gone and never used again
        once = f'{self.old[0].replace("Seen 1×", "Seen 2×")} · #{n} {self.url(n)} [{APP} · src/]'
        self.assertEqual(hist, history([once, self.old[1]]))
        self.assertIn('L8 与它一字不差', self.on_origin(f'docs/retrospectives/pr-{n}.md'))
        self.round(new=[{'rule': '另一条', 'applies': '新', 'dir': APP}])
        self.assertIn(9, self.ids(''.join(self.files())))

    def test_同一个PR重跑不再加次数(self):
        n, _ = self.round(hits=[{'id': 6, 'dirs': [APP]}])
        after = self.files()
        self.assertIn('Seen 2×', after[1])
        self.git('fetch', '-q', 'origin', cwd=self.project)
        self.git('reset', '-q', '--hard', 'origin/main', cwd=self.project)
        self.git('rm', '-q', f'docs/retrospectives/pr-{n}.md', cwd=self.project)
        self.git('commit', '-qm', 'drop the report', cwd=self.project)
        self.git('push', '-q', 'origin', 'HEAD:main', cwd=self.project)
        self.round(hits=[{'id': 6, 'dirs': [APP]}], job=n)
        self.assertIsNotNone(self.on_origin(f'docs/retrospectives/pr-{n}.md'))
        self.assertEqual(self.files(), after)

    def test_不合规的上报整份作废_合规的写入(self):
        before, commits = self.files(), self.commits()
        cases = [('history_id', {'id': 99, 'dirs': [APP]}), ('history_id', {'id': 1, 'dirs': [APP]}),
                 ('seen_url', {'id': 6, 'dirs': [APP], 'url': f'{U}/pull/1'}),
                 ('dir_valid', {'id': 6, 'dirs': ['src/none/']}), ('dir_required', {'id': 6, 'dirs': []})]
        for name, hit in cases:
            with self.subTest(name=name, hit=hit):
                n, job = self.round(hits=[{'id': 7, 'dirs': [APP]}, hit], expect='pending')
                self.assertIn(f'[{name}]', job['error'])
                self.assertEqual(job['attempts'], 1)
                self.assertEqual((self.files(), self.commits()), (before, commits))
                (self.queue / f'pr-{n}.json').unlink()
        self.round(hits=[{'id': 7, 'dirs': [APP]}])
        self.assertIn('Seen 2×', self.files()[1])

    def test_与历史相同但写进观察中的仍按重复拒收(self):
        before = self.files()
        _, job = self.round(new=[{'rule': '规则 7', 'applies': '场景 7', 'watch': True}], expect='pending')
        self.assertIn('[dup_rule] L8: same 规则/适用 as L7', job['error'])
        self.assertEqual(self.files(), before)


class Broken(History):
    def test_历史读不懂或编号冲突_不调模型_不计失败(self):
        top = [block(1, [1])]
        cases = {'no heading': '# 历史\n', 'empty': '', 'stray text': history(['- 为什么：没有编号']),
                 'other section': history([block(2, [2])]) + '\n## 观察中\n',
                 'id in both': history([block(1, [2])]), 'id not below next-id': history([block(9, [2])]),
                 'wrong count': history([block(2, [2]).replace('Seen 1×', 'Seen 3×')])}
        for name, text in cases.items():
            with self.subTest(name=name):
                self.seed(lessons(top, 3), text)
                before = self.files()
                n, job = self.round(expect='pending')
                self.assertEqual((job['attempts'], self.model_calls(), self.files()), (0, [], before))
                self.assertIn('lessons-history.md', job['error'])
                (self.queue / f'pr-{n}.json').unlink()
        self.seed(lessons(top, 3), history([block(2, [2])]))
        self.round()
        self.assertEqual(len(self.model_calls()), 1)

    def test_历史是符号链接_不调模型(self):
        self.seed(lessons([block(1, [1])], 2))
        (self.project / HISTORY).symlink_to('/nonexistent')
        self.publish(lessons([block(1, [1])], 2))
        _, job = self.round(expect='pending')
        self.assertEqual((job['attempts'], self.model_calls()), (0, []))
        self.assertIn('symbolic link', job['error'])

    def test_复盘后命令改了历史文件被拒(self):
        self.seed(lessons([block(n, [n]) for n in range(1, 7)], 7))
        before = self.files()
        self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='echo x >> {HISTORY}'"]
        _, job = self.round(expect='pending')
        self.assertIn('changed the validated', job['error'])
        self.assertEqual(self.files(), before)
        self.extra_cfg = []

    def test_开关关掉_历史不给模型看也不动_连坏的也不读(self):
        self.switch = 'false'
        blocks = [block(n, [n]) for n in range(1, 8)]
        self.seed(lessons(blocks, 9), '坏的历史\n')
        n, _ = self.round()
        model = self.model_calls()[0]
        self.assertEqual(sorted(model['input']), ['evidence', 'lessons_markdown', 'templates'])
        self.assertEqual(sorted(model['schema']['properties']), ['lessons_markdown', 'report_markdown'])
        self.assertNotIn('history', model['instruction'])
        self.assertEqual(self.files(), (lessons(blocks, 9), '坏的历史\n'))
        self.assertIsNotNone(self.on_origin(f'docs/retrospectives/pr-{n}.md'))

    def off_round(self, hist, files, cmd):
        """目录经验 off (GitHub#928 问题 1): one round with a project command, which must go
        through at the first try."""
        self.switch = 'false'
        self.extra_cfg = [f"POST_RETROSPECTIVE_PROJECT_CMD='{cmd}'"]
        self.seed(lessons([block(n, [n]) for n in range(1, 8)], 9), hist, files)
        n, job = self.round()
        self.assertEqual(job['attempts'], 0)
        self.assertIn(f'{U}/pull/{n}', self.on_origin(f'docs/retrospectives/pr-{n}.md'))

    def test_开关关掉_历史位置是同名目录_复盘后命令照跑(self):
        self.off_round(None, [f'{HISTORY}/a.txt'], 'echo ran > ran.txt')
        self.assertEqual((self.on_origin('ran.txt'), self.on_origin(f'{HISTORY}/a.txt')), ('ran\n', 'x\n'))

    def test_开关关掉_复盘后命令可以改同名文件(self):
        self.off_round('项目自己的文件\n', [], f'echo x >> {HISTORY}')
        self.assertEqual(self.on_origin(HISTORY), '项目自己的文件\nx\n')


if __name__ == '__main__':
    unittest.main(verbosity=0 if os.environ.get('QUIET') else 1)
