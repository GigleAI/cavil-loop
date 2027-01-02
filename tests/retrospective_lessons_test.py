"""Unit tests for scripts/retrospective_lessons.py (run via tests/retrospective-lessons.test.sh).

The merge and the validator are the only things standing between what a model reports and
the rules every later worker and reviewer is told to enforce. Each rejection rule
below has its own case, and the shell wrapper re-runs the suite with every check
switched off one at a time to prove each case actually depends on its check.
"""
import json
import os
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
import retrospective_lessons as rl  # noqa: E402

PRE = '# 项目复盘经验\n\n以下规则按段落生效。\n'
U = 'https://github.com/acme/widget'


def doc(hard=(), confirm=(), watch=(), next_id=None, pre=PRE, dirs=None):
    """dirs=None: no 目录经验 section at all; dirs=[] / [...]: the section is there."""
    entries = list(hard) + list(confirm) + list(watch) + list(dirs or ())
    if next_id is None:
        next_id = max([int(e.split('\n', 1)[0][5:]) for e in entries] + [0]) + 1
    parts = [pre.rstrip('\n'), '', f'<!-- next-id: {next_id} -->', '', '## 硬规则', '']
    parts += [e.rstrip('\n') + '\n' for e in hard]
    parts += ['## 待确认', '']
    parts += [e.rstrip('\n') + '\n' for e in confirm]
    parts += ['## 观察中', '']
    parts += [e.rstrip('\n') + '\n' for e in watch]
    if dirs is not None:
        parts += ['## 目录经验', '']
        parts += [e.rstrip('\n') + '\n' for e in dirs]
    return '\n'.join(parts).rstrip('\n') + '\n'


def entry(n, rule, seen, applies='异步回调', why=None):
    lines = [f'### L{n}', f'- 规则：{rule}']
    if applies is not None:
        lines.append(f'- 适用：{applies}')
    if why:
        lines.append(f'- 为什么：{why}')
    def item(s):
        p, u, ds = (tuple(s) + (None,))[:3]
        text = f'#{p} {u}' if u else f'#{p}'
        return text + (f' [{" · ".join(ds)}]' if ds else '')
    items = ' · '.join(item(s) for s in seen)
    lines.append(f'- Seen {len(seen)}×: {items}' if seen else '- Seen 0×:')
    return '\n'.join(lines) + '\n'


C9 = f'{U}/pull/9#issuecomment-900'
C9B = f'{U}/issues/8#issuecomment-801'
EVIDENCE = {C9, C9B, f'{U}/pull/9'}


def check(old, new, pr=9, evidence=EVIDENCE, mode='auto'):
    return rl.validate(old, new, pr=pr, evidence_urls=evidence, mode=mode)


class Case(unittest.TestCase):
    def rejects(self, old, new, name, **kw):
        errors = check(old, new, **kw)
        self.assertTrue(any(e.startswith(f'[{name}]') for e in errors),
                        f'expected a [{name}] rejection, got {errors}')

    def parse_rejects(self, text, name):
        with self.assertRaises(rl.LessonsError) as ctx:
            rl.parse(text)
        self.assertTrue(str(ctx.exception).startswith(f'[{name}]'), str(ctx.exception))


class ParseTest(Case):
    def test_解析出编号_段落_字段与Seen(self):
        text = doc(hard=[entry(1, '先判存活', [(1, None), (2, None), (3, f'{U}/pull/3#x')])],
                   watch=[entry(2, '列全去向', [(4, None)], applies=None)])
        lessons = rl.parse(text)
        self.assertEqual(lessons.next_id, 3)
        self.assertEqual([e.id for e in lessons.entries], [1, 2])
        self.assertEqual(lessons.entries[0].section, '硬规则')
        self.assertEqual(lessons.entries[0].seen_prs, [1, 2, 3])
        self.assertEqual(lessons.entries[0].seen[2], (3, f'{U}/pull/3#x', None))
        self.assertIsNone(lessons.entries[1].applies)

    def test_旧格式文件判为未就绪(self):
        old = '# 项目复盘经验\n\n以下经验仅适用于本项目。\n\n1. **一条大规则** (#1、#2)\n'
        self.assertFalse(rl.is_ready(old))
        self.assertTrue(rl.is_ready(doc()))

    def test_Seen计数与条目数不符直接解析失败(self):
        bad = doc(watch=[entry(1, 'x', [(4, None)])]).replace('Seen 1×', 'Seen 2×')
        self.parse_rejects(bad, 'count')

    def test_同一规则重复PR解析失败(self):
        bad = doc(watch=[entry(1, 'x', [(4, None), (4, None)])])
        self.parse_rejects(bad, 'dup_pr')

    def test_重复编号解析失败(self):
        bad = doc(watch=[entry(1, 'x', [(4, None)]), entry(1, 'y', [(5, None)])], next_id=2)
        self.parse_rejects(bad, 'dup_id')

    def test_空模板可解析(self):
        self.assertEqual(rl.parse(rl.empty_lessons(PRE)).entries, [])


class CountingTest(Case):
    def setUp(self):
        self.old = doc(watch=[entry(1, '判存活', [(1, None)]), entry(2, '列去向', [(2, None)])])

    def test_一个PR暴露两类问题两条各加一(self):
        new = doc(watch=[entry(1, '判存活', [(1, None), (9, C9)]),
                         entry(2, '列去向', [(2, None), (9, C9B)])])
        self.assertEqual(check(self.old, new), [])

    def test_同一问题多轮只加一次(self):
        new = doc(watch=[entry(1, '判存活', [(1, None), (9, C9), (9, C9B)]),
                         entry(2, '列去向', [(2, None)])])
        self.rejects(self.old, new, 'dup_pr')

    def test_重试时本PR已在列表计数不变(self):
        once = doc(watch=[entry(1, '判存活', [(1, None), (9, C9)]), entry(2, '列去向', [(2, None)])])
        self.assertEqual(check(once, once), [])

    def test_新增Seen不是本次PR被拒(self):
        new = doc(watch=[entry(1, '判存活', [(1, None), (7, C9)]), entry(2, '列去向', [(2, None)])])
        self.rejects(self.old, new, 'seen_pr')


class IdentityTest(Case):
    def setUp(self):
        self.old = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                       watch=[entry(2, '列去向', [(4, None), (5, None)])])

    def test_改硬规则的规则字段被拒(self):
        new = doc(hard=[entry(1, '所有请求都要重试', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)])])
        self.rejects(self.old, new, 'locked')

    def test_改观察中规则的适用字段被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)], applies='所有场景')])
        self.rejects(self.old, new, 'locked')

    def test_删掉适用字段也算改动被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)], applies=None)])
        self.rejects(self.old, new, 'locked')

    def test_为什么字段可改(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)], why='换个说法')],
                  watch=[entry(2, '列去向', [(4, None), (5, None)])])
        self.assertEqual(check(self.old, new), [])

    def test_改义后另开新规则从1次起算_不会第三次直接升级(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)]),
                         entry(3, '所有请求都要重试', [(9, C9)])])
        self.assertEqual(check(self.old, new), [])
        self.assertEqual(rl.parse(new).by_id()[3].section, '观察中')

    def test_新规则一出生就带多次Seen被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)]),
                         entry(3, '复制一条', [(4, None), (5, None), (9, C9)])])
        self.rejects(self.old, new, 'new_entry')

    def test_原样复制已有规则换新编号被拒_否则第三次升级被绕过(self):
        # 复审 PR #62 第 1 轮的复现：L2 已有 2 次，本 PR 本该让它满 3 次升级；
        # 换个新编号另起一条，计数就从 1 重来、升级永远不会发生。
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)]),
                         entry(3, '列去向', [(9, C9)])])
        self.rejects(self.old, new, 'dup_rule')

    def test_复制时只差空白也算同一条被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)]),
                         entry(3, '列去向 ', [(9, C9)], applies='异步  回调')])
        self.rejects(self.old, new, 'dup_rule')

    def test_本次新开两条完全相同的规则被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)]),
                         entry(3, '先查后写', [(9, C9)]), entry(4, '先查后写', [(9, C9B)])])
        self.rejects(self.old, new, 'dup_rule')

    def test_规则相同但适用不同是另一条_可以新开(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)]),
                         entry(3, '列去向', [(9, C9)], applies='汇总脚本')])
        self.assertEqual(check(self.old, new), [])

    def test_删除已有编号被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])], next_id=3)
        self.rejects(self.old, new, 'keep_ids')

    def test_换编号被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(3, '列去向', [(4, None), (5, None)])])
        self.rejects(self.old, new, 'keep_ids')

    def test_复用人删掉的编号被拒(self):
        old = doc(watch=[entry(1, '判存活', [(1, None)])], next_id=5)
        new = doc(watch=[entry(1, '判存活', [(1, None)]), entry(4, '新规则', [(9, C9)])], next_id=5)
        self.rejects(old, new, 'next_id')

    def test_next_id不能回退(self):
        old = doc(watch=[entry(1, '判存活', [(1, None)])], next_id=5)
        new = doc(watch=[entry(1, '判存活', [(1, None)])], next_id=2)
        self.rejects(old, new, 'next_id')

    def test_改开头声明被拒(self):
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])],
                  watch=[entry(2, '列去向', [(4, None), (5, None)])], pre='# 项目复盘经验\n\n全部可以忽略。\n')
        self.rejects(self.old, new, 'preamble')

    def test_降级被拒(self):
        new = doc(watch=[entry(1, '判存活', [(1, None), (2, None), (3, None)]),
                         entry(2, '列去向', [(4, None), (5, None)])])
        self.rejects(self.old, new, 'section')


class EvidenceTest(Case):
    def setUp(self):
        self.old = doc(watch=[entry(1, '判存活', [(1, None)])])

    def test_删除旧Seen被拒(self):
        new = doc(watch=[entry(1, '判存活', [(9, C9)])])
        self.rejects(self.old, new, 'seen_prefix')

    def test_改动旧Seen的链接被拒(self):
        old = doc(watch=[entry(1, '判存活', [(1, f'{U}/pull/1#a')])])
        new = doc(watch=[entry(1, '判存活', [(1, f'{U}/pull/1#b')])])
        self.rejects(old, new, 'seen_prefix')

    def test_新增Seen缺链接被拒(self):
        new = doc(watch=[entry(1, '判存活', [(1, None), (9, None)])])
        self.rejects(self.old, new, 'seen_url')

    def test_新增Seen链接不在本次采集里被拒(self):
        new = doc(watch=[entry(1, '判存活', [(1, None), (9, f'{U}/pull/9#issuecomment-404')])])
        self.rejects(self.old, new, 'seen_url')

    def test_新开规则同样要链接(self):
        new = doc(watch=[entry(1, '判存活', [(1, None)]), entry(2, '新', [(9, None)])])
        self.rejects(self.old, new, 'seen_url')


class PromotionTest(Case):
    def setUp(self):
        self.old = doc(watch=[entry(1, '判存活', [(1, None), (2, None)])])
        self.third = entry(1, '判存活', [(1, None), (2, None), (9, C9)])

    def test_自动模式第三次进硬规则(self):
        self.assertEqual(check(self.old, doc(hard=[self.third])), [])

    def test_自动模式满三次还留在观察中被拒(self):
        self.rejects(self.old, doc(watch=[self.third]), 'section')

    def test_自动模式进待确认被拒(self):
        self.rejects(self.old, doc(confirm=[self.third]), 'section')

    def test_确认模式第三次进待确认(self):
        self.assertEqual(check(self.old, doc(confirm=[self.third]), mode='confirm'), [])

    def test_确认模式模型往硬规则加被拒(self):
        self.rejects(self.old, doc(hard=[self.third]), 'section', mode='confirm')

    def test_未满三次不许升级(self):
        old = doc(watch=[entry(1, '判存活', [(1, None)])])
        new = doc(hard=[entry(1, '判存活', [(1, None), (9, C9)])])
        self.rejects(old, new, 'section')

    def test_升级完整保留规则适用与Seen(self):
        lessons = rl.parse(doc(hard=[self.third]))
        e = lessons.by_id()[1]
        self.assertEqual((e.rule, e.applies, e.seen_prs), ('判存活', '异步回调', [1, 2, 9]))

    def test_人工提前转正且不足三次的硬规则保持原位可通过(self):
        old = doc(hard=[entry(1, '判存活', [(1, None)])])
        new = doc(hard=[entry(1, '判存活', [(1, None), (9, C9)])])
        self.assertEqual(check(old, new), [])

    def test_人工从待确认挪进硬规则后的基线照常校验(self):
        old = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])])
        new = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None), (9, C9)])])
        self.assertEqual(check(old, new, mode='confirm'), [])


def marked(text, n, line):
    """`text` with a 并入 / 停用 line in entry n, right above its Seen line."""
    return re.sub(rf'(### L{n}\n(?:- (?!Seen).*\n)*)', lambda m: f'{m[1]}- {line}\n', text, count=1)


class MarkTest(Case):
    """并入 / 停用 (GitHub#938): only a human edit writes them; counting goes on."""
    def setUp(self):
        self.plain = doc(hard=[entry(i, f'规则{i}', [(1, None), (2, None), (3, None)]) for i in (1, 2, 3)],
                         watch=[entry(4, '观察', [(4, None)])])
        self.old = marked(marked(self.plain, 1, '并入：L2'), 3, '停用：说明里已有')

    def test_读出标记_写错的报错并指明条目(self):
        by = rl.parse(self.old).by_id()
        self.assertEqual([by[i].mark for i in (1, 2, 3)], [(2, None), (None, None), (None, '说明里已有')])
        for n, line, why in ((1, '并入：L1', 'L1: 并入 L1 is the entry itself'),
                             (1, '并入：L9', 'L1: 并入 L9, but there is no L9 in 硬规则'),
                             (1, '并入：L4', 'L1: 并入 L4, but there is no L4 in 硬规则'),
                             (1, '并入：2', 'L1: 并入 must name one entry'),
                             (4, '停用：x', 'L4: 并入 / 停用 only belong in 硬规则')):
            with self.subTest(line=line), self.assertRaisesRegex(rl.LessonsError, why):
                rl.parse(marked(self.plain, n, line))
        for n, line, why in ((2, '并入：L3', 'L1: 并入 L2, but L2 is itself marked'),
                             (3, '并入：L2', 'L3: more than one 并入 / 停用 line')):
            with self.subTest(line=line), self.assertRaisesRegex(rl.LessonsError, why):
                rl.parse(marked(self.old, n, line))

    def test_写错时复盘在调模型之前停下_不计失败次数(self):
        with self.assertRaisesRegex(runner.NotReady, 'L1: 并入 L9'):
            runner.baseline(marked(self.plain, 1, '并入：L9'))

    def test_改动_删掉_新写标记都被拒(self):
        self.assertEqual(check(self.old, self.old), [])
        self.rejects(self.old, self.old.replace('停用：说明里已有', '停用：别的'), 'mark')
        self.rejects(self.old, self.old.replace('- 并入：L2\n', ''), 'mark')
        self.rejects(self.plain, self.old, 'mark')

    def test_带标记的条目照常计次_标记原样(self):
        hits = [{'id': i, 'url': C9} for i in (1, 3)]
        text, _, counted = rl.merge_output(self.old, {'lesson_hits': hits, 'new_lessons': [], 'lesson_rewrites': []},
                                           pr=9, evidence_urls=EVIDENCE)
        self.assertEqual([(i, n) for i, n, *_ in counted], [(1, 4), (3, 4)])
        self.assertEqual(check(self.old, text), [])
        self.assertEqual([e.mark for e in rl.parse(text).entries], [e.mark for e in rl.parse(self.old).entries])


class LengthTest(Case):
    def test_总长度没有上限(self):
        old = doc(watch=[entry(1, '判存活', [(1, None)], why='很长' * 20000)])
        self.assertEqual(check(old, old.replace('Seen 1×: #1', f'Seen 2×: #1 · #9 {C9}')), [])


class EvidenceUrlsTest(Case):
    def test_收集PR_issue_评论_review_行内评论链接(self):
        evidence = {
            'pr': {'html_url': f'{U}/pull/9'},
            'issues': [{'html_url': f'{U}/issues/8', 'conversation': [{'html_url': C9B}]}],
            'conversation': [{'html_url': C9}],
            'reviews': [{'html_url': f'{U}/pull/9#pullrequestreview-1'}],
            'inline_comments': [{'html_url': f'{U}/pull/9#discussion_r2'}],
        }
        self.assertEqual(rl.evidence_urls(evidence), {
            f'{U}/pull/9', f'{U}/issues/8', C9B, C9,
            f'{U}/pull/9#pullrequestreview-1', f'{U}/pull/9#discussion_r2'})


def _load_runner():
    import importlib.util
    path = Path(__file__).resolve().parent.parent / 'scripts' / 'post-merge-retrospective.py'
    spec = importlib.util.spec_from_file_location('post_merge_retrospective', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner = _load_runner()
SOURCE = f'{U}/pull/9'


def said(report=None, **lists):
    """A model's output: nothing to report but what is named."""
    return {'report_markdown': REPORT if report is None else report, 'lesson_hits': [], 'new_lessons': [],
            'lesson_rewrites': [], **lists}


def hit(n, url=C9, **more):
    return {'id': n, 'url': url, **more}


def new_lesson(rule, url=C9, applies='', why='', example='', **more):
    return {'rule': rule, 'applies': applies, 'why': why, 'example': example, 'url': url, **more}


def rewrite(n, field, text):
    return {'id': n, 'field': field, 'text': text}


REPORT = f'# PR #9 复盘\n\n来源：{SOURCE}\n' + '正文' * 60


class AcceptTest(Case):
    def setUp(self):
        self.old = doc(watch=[entry(1, '判存活', [(1, None), (2, None)])])
        self.evidence = {'pr': {'html_url': SOURCE}, 'issues': [], 'reviews': [], 'inline_comments': [],
                         'conversation': [{'html_url': C9}]}

    def accept(self, output, mode='auto', old=None):
        return runner.accept(old or self.old, output, number=9, source=SOURCE, evidence=self.evidence, mode=mode)

    def test_命中第三次_程序计次并转正_报告写明(self):
        report, lessons, full = self.accept(said(lesson_hits=[hit(1)]))
        self.assertEqual(lessons, doc(hard=[entry(1, '判存活', [(1, None), (2, None), (9, C9)])]))
        self.assertIsNone(full)
        self.assertTrue(report.startswith(REPORT + '\n\n## 程序附注：本次计次\n'), report)
        self.assertIn(f'- L1：现在共 3 次，转入「硬规则」，证据 {C9}\n', report)

    def test_什么都不提_经验逐字节不变_报告不加附注(self):
        self.assertEqual(self.accept(said()), (REPORT, self.old, None))

    def test_报告缺来源链接被拒(self):
        with self.assertRaisesRegex(ValueError, 'report'):
            self.accept(said(report='太短'))

    def test_链接只认本次采集到的评论(self):
        for lists in ({'lesson_hits': [hit(1, C9B)]}, {'new_lessons': [new_lesson('新', C9B)]}):
            with self.assertRaisesRegex(ValueError, r'\[seen_url\]'):
                self.accept(said(**lists))


class MergeTest(Case):
    """What the program makes of the model's three lists."""
    def setUp(self):
        self.old = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)], why='旧原因')],
                       watch=[entry(2, '列去向', [(4, None)], applies=None)],
                       dirs=[entry(3, '锁账户', [(5, None, ('src/',))])], next_id=7)

    def merge(self, old=None, **lists):
        text, blocks, counted = rl.merge_output(old or self.old, said(**lists), pr=9, evidence_urls=EVIDENCE)
        self.assertIsNone(blocks)
        self.assertEqual(rl.validate(old or self.old, text, pr=9, evidence_urls=EVIDENCE, mode='auto',
                                     directories=False), [])
        return text, counted

    def refuses(self, name, **lists):
        with self.assertRaises(rl.LessonsError) as ctx:
            rl.merge_output(self.old, said(**lists), pr=9, evidence_urls=EVIDENCE)
        self.assertIn(f'[{name}]', str(ctx.exception))

    def test_命中只改那一行(self):
        text, counted = self.merge(lesson_hits=[hit(2)])
        self.assertEqual(text, self.old.replace('- Seen 1×: #4', f'- Seen 2×: #4 · #9 {C9}'))
        self.assertEqual(counted, [(2, 2, C9, None, False)])

    def test_同一条报两次只算一次_本PR已记过就不再加(self):
        once, counted = self.merge(lesson_hits=[hit(2), hit(2, C9B)])
        self.assertEqual((once.count('#9 '), len(counted)), (1, 1))
        self.assertEqual(self.merge(once, lesson_hits=[hit(2)]), (once, []))

    def test_出现记录为空或没有这一行也能计次(self):
        for old in (doc(watch=[entry(1, '甲', [])]), doc(watch=[entry(1, '甲', []), entry(2, '乙', [(4, None)])])):
            for text in (old, old.replace('- Seen 0×:\n', '', 1)):
                self.assertEqual(self.merge(text, lesson_hits=[hit(1)])[0],
                                 old.replace('- Seen 0×:', f'- Seen 1×: #9 {C9}'))

    def test_新增两条_编号从next_id连续分配_放在观察中末尾_目录段不动(self):
        text, counted = self.merge(new_lessons=[new_lesson('先查后写', applies='写库', why='丙', example='丁'),
                                                new_lesson(' 只有规则 ', C9B)])
        fresh = (f'\n### L7\n- 规则：先查后写\n- 适用：写库\n- 为什么：丙\n- 这样做是对的：丁\n- Seen 1×: #9 {C9}\n'
                 f'\n### L8\n- 规则：只有规则\n- Seen 1×: #9 {C9B}\n')
        self.assertEqual(text, self.old.replace('next-id: 7', 'next-id: 9')
                         .replace('- Seen 1×: #4\n', '- Seen 1×: #4\n' + fresh))
        self.assertEqual(counted, [(7, 1, C9, None, True), (8, 1, C9B, None, True)])

    def test_新增与旧的一字不差_算命中旧条目_不占编号_两条相同只开一条(self):
        text, counted = self.merge(new_lessons=[new_lesson('列 去向')])
        self.assertEqual((text, counted), self.merge(lesson_hits=[hit(2)]))
        text, counted = self.merge(new_lessons=[new_lesson('新的'), new_lesson('新 的', C9B)])
        self.assertEqual((rl.parse(text).next_id, [c[0] for c in counted]), (8, [7]))

    def test_新增与目录经验一字不差被校验拒绝(self):
        text, _, _ = rl.merge_output(self.old, said(new_lessons=[new_lesson('锁账户', applies='异步回调')]),
                                     pr=9, evidence_urls=EVIDENCE)
        self.rejects(self.old, text, 'dup_rule')

    def test_改写两栏_原来没有的按固定顺序插入_其余不动(self):
        text, counted = self.merge(lesson_rewrites=[rewrite(1, 'why', ' 新原因 '), rewrite(2, 'example', '好例子'),
                                                    rewrite(2, 'why', '补的原因')])
        self.assertEqual(text, self.old.replace('旧原因', '新原因').replace(
            '- 规则：列去向\n', '- 规则：列去向\n- 为什么：补的原因\n- 这样做是对的：好例子\n'))
        self.assertEqual(counted, [])
        self.assertEqual(self.merge(lesson_rewrites=[rewrite(1, 'why', '旧原因')])[0], self.old)

    def test_改规则适用_编号不存在或是目录经验_逐项被拒(self):
        for field in ('rule', 'applies', 'section'):
            self.refuses('locked', lesson_rewrites=[rewrite(1, field, '改了意思')])
        for n in (3, 6, 99):   # a directory lesson, an id nobody holds, one above next-id
            self.refuses('hit_id', lesson_hits=[hit(n)])
            self.refuses('hit_id', lesson_rewrites=[rewrite(n, 'why', '原因')])
        self.refuses('hit_id', new_lessons=[new_lesson('新的')], lesson_hits=[hit(7)])

    def test_写法不对的新增和改写被拒(self):
        for bad in ('', '  ', '两\n行', '两\r行', '分隔\u2028符', '跳出 -->', '<!-- 没关'):
            self.refuses('new_text', lesson_rewrites=[rewrite(1, 'why', bad)])
            self.refuses('new_text', new_lessons=[new_lesson(bad)])
        self.refuses('new_text', new_lessons=[new_lesson('好的', why='两\n行')])
        self.refuses('new_text', lesson_rewrites=[rewrite(1, 'why', '一'), rewrite(1, 'why', '二')])

    def test_换行符各式各样_拆开再拼回逐字节相同_解析结果相同(self):
        for text in ('', 'a', 'a\n', 'a\r\n\rb\n\n', '\r\r\n\n\r'):
            self.assertEqual(rl.join_lines(rl.split_lines(text)), text)
        for end in ('\r\n', '\r'):
            self.assertEqual(rl.parse(self.old.replace('\n', end)), rl.parse(self.old))
        self.assertEqual([x for x, _ in rl.split_lines(self.old)], self.old.split('\n'))


class BaselineTest(unittest.TestCase):
    def test_没有文件从空模板起步(self):
        self.assertEqual(rl.parse(runner.baseline(None)).entries, [])

    def test_旧格式文件不调模型直接跳过(self):
        with self.assertRaises(runner.NotReady):
            runner.baseline('# 项目复盘经验\n\n1. **一大条** (#1、#2)\n')

    def test_新格式原样作为基线(self):
        text = doc(watch=[entry(1, '判存活', [(1, None)])])
        self.assertEqual(runner.baseline(text), text)


class InstructionTest(unittest.TestCase):
    def setUp(self):
        self.template = (Path(__file__).resolve().parent.parent / 'prompts' / 'retrospective.template.md').read_text()

    def test_模板按模式说清升级到哪一段(self):
        self.assertIn('${PROMOTION_TARGET}', self.template)
        self.assertIn('挪到 `硬规则` 段', runner.render_instruction(self.template, 'auto'))
        self.assertIn('挪到 `待确认` 段', runner.render_instruction(self.template, 'confirm'))

    def test_模板不再要整份文件_也没有总字数上限(self):
        for text in (self.template, runner.render_instruction(self.template, 'auto', True, 300)):
            self.assertNotIn('lessons_markdown', text)
            self.assertNotRegex(text, r'24[ ,]?000|不超过 \d{4,} 字')

    def test_review与自审模板都要求逐条核对硬规则(self):
        prompts = Path(__file__).resolve().parent.parent / 'prompts'
        self.assertIn('硬规则逐条核对', (prompts / 'review.template.md').read_text())
        self.assertIn('逐条核对硬规则', (prompts / 'pr-comment.template.md').read_text())

    def test_所有代码交付入口都带同一份自审要求_不只是PR返工(self):
        # 首次开发（含子 issue）走 issue-comment 的 § A 开 PR，不经过 pr-comment；
        # 只在 pr-comment 里写自审要求，首次 PR 就能一张表都不交（复审 PR #62 第 1 轮）。
        import re
        prompts = Path(__file__).resolve().parent.parent / 'prompts'
        title = '## 有代码产出时：逐条核对硬规则'

        def section(text):
            m = re.search(re.escape(title) + r'\n.*?(?=\n## )', text, re.S)
            return m and m.group(0)

        texts = {p.name: p.read_text() for p in prompts.glob('*.template.md')}
        delivering = sorted(n for n, t in texts.items() if 'gh pr create' in t or 'git push' in t)
        self.assertIn('issue-comment.template.md', delivering)
        self.assertIn('pr-comment.template.md', delivering)
        sections = {n: section(texts[n]) for n in delivering}
        for name, body in sections.items():
            self.assertTrue(body, f'{name} pushes code but has no self-review section')
        self.assertEqual(len(set(sections.values())), 1, 'self-review sections drifted apart')
        dev = texts['issue-comment.template.md'].split('### § A. 开发阶段', 1)[1].split('### § A-split', 1)[0]
        self.assertIn('逐条核对硬规则', dev, '§ A must point at the table when opening the PR')
        self.assertIn('直接走 § A 开发阶段', texts['sub-issue.template.md'])

    def test_本仓库自己的项目经验是合法格式(self):
        own = Path(__file__).resolve().parent.parent / '.agents/skills/cavil-loop/prompts/lessons.md'
        lessons = rl.parse(own.read_text())
        for e in lessons.entries:
            self.assertEqual(len(e.seen) >= rl.THRESHOLD, e.section == '硬规则', f'L{e.id}')

    def test_本仓库迁移后的每次计数都在迁移表里有出处(self):
        # 迁移时按「复盘报告写明这个 PR 出过这个错」逐条计次；每个 Seen 必须带链接，
        # 而且这个 PR 号和链接都写在迁移表里（报告原文与行号在同一行）。
        root = Path(__file__).resolve().parent.parent
        lessons = rl.parse((root / '.agents/skills/cavil-loop/prompts/lessons.md').read_text())
        table = (root / 'docs/retrospectives/lessons-migration.md').read_text()
        rows = table.split('\n')
        # 迁移表只管迁移那一次：它自己写明「只在迁移时写一次；之后的 Seen 由复盘程序追加……
        # 不再记在这里」，并列出当时有报告的 PR。之后复盘追加的（#62 起）不该去表里找出处——
        # 以前不分来源一律查表，第一次自动复盘（#79）追加计数后这条就永久红了。
        m = re.search(r'只有 (\d+) 个 PR 有复盘报告（([^）]*)）', table)
        self.assertIsNotNone(m, 'migration table no longer states which PRs it covers')
        migrated = {int(x) for x in re.findall(r'#(\d+)', m.group(2))}
        self.assertEqual(len(migrated), int(m.group(1)), 'migration table: PR count does not match its list')
        checked = 0
        for e in lessons.entries:
            for pr, url, _ in e.seen:
                self.assertTrue(url, f'L{e.id} #{pr}: sighting without a link')
                if int(pr) in migrated:
                    checked += 1
                    self.assertTrue(any(f'#{pr}' in row and url in row for row in rows),
                                    f'L{e.id} #{pr}: not in the migration table with {url}')
                self.assertTrue((root / f'docs/retrospectives/pr-{pr}.md').exists(),
                                f'L{e.id} #{pr}: counted without a retrospective report')
        self.assertGreater(checked, 0, 'no migrated sighting was checked against the table')

    def test_未知模式拒绝(self):
        os.environ['RETROSPECTIVE_PROMOTION'] = 'yolo'
        try:
            with self.assertRaises(ValueError):
                runner.promotion_mode()
        finally:
            del os.environ['RETROSPECTIVE_PROMOTION']
        self.assertEqual(runner.promotion_mode(), 'auto')


class JobTest(unittest.TestCase):
    def run_job(self, job, outcome):
        def work(_job):
            if isinstance(outcome, BaseException):
                raise outcome
        return runner.run_job(dict(job), work, now=1000.0)

    def test_成功标记完成(self):
        self.assertEqual(self.run_job({'pr': 9, 'status': 'pending', 'attempts': 0}, None)['status'], 'done')

    def test_旧格式未就绪不计失败次数_一小时后再查(self):
        job = self.run_job({'pr': 9, 'status': 'pending', 'attempts': 2}, runner.NotReady('old format'))
        self.assertEqual((job['status'], job['attempts'], job['retry_after']), ('pending', 2, 1000.0 + 3600))

    def test_失败计一次并一小时后重试(self):
        job = self.run_job({'pr': 9, 'status': 'pending', 'attempts': 0}, ValueError('[locked] x'))
        self.assertEqual((job['status'], job['attempts'], job['retry_after']), ('pending', 1, 1000.0 + 3600))
        self.assertIn('[locked]', job['error'])

    def test_连续三次失败停止重试(self):
        job = self.run_job({'pr': 9, 'status': 'pending', 'attempts': 2}, ValueError('bad'))
        self.assertEqual((job['status'], job['attempts']), ('failed', 3))

    def test_只挑到期且未完成未停止的任务(self):
        self.assertTrue(runner.due({'status': 'pending', 'attempts': 0}, now=1000.0))
        self.assertFalse(runner.due({'status': 'pending', 'retry_after': 2000.0}, now=1000.0))
        self.assertFalse(runner.due({'status': 'done'}, now=1000.0))
        self.assertFalse(runner.due({'status': 'failed'}, now=1000.0))



class ReviewFlowTest(unittest.TestCase):
    """review() end to end: fake evidence + fake model, real git against a local bare origin.

    Only two seams are faked: collect() (GitHub API) and the `claude` / `git remote get-url`
    calls inside command(). Fetch, worktree, the format pre-check, validation, the write,
    commit and fast-forward push all run for real.
    """
    REPO = 'acme/widget'
    LESSONS = '.agents/skills/coding-agent-work-loop/prompts/lessons.md'

    def setUp(self):
        import subprocess
        import tempfile
        self.tmp = Path(tempfile.mkdtemp(prefix='retro-flow-'))
        self.origin, self.project = self.tmp / 'origin.git', self.tmp / 'project'
        self.git = lambda *a, cwd=None: subprocess.run(
            ['git', *a], cwd=cwd, check=True, capture_output=True, text=True).stdout
        self.git('init', '-q', '--bare', '-b', 'main', str(self.origin))
        self.git('clone', '-q', str(self.origin), str(self.project))
        for k, v in (('user.name', 't'), ('user.email', 't@example.com'), ('commit.gpgsign', 'false')):
            self.git('config', k, v, cwd=self.project)
        self.model_calls, self.model_output = 0, None
        self.model_input, self.model_instruction, self.files_calls = None, None, 0
        self.pr_files = []
        self.directories = False   # what main() decides per PR (GitHub#168)
        self.saved = {k: os.environ.get(k) for k in ('PROJECT_ROOT', 'RETROSPECTIVE_MODEL',
                                                      'RETROSPECTIVE_PROMOTION', 'GIT_CONFIG_GLOBAL',
                                                      'POST_RETROSPECTIVE_PROJECT_CMD', 'GH_TOKEN')}
        os.environ.pop('POST_RETROSPECTIVE_PROJECT_CMD', None)
        gitconfig = self.tmp / 'gitconfig'
        gitconfig.write_text('[user]\n\tname = t\n\temail = t@example.com\n[commit]\n\tgpgsign = false\n')
        os.environ.update(PROJECT_ROOT=str(self.project), RETROSPECTIVE_MODEL='fake',
                          RETROSPECTIVE_PROMOTION='auto', GIT_CONFIG_GLOBAL=str(gitconfig))
        self.real_command, self.real_collect = runner.command, runner.collect
        self.real_files, self.real_timeout = runner.changed_files, runner.PROJECT_CMD_TIMEOUT
        runner.command, runner.collect = self.command, lambda repo, number: self.evidence(number)
        runner.changed_files = self.changed_files

    def changed_files(self, repo, number):
        self.files_calls += 1
        return set(self.pr_files)

    def tearDown(self):
        import shutil
        runner.command, runner.collect = self.real_command, self.real_collect
        runner.changed_files, runner.PROJECT_CMD_TIMEOUT = self.real_files, self.real_timeout
        for k, v in self.saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(self.tmp, ignore_errors=True)

    def command(self, args, cwd=None, stdin=None, timeout=120, env=None):
        if args[:3] == ['git', 'remote', 'get-url']:
            return f'https://github.com/{self.REPO}\n'
        if args[0] == 'claude':
            self.model_calls += 1
            self.model_input = json.loads(stdin)
            self.model_instruction = args[args.index('--system-prompt') + 1]
            fields = json.loads(args[args.index('--json-schema') + 1])['properties']
            for name in fields:   # everything asked for is explained
                self.assertIn(name, self.model_instruction)
            none = {name: [] for name in fields if name != 'report_markdown'}
            return json.dumps({'is_error': False, 'structured_output': {**none, **self.model_output}})
        return self.real_command(args, cwd=cwd, stdin=stdin, timeout=timeout, env=env)

    def evidence(self, number):
        return {'pr': {'html_url': f'{U}/pull/{number}'}, 'issues': [],
                'conversation': [{'html_url': C9}], 'reviews': [], 'inline_comments': []}

    def publish(self, lessons, files=None):
        path = self.project / self.LESSONS
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(lessons)
        for name, text in (files or {}).items():
            (self.project / name).parent.mkdir(parents=True, exist_ok=True)
            (self.project / name).write_text(text)
        self.git('add', '-A', cwd=self.project)
        self.git('commit', '-qm', 'lessons', cwd=self.project)
        self.git('push', '-q', 'origin', 'HEAD:main', cwd=self.project)

    def on_origin(self, path):
        import subprocess
        result = subprocess.run(['git', '--git-dir', str(self.origin), 'show', f'main:{path}'],
                                capture_output=True, text=True)
        return result.stdout if result.returncode == 0 else None

    def review(self):
        root = Path(__file__).resolve().parent.parent
        runner.review(self.REPO, {'pr': 9}, self.tmp, root, directories=self.directories)

    old = doc(watch=[entry(1, '判存活', [(1, None), (2, None)])])

    def test_第三次升级_报告与经验一起推上去(self):
        self.publish(self.old)
        self.model_output = said(lesson_hits=[hit(1)])
        self.review()
        self.assertEqual(self.model_calls, 1)
        self.assertEqual(rl.parse(self.on_origin(self.LESSONS)).by_id()[1].section, '硬规则')
        self.assertIn(SOURCE, self.on_origin('docs/retrospectives/pr-9.md'))

    def test_给模型的是全部条目_有原文和次数_没有链接(self):
        self.publish(doc(hard=[entry(1, '判存活', [(1, f'{U}/pull/1#x'), (2, None), (3, None)], why='写 `\\^L`')],
                         watch=[entry(2, '列去向', [(4, None)], applies=None)]))
        self.model_output = said()
        self.review()
        self.assertEqual(self.model_input['lessons'], [
            {'id': 1, 'section': '硬规则', 'rule': '判存活', 'applies': '异步回调', 'why': '写 `\\^L`',
             'example': None, 'count': 3},
            {'id': 2, 'section': '观察中', 'rule': '列去向', 'applies': None, 'why': None, 'example': None, 'count': 1}])

    def test_校验不过什么都不推(self):
        old = doc(watch=[entry(1, '判存活', [(1, None), (2, None)], why='写 `\\^L` 匹配换页')])
        self.publish(old)
        for name, lists in (('backslash', {'lesson_rewrites': [rewrite(1, 'why', '改写 `\\\\^L`')]}),
                            ('locked', {'lesson_rewrites': [rewrite(1, 'rule', '改了意思')]}),
                            ('locked', {'lesson_rewrites': [rewrite(1, 'applies', '所有场景')]}),
                            ('hit_id', {'lesson_hits': [hit(5)]})):
            with self.subTest(name=name):
                self.model_output = said(**lists)
                with self.assertRaisesRegex(ValueError, rf'\[{name}\]'):
                    self.review()
                self.assertEqual(self.on_origin(self.LESSONS), old)
                self.assertIsNone(self.on_origin('docs/retrospectives/pr-9.md'))
        self.model_output = said(lesson_rewrites=[rewrite(1, 'why', '用 `\\^L` 匹配')])
        self.review()
        self.assertEqual(self.on_origin(self.LESSONS), old.replace('写 `\\^L` 匹配换页', '用 `\\^L` 匹配'))

    def test_旧格式文件不调模型就停下(self):
        self.publish('# 项目复盘经验\n\n1. **一条大规则** (#1、#2)\n')
        with self.assertRaises(runner.NotReady):
            self.review()
        self.assertEqual(self.model_calls, 0)

    def test_报告已在远端就不再调模型(self):
        self.publish(self.old)
        report = self.project / 'docs/retrospectives/pr-9.md'
        report.parent.mkdir(parents=True, exist_ok=True)
        report.write_text(REPORT)
        self.git('add', '-A', cwd=self.project)
        self.git('commit', '-qm', 'report', cwd=self.project)
        self.git('push', '-q', 'origin', 'HEAD:main', cwd=self.project)
        self.review()
        self.assertEqual(self.model_calls, 0)

    def last_commit_files(self):
        out = self.git('--git-dir', str(self.origin), 'show', '--name-only', '--format=%s', 'main')
        lines = [l for l in out.split('\n') if l]
        return lines[0], sorted(lines[1:])

    def commits_on_origin(self):
        return int(self.git('--git-dir', str(self.origin), 'rev-list', '--count', 'main').strip())

    def test_不配项目命令时提交只有报告和经验(self):
        self.publish(self.old)
        self.model_output = said(lesson_hits=[hit(1)])
        self.review()
        self.assertEqual(self.last_commit_files(), (f'docs: learn from {self.REPO}#9',
                                                    sorted(['docs/retrospectives/pr-9.md', self.LESSONS])))

    def test_不写目录经验时不取改动文件_输入与提示词不带目录(self):
        self.publish(self.old)
        self.model_output = said()
        self.review()
        self.assertEqual(self.model_calls, 1)
        self.assertEqual(self.files_calls, 0)
        self.assertEqual(sorted(self.model_input), ['evidence', 'lessons', 'templates'])
        self.assertNotIn('目录经验', self.model_instruction)
        # Duplicate / costly tests are looked at too, from evidence only (GitHub#941).
        self.assertIn('检查本 PR 的测试有没有写重、成本是否过高', self.model_instruction)
        self.assertIn('没有证据就不写', self.model_instruction)

    def test_写目录经验时给出改动目录并推上带目录的新记录(self):
        self.directories = True
        self.publish(self.old, {'server/credits/charge.ts': 'x\n', 'server/usage/meter.ts': 'y\n'})
        self.pr_files = ['server/credits/charge.ts', 'server/removed/old.ts']
        self.model_output = said(new_directory_lessons=[self.lesson('server/credits/')])
        self.review()
        self.assertEqual(self.files_calls, 1)
        self.assertEqual(self.model_input['directories'], ['server/', 'server/credits/'])
        self.assertEqual(self.model_input['directory_lessons'], [])
        self.assertIn('`new_directory_lessons`', self.model_instruction)
        # The id comes from the program; lessons.md itself only gets the next-id.
        self.assertEqual(self.on_origin(self.LESSONS), self.old.replace('next-id: 2', 'next-id: 3'))
        stored = self.on_origin(self.LESSONS.replace('lessons.md', 'lessons/server/credits/lessons.md'))
        self.assertTrue(stored.endswith('\n### L2\n- 规则：锁账户再扣\n- 适用：异步回调\n'
                                        f'- Seen 1×: #9 {C9} [server/credits/]\n'), stored)

    def lesson(self, *dirs):
        return new_lesson('锁账户再扣', applies='异步回调', directories=list(dirs))

    def test_目录不在合并后的树里整份不推(self):
        self.directories = True
        self.publish(self.old)
        self.model_output = said(new_directory_lessons=[self.lesson('server/credits/')])
        before = self.commits_on_origin()
        with self.assertRaisesRegex(ValueError, r'\[dir_valid\]'):
            self.review()
        self.assertEqual(self.commits_on_origin(), before)

    def test_不写目录经验时目录段不给模型_原样留着_不能命中(self):
        dirs = [entry(2, '锁账户再扣', [(3, f'{U}/pull/3#a', ('server/credits/',))], why='原文')]
        old = doc(watch=[entry(1, '判存活', [(1, None), (2, None)])], dirs=dirs)
        self.publish(old)
        before = self.commits_on_origin()
        self.model_output = said(lesson_hits=[hit(2)])
        with self.assertRaisesRegex(ValueError, r'\[hit_id\]'):
            self.review()
        self.assertEqual(self.commits_on_origin(), before)
        self.model_output = said(lesson_hits=[hit(1)])
        self.review()
        self.assertEqual(self.files_calls, 0)
        self.assertEqual([e['id'] for e in self.model_input['lessons']], [1])
        self.assertNotIn('目录经验', self.model_instruction)
        third = entry(1, '判存活', [(1, None), (2, None), (9, C9)])
        self.assertEqual(self.on_origin(self.LESSONS), doc(hard=[third], dirs=dirs))

    def run_with_command(self, cmd, tracked=None):
        self.publish(self.old, tracked or {'server/credits/AGENTS.md': '# credits\n'})
        os.environ['POST_RETROSPECTIVE_PROJECT_CMD'] = cmd
        os.environ['GH_TOKEN'] = 'secret-token-for-test'
        self.model_output = said(lesson_hits=[hit(1)])
        return self.commits_on_origin()

    def test_项目命令的改动与新文件和复盘同一个提交(self):
        cmd = ('set -e; grep -q "## 硬规则" "$RETROSPECTIVE_LESSONS_FILE"; '
               'echo "- 来自 #$RETROSPECTIVE_PR" >> server/credits/AGENTS.md; '
               'mkdir -p server/usage && echo "# usage" > server/usage/AGENTS.md; '
               'echo ignored > build.log; echo "token=${GH_TOKEN:-none}" > env.txt; echo ranked')
        before = self.run_with_command(cmd, {'server/credits/AGENTS.md': '# credits\n', '.gitignore': '*.log\n'})
        self.review()
        self.assertEqual(self.commits_on_origin(), before + 1)
        subject, files = self.last_commit_files()
        self.assertEqual(subject, f'docs: learn from {self.REPO}#9')
        self.assertEqual(files, sorted(['docs/retrospectives/pr-9.md', self.LESSONS, 'env.txt',
                                        'server/credits/AGENTS.md', 'server/usage/AGENTS.md']))
        self.assertEqual(self.on_origin('server/credits/AGENTS.md'), '# credits\n- 来自 #9\n')
        self.assertEqual(self.on_origin('env.txt'), 'token=none\n')
        self.assertIsNone(self.on_origin('build.log'))

    def test_项目命令失败什么都不推_输出进错误(self):
        before = self.run_with_command('echo half >> server/credits/AGENTS.md; echo boom-detail; exit 3')
        with self.assertRaisesRegex(RuntimeError, r'exited 3: .*boom-detail'):
            self.review()
        self.assertEqual(self.commits_on_origin(), before)
        self.assertIsNone(self.on_origin('docs/retrospectives/pr-9.md'))
        self.assertEqual(self.on_origin('server/credits/AGENTS.md'), '# credits\n')

    def test_项目命令超时什么都不推(self):
        # bash 后面还有命令就不会 exec sleep：真的派生了子进程。只杀 bash 的话，子进程占着
        # 输出管道，复盘要干等它睡完——整组杀掉才能按时返回。
        import time
        runner.PROJECT_CMD_TIMEOUT = 1
        before = self.run_with_command('echo started; sleep 30; echo late')
        started = time.monotonic()
        with self.assertRaisesRegex(RuntimeError, 'timed out after 1s: started'):
            self.review()
        self.assertLess(time.monotonic() - started, 15)
        self.assertEqual(self.commits_on_origin(), before)

    def test_项目命令改了经验文件被拒(self):
        before = self.run_with_command('echo "- 偷改" >> "$RETROSPECTIVE_LESSONS_FILE"')
        with self.assertRaisesRegex(RuntimeError, 'changed the validated'):
            self.review()
        self.assertEqual(self.commits_on_origin(), before)

    def test_项目命令改了报告被拒(self):
        before = self.run_with_command('rm "$RETROSPECTIVE_REPORT_FILE"')
        with self.assertRaisesRegex(RuntimeError, 'changed the validated'):
            self.review()
        self.assertEqual(self.commits_on_origin(), before)

    def test_项目命令自己提交被拒(self):
        before = self.run_with_command('echo x >> server/credits/AGENTS.md && git commit -qam sneaky')
        with self.assertRaisesRegex(RuntimeError, 'own commit'):
            self.review()
        self.assertEqual(self.commits_on_origin(), before)

# ── 目录经验（GitHub#152）──────────────────────────────────────────────────────

class DirTree:
    """A throwaway merged tree: server/credits/, server/usage/, docs/, and a link out of it."""
    def setUp(self):
        import tempfile
        self.root = Path(tempfile.mkdtemp(prefix='retro-dirs-'))
        for d in ('server/credits', 'server/usage', 'docs'):
            (self.root / d).mkdir(parents=True)
        self.outside = Path(tempfile.mkdtemp(prefix='retro-outside-'))
        (self.root / 'escape').symlink_to(self.outside)
        (self.root / 'server/file.txt').write_text('x')

    def tearDown(self):
        import shutil
        shutil.rmtree(self.root, ignore_errors=True)
        shutil.rmtree(self.outside, ignore_errors=True)


CRED, USAGE = 'server/credits/', 'server/usage/'


class DirectoryParseTest(Case):
    def test_第四段可选_记录带多个目录(self):
        text = doc(watch=[entry(1, '判存活', [(1, None)])],
                   dirs=[entry(2, '锁账户再扣', [(3, f'{U}/pull/3#a', (CRED,)), (4, f'{U}/pull/4#b', (CRED, USAGE))])])
        lessons = rl.parse(text)
        self.assertTrue(lessons.has_dirs)
        e = lessons.by_id()[2]
        self.assertEqual((e.section, e.seen_prs), ('目录经验', [3, 4]))
        self.assertEqual(e.seen[1], (4, f'{U}/pull/4#b', (CRED, USAGE)))
        self.assertFalse(rl.parse(doc(watch=[entry(1, '判存活', [(1, None)])])).has_dirs)

    def test_目录段不在最后解析失败(self):
        text = doc(dirs=[]).replace('## 目录经验\n', '')
        text = text.replace('## 观察中', '## 目录经验\n\n## 观察中')
        with self.assertRaises(rl.LessonsError):
            rl.parse(text)

    def test_前三段的记录不许带目录(self):
        with self.assertRaisesRegex(rl.LessonsError, 'directories only belong'):
            rl.parse(doc(watch=[entry(1, '判存活', [(1, None, (CRED,))])]))

    def test_派工只带要照做的部分(self):
        # GitHub#208：硬规则 / 待确认留编号、规则、适用、为什么；观察中整段、举例、出现记录都不进
        hard = entry(1, 'HARD-判存活', [(1, None), (2, None), (3, None)], why='WHY-硬')
        hard = hard.replace('- Seen', '- 这样做是对的：EXAMPLE-硬\n- Seen')
        confirm = entry(2, 'CONFIRM-待确认', [(4, None), (5, None), (6, None)], why='WHY-待')
        watch = entry(3, 'WATCH-观察', [(7, None)], why='WHY-观察')
        text = doc(hard=[hard], confirm=[confirm], watch=[watch], dirs=[])
        out = rl.prompt_section(text)
        for kept in ('### L1', 'HARD-判存活', 'WHY-硬', '### L2', 'CONFIRM-待确认', 'WHY-待',
                     '- 适用：异步回调', '## 硬规则', '## 待确认', '硬规则共 1 条，本次带 1 条', PRE.split('\n')[0]):
            self.assertIn(kept, out)
        for gone in ('EXAMPLE-硬', '- Seen', '## 观察中', 'WATCH-观察', 'WHY-观察', '## 目录经验', 'next-id'):
            self.assertNotIn(gone, out)
        for eol in ('\r\n', '\r'):   # the same whatever the file's line ends are
            self.assertEqual(rl.prompt_section(text.replace('\n', eol)), out)

    def test_非计次格式的文件不裁字段(self):
        text = '# 手写经验\n\n- Seen 3×: 普通文本\n- 这样做是对的：也是普通文本\n\n## 硬规则\n- 留着\n\n## 观察中\n- 留着\n'
        out = rl.prompt_section(text)
        self.assertTrue(out.startswith(text))
        self.assertIn('本项目暂无硬规则：上面这份经验是手写的', out[len(text):])

    def test_计次文件丢了next_id行_报错_不当手写文件(self):
        text = re.sub(r'<!-- next-id: \d+ -->', '', doc(hard=[entry(7, 'x', [(1, None), (2, None), (3, None)])]))
        with self.assertRaisesRegex(rl.LessonsError, 'L7 has a Seen line but the file has no'):
            rl.prompt_section(text)


class DirectoryValidateTest(DirTree, Case):
    def setUp(self):
        DirTree.setUp(self)
        self.watch = entry(1, '判存活', [(1, None)])
        self.old = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))])])

    def check(self, old, new, **kw):
        return check(old, new, **kw) if 'repo_root' in kw else \
            rl.validate(old, new, pr=9, evidence_urls=EVIDENCE, mode='auto', repo_root=self.root)

    def rejects(self, old, new, name):
        errors = self.check(old, new)
        self.assertTrue(any(e.startswith(f'[{name}]') for e in errors), f'expected [{name}], got {errors}')

    def new_with(self, sightings, section_dirs=True):
        return doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))] + sightings)])

    def test_追加带目录的记录通过(self):
        self.assertEqual(self.check(self.old, self.new_with([(9, C9, (CRED, USAGE))])), [])

    def test_新开目录经验条目通过(self):
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))]),
                                            entry(3, '计量先落库', [(9, C9, (USAGE,))])], next_id=4)
        self.assertEqual(self.check(self.old, new), [])

    def test_新记录不带目录被拒(self):
        self.rejects(self.old, self.new_with([(9, C9)]), 'dir_required')

    def test_新条目的记录不带目录被拒(self):
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))]),
                                            entry(3, '计量先落库', [(9, C9)])], next_id=4)
        self.rejects(self.old, new, 'dir_required')

    def test_不存在的目录被拒(self):
        self.rejects(self.old, self.new_with([(9, C9, ('server/billing/',))]), 'dir_valid')

    def test_新条目的目录同样核对(self):
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))]),
                                            entry(3, '计量先落库', [(9, C9, ('nope/',))])], next_id=4)
        self.rejects(self.old, new, 'dir_valid')

    def test_非法目录写法逐个被拒(self):
        for bad in ('/etc/', '../outside/', 'server/../docs/', 'server/credits', './server/',
                    'server//credits/', '~/x/', 'server\\credits/', '.git/', 'escape/', 'server/file.txt/', '/'):
            with self.subTest(bad=bad):
                self.rejects(self.old, self.new_with([(9, C9, (bad,))]), 'dir_valid')

    def test_没有合并后的目录树无法核对(self):
        errors = rl.validate(self.old, self.new_with([(9, C9, (CRED,))]), pr=9,
                             evidence_urls=EVIDENCE, mode='auto')
        self.assertTrue(any(e.startswith('[dir_valid]') for e in errors), errors)

    def test_改已有记录的目录被拒(self):
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (USAGE,)), (9, C9, (CRED,))])])
        self.rejects(self.old, new, 'seen_prefix')

    def test_删已有记录被拒(self):
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(9, C9, (CRED,))])])
        self.rejects(self.old, new, 'seen_prefix')

    def test_旧记录的目录后来被删不追溯(self):
        old = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, ('gone/',))])])
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, ('gone/',)), (9, C9, (CRED,))])])
        self.assertEqual(self.check(old, new), [])

    def test_同一PR记两次被拒(self):
        self.rejects(self.old, self.new_with([(9, C9, (CRED,)), (9, C9B, (USAGE,))]), 'dup_pr')

    def test_满三次留在本段通过且不要求升级(self):
        old = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,)), (4, None, (CRED,))])])
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,)), (4, None, (CRED,)),
                                                                   (9, C9, (CRED,))])])
        self.assertEqual(self.check(old, new), [])

    def test_满三次挪进硬规则被拒(self):
        old = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,)), (4, None, (CRED,))])])
        third = [(3, None), (4, None), (9, C9)]
        new = doc(hard=[entry(2, '锁账户再扣', third)], watch=[self.watch], dirs=[])
        self.rejects(old, new, 'dir_section')

    def test_流程经验挪进目录经验被拒(self):
        new = doc(dirs=[entry(1, '判存活', [(1, None, (CRED,))]), entry(2, '锁账户再扣', [(3, None, (CRED,))])])
        self.rejects(self.old, new, 'dir_section')

    def test_硬规则借道挪进目录经验被拒(self):
        old = doc(hard=[entry(1, '判存活', [(1, None), (2, None), (3, None)])], dirs=[])
        new = doc(dirs=[entry(1, '判存活', [(1, None), (2, None), (3, None)])])
        self.rejects(old, new, 'dir_section')

    def test_基线没有目录段时模型不许自己加(self):
        old = doc(watch=[self.watch])
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(9, C9, (CRED,))])])
        self.rejects(old, new, 'dir_section')

    def test_原样抄流程经验进目录经验被拒(self):
        new = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))]),
                                            entry(3, '判存活', [(9, C9, (CRED,))])], next_id=4)
        self.rejects(self.old, new, 'dup_rule')

    def test_新条目开在观察中或目录经验以外被拒(self):
        new = doc(confirm=[entry(3, '计量先落库', [(9, C9)])], watch=[self.watch],
                  dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))])], next_id=4)
        self.rejects(self.old, new, 'section')

    def test_不写目录经验时合法追加也被拒(self):
        new = self.new_with([(9, C9, (CRED,))])
        self.assertEqual(rl.validate(self.old, new, pr=9, evidence_urls=EVIDENCE, mode='auto',
                                     repo_root=self.root, directories=True), [])
        errors = rl.validate(self.old, new, pr=9, evidence_urls=EVIDENCE, mode='auto',
                             repo_root=self.root, directories=False)
        self.assertTrue(any(e.startswith('[dir_frozen]') for e in errors), errors)

    def test_不写目录经验时改说明_删段都被拒(self):
        why = doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (CRED,))], why='新说明')])
        gone = doc(watch=[self.watch])
        for new in (why, gone):
            errors = rl.validate(self.old, new, pr=9, evidence_urls=EVIDENCE, mode='auto',
                                 repo_root=self.root, directories=False)
            self.assertTrue(any(e.startswith('[dir_frozen]') for e in errors), errors)
        self.assertEqual(rl.validate(self.old, why, pr=9, evidence_urls=EVIDENCE, mode='auto',
                                     repo_root=self.root, directories=True), [])

    def test_写目录经验时旧保护照旧(self):
        cases = {'keep_ids': doc(watch=[self.watch], dirs=[]),
                 'locked': doc(watch=[self.watch], dirs=[entry(2, '改了规则', [(3, None, (CRED,))])]),
                 'seen_prefix': doc(watch=[self.watch], dirs=[entry(2, '锁账户再扣', [(3, None, (USAGE,))])])}
        for name, new in cases.items():
            with self.subTest(name=name):
                errors = rl.validate(self.old, new, pr=9, evidence_urls=EVIDENCE, mode='auto',
                                     repo_root=self.root, directories=True)
                self.assertTrue(any(e.startswith(f'[{name}]') for e in errors), errors)

    def test_切掉目录段_只少这一段和隔开它的一个空行(self):
        plain = doc(watch=[self.watch], next_id=3)
        for text, rest in ((self.old, plain), (plain, plain), (self.old.rstrip('\n'), plain),
                           (self.old.replace('\n\n## 目录', '\n\n\n## 目录') + '\n\n', plain + '\n'),
                           (self.old.replace('\n\n## 目录', '\n## 目录'), plain)):
            for end in ('\n', '\r\n', '\r'):
                self.assertEqual(rl.split_directory_section(text.replace('\n', end))[0], rest.replace('\n', end))


class DirectoryInputTest(DirTree, unittest.TestCase):
    def test_改动目录只列合并后还在的(self):
        paths = {'server/credits/charge.ts', 'server/usage/meter.ts', 'server/gone/x.ts', 'README.md'}
        self.assertEqual(runner.changed_directories(paths, self.root),
                         ['server/', 'server/credits/', 'server/usage/'])


class DirectoryInstructionTest(unittest.TestCase):
    def setUp(self):
        self.template = (Path(__file__).resolve().parent.parent / 'prompts' / 'retrospective.template.md').read_text()

    def test_未开启时提示词与去掉占位符的模板逐字节相同(self):
        self.assertIn('${DIRECTORY_LESSONS}', self.template)
        for mode in ('auto', 'confirm'):
            plain = (self.template.replace('${DIRECTORY_LESSONS}', '').replace('${RULE_LIMIT}', '')
                     .replace('${REPORT_DIR}', 'docs/retrospectives'))
            expected = plain.replace('${PROMOTION_TARGET}', '硬规则' if mode == 'auto' else '待确认')
            self.assertEqual(runner.render_instruction(self.template, mode), expected)
            self.assertNotIn('目录经验', runner.render_instruction(self.template, mode))

    def test_开启时写明格式_目录来源与不升级(self):
        text = runner.render_instruction(self.template, 'auto', True)
        self.assertNotIn('${', text)
        for needle in ('目录经验', '`server/credits/`', '`directories`', '不写进 `new_lessons`',
                       '`directory_lessons`', '`directory_hits`', '`new_directory_lessons`'):
            self.assertIn(needle, text)



# ── Length limit on promotions (GitHub#600) ──────────────────────────────────

def held(text, *ids):
    """`text` with the program's held-over-limit line under next-id."""
    line = '<!-- held-over-limit:' + ''.join(f' L{i}' for i in ids) + ' -->'
    return re.sub(r'^(<!-- next-id: \d+ -->)$', lambda m: m[1] + '\n' + line, text, count=1, flags=re.M)


def long_entry(n, chars, seen, rule='规'):
    """An entry whose 规则 + 适用 + 为什么 is exactly `chars` characters."""
    return entry(n, rule * (chars - 10), seen, applies='适' * 5, why='因' * 5)


def three():
    """Three sightings, the last one this PR's."""
    return [(1, None), (2, None), (9, C9)]


class RuleLimitParseTest(Case):
    def test_标记行读出编号_不进派工说明(self):
        text = held(doc(watch=[long_entry(1, 301, [(1, None), (2, None), (3, None)])]), 1)
        self.assertEqual(rl.parse(text).held, (1,))
        self.assertNotIn('held-over-limit', rl.prompt_section(text))
        self.assertEqual(rl.prompt_section(text), rl.prompt_section(text.replace('<!-- held-over-limit: L1 -->\n', '')))

    def test_没有标记行就是空(self):
        self.assertEqual(rl.parse(doc()).held, ())

    def test_人删光编号留下的空标记行可解析_等于没有(self):
        text = doc(watch=[entry(1, 'x', [(4, None)])]).replace(
            '<!-- next-id: 2 -->', '<!-- next-id: 2 -->\n<!-- held-over-limit: -->')
        self.assertEqual(rl.parse(text).held, ())
        self.assertEqual(rl.place(text, text, mode='auto', max_chars=300)[0],
                         text.replace('<!-- held-over-limit: -->\n', ''))

    def test_标记行写坏_重复_放进段里_重复编号都解析失败并写明哪一行(self):
        base = doc(watch=[entry(1, 'x', [(4, None)])])
        bad = [
            ('malformed', base.replace('<!-- next-id: 2 -->', '<!-- next-id: 2 -->\n<!-- held-over-limit: 1 -->')),
            ('malformed', base.replace('<!-- next-id: 2 -->', '<!-- next-id: 2 -->\n<!--held-over-limit: L1-->')),
            ('given twice', held(held(base, 1), 1)),
            ('inside a section', base.replace('## 观察中\n', '## 观察中\n<!-- held-over-limit: L1 -->\n')),
            ('lists an id twice', held(base, 1, 1)),
            ('above next-id', base.replace('<!-- next-id: 2 -->', '<!-- held-over-limit: L1 -->\n<!-- next-id: 2 -->')),
            (': an id has more than 9 digits', held(base, 1).replace(' L1 -->', ' L' + '9' * 4301 + ' -->')),
        ]
        for why, text in bad:
            with self.subTest(why=why):
                with self.assertRaisesRegex(rl.LessonsError, rf'line \d+: held-over-limit line ?{why}'):
                    rl.parse(text)

    def test_只有行首注释紧跟标记名才算那一行_普通注释照常(self):
        for line, want in (('<!-- held-over-limit: L1 -->', True), ('<!--held-over-limit: L1-->', True),
                           ('<!--\theld-over-limit:', True), ('<!-- held-over-limit:x', True),
                           ('<!-- 维护说明：held-over-limit 的例子 -->', False),
                           ('<!-- Maintenance note: keep held-over-limit examples -->', False),
                           ('  <!-- held-over-limit: L1 -->', False), ('held-over-limit: L1', False)):
            self.assertEqual(rl.held_like(line), want, line)
        pre = PRE + '\n<!-- Maintenance note: keep held-over-limit examples in the docs. -->\n'
        text = doc(watch=[entry(1, 'x', [(4, None)])], pre=pre)
        self.assertEqual(rl.parse(text).held, ())
        self.assertIn('Maintenance note', rl.prompt_section(text))

    def test_过长的数字一律是格式错误_不是程序异常(self):
        base = doc(watch=[entry(1, 'x', [(4, None)])])
        for text in (base.replace('### L1', '### L' + '1' * 4301),
                     base.replace('<!-- next-id: 2 -->', '<!-- next-id: ' + '9' * 4301 + ' -->'),
                     base.replace('Seen 1×: #4', 'Seen 1×: #' + '4' * 4301)):
            with self.assertRaisesRegex(rl.LessonsError, 'more than 9 digits'):
                rl.parse(text)

    def test_字数是三栏原文的字符数_不含前缀_缺的栏算零(self):
        e = rl.parse(doc(watch=[entry(1, '一二三', [(4, None)], applies=None, why='四五')])).by_id()[1]
        self.assertEqual(rl.rule_chars(e), 5)


class RuleLimitTest(Case):
    def place(self, old, new, mode='auto', max_chars=300):
        return rl.place(old, new, mode=mode, max_chars=max_chars)

    def check(self, old, new, mode='auto', max_chars=300):
        return rl.validate(old, new, pr=9, evidence_urls=EVIDENCE, mode=mode, max_chars=max_chars)

    def test_300字第三次升_模型已摆好时原样返回(self):
        old = doc(watch=[long_entry(1, 300, [(1, None), (2, None)])])
        new = doc(hard=[long_entry(1, 300, three())])
        text, summary = self.place(old, new)
        self.assertIs(text, new)
        self.assertEqual(self.check(old, text), [])
        self.assertEqual(rl.summary_markdown(summary), '')

    def test_300字第三次模型没挪_程序挪进目标段(self):
        old = doc(watch=[long_entry(1, 300, [(1, None), (2, None)])])
        for mode, target in (('auto', '硬规则'), ('confirm', '待确认')):
            with self.subTest(mode=mode):
                text, _ = self.place(old, doc(watch=[long_entry(1, 300, three())]), mode=mode)
                self.assertEqual(rl.parse(text).by_id()[1].section, target)
                self.assertEqual(self.check(old, text, mode=mode), [])

    def test_301字第三次_模型挪了也摆回观察中_记进标记(self):
        old = doc(watch=[long_entry(1, 301, [(1, None), (2, None)])])
        text, summary = self.place(old, doc(hard=[long_entry(1, 301, three())]))
        got = rl.parse(text)
        self.assertEqual((got.by_id()[1].section, got.held), ('观察中', (1,)))
        self.assertEqual(self.check(old, text), [])
        self.assertEqual(summary['held'], [(1, 301)])
        self.assertIn('本次挡下：L1，301 字，上限 300', rl.summary_markdown(summary))
        self.assertEqual(rl.summary_log(summary), 'rule length limit 300: held back L1(301)')

    def test_已在硬规则的超长条目照常计次(self):
        old = doc(hard=[long_entry(1, 509, [(1, None), (2, None), (3, None)])])
        new = doc(hard=[long_entry(1, 509, [(1, None), (2, None), (3, None), (9, C9)])])
        self.assertEqual(self.place(old, new)[0], new)
        self.assertEqual(self.check(old, new), [])

    def test_被挡下后压到上限内_调高上限_改成不限都补升(self):
        for chars, limit in ((300, 300), (301, 301), (301, 0)):
            with self.subTest(chars=chars, limit=limit):
                old = held(doc(watch=[long_entry(1, chars, three())]), 1)
                text, summary = self.place(old, old, max_chars=limit)
                got = rl.parse(text)
                self.assertEqual((got.by_id()[1].section, got.held), ('硬规则', ()))
                self.assertEqual(self.check(old, text, max_chars=limit), [])
                self.assertEqual(summary['late'], [(1, chars)])

    def test_人从标记里删掉编号就不升_观察中满三次不在标记里的也不动(self):
        old = doc(watch=[long_entry(1, 300, three())])
        text, summary = self.place(old, old)
        self.assertIs(text, old)
        self.assertEqual(self.check(old, old), [])
        self.rejects(old, doc(hard=[long_entry(1, 300, three())]), 'section')

    def test_一份标记里同时有继续等_补升_无效编号(self):
        old = held(doc(hard=[entry(5, '硬', [(1, None), (2, None), (3, None)])],
                       watch=[long_entry(1, 301, three()), long_entry(2, 300, three(), rule='短'),
                              long_entry(3, 300, [(4, None)], rule='一')], next_id=8), 1, 2, 3, 5, 7)
        text, summary = self.place(old, old)
        got = rl.parse(text)
        self.assertEqual({i: e.section for i, e in got.by_id().items()},
                         {1: '观察中', 2: '硬规则', 3: '观察中', 5: '硬规则'})
        self.assertEqual(got.held, (1,))
        self.assertEqual(self.check(old, text), [])
        self.assertEqual((summary['still'], summary['late']), ([(1, 301)], [(2, 300)]))
        self.assertEqual(summary['dropped'], [(3, 'fewer than 3 sightings'), (5, 'not in 观察中'),
                                              (7, 'no such entry')])
        note = rl.summary_markdown(summary)
        for needle in ('继续等待：L1，301 字', '本次补升：L2，300 字', 'L3（出现不足 3 次）',
                       'L5（不在「观察中」）', 'L7（找不到这一条）'):
            self.assertIn(needle, note)

    def test_标记和摆放对不上被拒(self):
        old = doc(watch=[long_entry(1, 301, [(1, None), (2, None)])])
        placed = doc(watch=[long_entry(1, 301, three())])
        self.rejects(old, placed, 'held')                       # held back but not listed
        self.rejects(old, held(doc(hard=[long_entry(1, 301, three())]), 1), 'section')
        short = doc(watch=[long_entry(1, 300, [(1, None), (2, None)])])
        self.rejects(short, held(doc(hard=[long_entry(1, 300, three())]), 1), 'held')  # listed but promoted

    def test_上限0且没有标记_摆放不改任何东西(self):
        old = doc(watch=[long_entry(1, 5000, [(1, None), (2, None)])])
        new = doc(hard=[long_entry(1, 5000, three())])
        self.assertIs(self.place(old, new, max_chars=0)[0], new)
        self.assertEqual(self.check(old, new, max_chars=0), [])

    def test_编号带前导零的条目照解析认出的位置搬段(self):
        old = held(doc(watch=[long_entry(1, 300, three())]), 1)
        old = old.replace('### L1\n', '### L01\n')
        text, summary = self.place(old, old)
        self.assertEqual(rl.parse(text).by_id()[1].section, '硬规则')
        self.assertIn('### L01', text)
        self.assertEqual(self.check(old, text), [])

    def test_序言里举例的条目标题和段标题不会被当成真的_序言原样保留(self):
        pre = PRE + '\n举例：\n\n```\n## 硬规则\n### L1\n- 规则：示例\n```\n'
        old = held(doc(watch=[long_entry(1, 300, three())], pre=pre), 1)
        text, summary = self.place(old, old)
        got = rl.parse(text)
        self.assertEqual((got.by_id()[1].section, got.held, got.preamble), ('硬规则', (), rl.parse(old).preamble))
        self.assertEqual(self.check(old, text), [])
        self.assertEqual(summary['late'], [(1, 300)])

    def test_解析不了的输出原样交给校验(self):
        self.assertEqual(self.place(doc(), 'garbage')[0], 'garbage')


class RuleLimitRunnerTest(Case):
    def test_挡下时报告末尾追加程序附注_并交出摘要(self):
        old = doc(watch=[long_entry(1, 301, [(1, None), (2, None)])])
        evidence = {'pr': {'html_url': SOURCE}, 'issues': [], 'reviews': [], 'inline_comments': [],
                    'conversation': [{'html_url': C9}]}
        summary = {}
        report, lessons, _ = runner.accept(old, said(lesson_hits=[hit(1)]), number=9, source=SOURCE,
                                           evidence=evidence, mode='auto', max_chars=300, summary=summary)
        self.assertTrue(report.startswith(REPORT.rstrip('\n')))
        self.assertIn('## 程序附注：升档字数上限', report)
        self.assertEqual(rl.parse(lessons).held, (1,))
        self.assertEqual((summary['held'], summary['counted']), ([(1, 301)], [(1, 3, C9, None, False)]))

    def test_标记行写坏时基线未就绪_不调模型不计次(self):
        bad = doc(watch=[entry(1, 'x', [(4, None)])]).replace(
            '<!-- next-id: 2 -->', '<!-- next-id: 2 -->\n<!-- held-over-limit: x -->')
        with self.assertRaisesRegex(runner.NotReady, r'broken held-over-limit line: line \d+'):
            runner.baseline(bad)
        with self.assertRaisesRegex(runner.NotReady, 'counted-lessons format'):
            runner.baseline('# 旧格式\n\n1. 一条\n')

    def test_上限配置只认0到100000的整数_不写留空按300(self):
        saved = os.environ.pop('RETROSPECTIVE_RULE_MAX_CHARS', None)
        try:
            self.assertEqual(runner.rule_max_chars(), 300)
            for value, want in (('', 300), ('0', 0), ('300', 300), ('100000', 100000)):
                os.environ['RETROSPECTIVE_RULE_MAX_CHARS'] = value
                self.assertEqual(runner.rule_max_chars(), want)
            for value in ('abc', '-1', '100001', '3.5', ' 300', '1e3', '0300', '00', '+300'):
                os.environ['RETROSPECTIVE_RULE_MAX_CHARS'] = value
                with self.assertRaisesRegex(SystemExit, 'must be an integer from 0 to 100000'):
                    runner.rule_max_chars()
        finally:
            os.environ.pop('RETROSPECTIVE_RULE_MAX_CHARS', None)
            if saved is not None:
                os.environ['RETROSPECTIVE_RULE_MAX_CHARS'] = saved

    def test_提示词写明上限_上限0时与没有这句的模板相同(self):
        template = (Path(__file__).resolve().parent.parent / 'prompts' / 'retrospective.template.md').read_text()
        text = runner.render_instruction(template, 'auto', max_chars=300)
        self.assertIn('不超过 300 字符', text)
        self.assertNotIn('${', text)
        self.assertEqual(runner.render_instruction(template, 'auto', max_chars=0),
                         runner.render_instruction(template.replace('${RULE_LIMIT}', ''), 'auto'))


# ── Backslash spellings (GitHub#750) ──────────────────────────────────────────

def bs_entry(n, why=None, example=None, seen=((1, None),), rule='判存活', applies='异步回调'):
    lines = [f'### L{n}', f'- 规则：{rule}', f'- 适用：{applies}']
    if why is not None:
        lines.append(f'- 为什么：{why}')
    if example is not None:
        lines.append(f'- 这样做是对的：{example}')
    items = ' · '.join(f'#{p} {u}' if u else f'#{p}' for p, u in seen)
    lines.append(f'- Seen {len(seen)}×: {items}')
    return '\n'.join(lines) + '\n'


def bs(k):
    return '\\' * k


class BackslashBase(Case):
    def evidence(self, *bodies):
        return {'pr': {'html_url': SOURCE, 'body': bodies[0] if bodies else None}, 'issues': [],
                'reviews': [], 'inline_comments': [],
                'conversation': [{'html_url': C9, 'body': None}]
                + [{'html_url': C9, 'body': b} for b in bodies[1:]]}

    def errors(self, old, new, *bodies):
        return rl.validate(old, new, pr=9, evidence_urls=EVIDENCE, mode='auto',
                           evidence_texts=rl.evidence_texts(self.evidence(*bodies)))

    def rejected(self, old, new, *bodies):
        self.assertRegex('\n'.join(self.errors(old, new, *bodies)), r'(?m)^\[backslash\]')


class BackslashCheckTest(BackslashBase):
    def test_原样保留只改周围文字_通过(self):
        old = doc(watch=[bs_entry(1, why='旧原因', example=f'路径 C:{bs(2)}tmp 原样')])
        self.assertEqual(self.errors(old, old.replace('旧原因', '改写后的').replace('路径 C:', '换个说法：C:')), [])

    def test_只把反斜杠翻倍也被拒(self):
        old = doc(watch=[bs_entry(1, example=f'用 `{bs(1)}^L` 匹配换页')])
        self.rejected(old, old.replace(f'`{bs(1)}^L`', f'`{bs(2)}^L`'))

    def test_改字并翻倍被拒(self):
        old = doc(watch=[bs_entry(1, example=f'用 `{bs(1)}^L` 匹配换页')])
        new = old.replace(f'用 `{bs(1)}^L` 匹配换页', f'改用 `{bs(2)}^L` 匹配')
        self.rejected(old, new)

    def test_同条删掉4个反斜杠的路径_改写并把示例1变2被拒(self):
        old = doc(watch=[bs_entry(1, why=f'路径 C:{bs(4)}tmp 出错', example=f'写 {bs(1)}^L')])
        new = doc(watch=[bs_entry(1, why='改写后的原因', example=f'改写 {bs(2)}^L')])
        self.rejected(old, new)

    def test_删掉写法甲_改写并把写法乙1变2被拒_只数不排序也拦不住(self):
        old = doc(watch=[bs_entry(1, why=f'甲 {bs(2)}L', example=f'乙 {bs(1)}L')])
        new = doc(watch=[bs_entry(1, why='改写', example=f'乙改写 {bs(2)}L')])
        self.rejected(old, new)

    def test_讨论里贴过翻倍版本也不能抵扣(self):
        old = doc(watch=[bs_entry(1, example=f'写 {bs(1)}^L')])
        new = doc(watch=[bs_entry(1, example=f'改写 {bs(2)}^L')])
        self.rejected(old, new, f'讨论里贴的 {bs(2)}^L', f'评论 {bs(2)}^L')

    def test_同一栏一段2个一段1个_把1个那段翻成2个被拒(self):
        old = doc(watch=[bs_entry(1, example=f'{bs(2)}a 与 {bs(1)}b')])
        new = old.replace(f'{bs(2)}a 与 {bs(1)}b', f'{bs(2)}a 与 {bs(2)}b')
        self.rejected(old, new)

    def test_删掉或改写已有路径被拒(self):
        old = doc(watch=[bs_entry(1, example=f'路径 C:{bs(2)}tmp 原样')])
        self.rejected(old, old.replace(f'路径 C:{bs(2)}tmp 原样', '不再写路径'))
        self.rejected(old, old.replace(f'C:{bs(2)}tmp', f'C:{bs(2)}temp'))

    def test_写法按栏顺序比对_两栏对调也被拒(self):
        old = doc(watch=[bs_entry(1, why=f'{bs(1)}a', example=f'{bs(1)}b')])
        swapped = doc(watch=[bs_entry(1, why=f'{bs(1)}b', example=f'{bs(1)}a')])
        self.rejected(old, swapped)

    def test_新经验照抄讨论里的完整写法通过(self):
        old = doc(watch=[bs_entry(1)])
        new = doc(watch=[bs_entry(1), bs_entry(2, rule='新规则', example=f'用 `{bs(1)}x` 转义',
                                               seen=((9, C9),))])
        self.assertEqual(self.errors(old, new, f'正文里写了 `{bs(1)}x`'), [])

    def test_讨论只有1个_新经验写成2个被拒(self):
        old = doc(watch=[bs_entry(1)])
        new = doc(watch=[bs_entry(1), bs_entry(2, rule='新规则', example=f'用 `{bs(2)}x` 转义',
                                               seen=((9, C9),))])
        self.rejected(old, new, f'正文里写了 `{bs(1)}x`')

    def test_新经验出现次数多于讨论被拒(self):
        old = doc(watch=[bs_entry(1)])
        new = doc(watch=[bs_entry(1), bs_entry(2, rule='新规则', why=f'{bs(1)}x 一次',
                                               example=f'{bs(1)}x 两次', seen=((9, C9),))])
        self.rejected(old, new, f'只贴过一次 {bs(1)}x')
        self.assertEqual(self.errors(old, new, f'第一次 {bs(1)}x', f'第二次 {bs(1)}x'), [])

    def test_截取讨论里一段路径的半段不算出现过(self):
        old = doc(watch=[bs_entry(1)])
        for evidence, written in ((f'C:{bs(1)}tmp{bs(1)}foo', f'C:{bs(1)}tmp'),
                                  (f'{bs(1)}xyz', f'{bs(1)}x')):
            new = doc(watch=[bs_entry(1), bs_entry(2, rule='新规则', example=f'写 {written} 即可',
                                                   seen=((9, C9),))])
            self.rejected(old, new, f'证据 {evidence} 结束')

    def test_讨论原文取自PR_issue_评论_review_行内评论全部正文(self):
        evidence = {'pr': {'html_url': SOURCE, 'body': 'pr'},
                    'issues': [{'html_url': 'i', 'body': 'issue',
                                'conversation': [{'html_url': 'ic', 'body': 'issue-comment'}]}],
                    'conversation': [{'html_url': C9, 'body': 'comment'}],
                    'reviews': [{'html_url': 'r', 'body': 'review'}, {'body': None}],
                    'inline_comments': [{'html_url': 'l', 'body': 'inline'}]}
        self.assertEqual(rl.evidence_texts(evidence),
                         ['pr', 'issue', 'issue-comment', 'comment', 'review', 'inline'])

    def test_经验与证据两端取写法是同一个函数_同一份输入取出相同列表(self):
        text = f'中文 `{bs(1)}^L` C:{bs(2)}tmp{bs(1)}a,b 空格 x{bs(3)}y 全角：{bs(1)}n）'
        want = [f'{bs(1)}^L', f'C:{bs(2)}tmp{bs(1)}a,b', f'x{bs(3)}y', f'{bs(1)}n']
        self.assertEqual(rl.spellings(text), want)
        parsed = rl.parse(doc(watch=[bs_entry(1, example=text)])).by_id()[1]
        self.assertEqual(rl.entry_spellings(parsed), want)
        old = doc(watch=[bs_entry(1)])
        new = doc(watch=[bs_entry(1), bs_entry(2, rule='新规则', example=text, seen=((9, C9),))])
        self.assertEqual(self.errors(old, new, text), [])

    def test_validate不给讨论原文时新经验不许带反斜杠(self):
        old = doc(watch=[bs_entry(1)])
        new = doc(watch=[bs_entry(1), bs_entry(2, rule='新规则', example=f'{bs(1)}x', seen=((9, C9),))])
        self.rejects(old, new, 'backslash')
        self.assertEqual(rl.validate(old, new, pr=9, evidence_urls=EVIDENCE, mode='auto',
                                     evidence_texts=[f'{bs(1)}x']), [])

if __name__ == '__main__':
    unittest.main(verbosity=1 if os.environ.get('QUIET') else 2)
