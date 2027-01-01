"""Print a counted lessons file for the tests that need many entries (GitHub#938); a file of its own
because three tests use it: retrospective-directory-lessons, prompt-files, dispatch-backoff.

    python3 tests/lib/lessons_gen.py 1:1-9 2:1,4,7 3:1-3:并入：L2 c4:1-3 w5:8 > lessons.md

Each argument is one entry: [c|w]ID:PRS[:MARK]. c = 待确认, w = 观察中, otherwise 硬规则; PRS like 1-3,8;
MARK = the text of its 并入 / 停用 line. Its texts are RULE-<id>-END and so on, so a grep finds one entry only.
"""
import re
import sys

sections = {'': [], 'c': [], 'w': []}
ids = []
for spec in sys.argv[1:]:
    kind, n, prs, mark = re.fullmatch(r'([cw]?)(\d+):([\d,-]+)(?::(.+))?', spec).groups()
    seen = []
    for part in prs.split(','):
        low, _, high = part.partition('-')
        seen += range(int(low), int(high or low) + 1)
    ids.append(int(n))
    sections[kind].append('\n'.join(
        [f'### L{n}', f'- 规则：RULE-{n}-END', f'- 适用：APPLIES-{n}-END', f'- 为什么：WHY-{n}-END',
         f'- 这样做是对的：EXAMPLE-{n}-END', *([f'- {mark}'] if mark else []),
         f'- Seen {len(seen)}×: ' + ' · '.join(f'#{pr}' for pr in seen)]) + '\n')
print('# 项目复盘经验\n\n以下经验仅适用于本项目。\n\n'
      f'<!-- next-id: {max(ids, default=0) + 1} -->\n\n'
      + '\n'.join(f'## {name}\n\n' + '\n'.join(sections[k] + [''])
                  for k, name in (('', '硬规则'), ('c', '待确认'), ('w', '观察中'))).rstrip('\n'))
