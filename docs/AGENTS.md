# docs/AGENTS.md

Rules for the **external user documents** — the pages people outside this repo read to install,
configure and use cavil-loop. Read this before editing any of them. It is written for agents and
exists in English only (like the root [AGENTS.md](../AGENTS.md)); the rest of the root AGENTS.md still
applies.

## Which files these rules cover

| Covered (external user documents) | Not covered (internal, keep their history) |
|---|---|
| `README.md` / `README.zh.md` | `docs/retrospectives/` — reports written by the post-merge retrospective |
| `CONTRIBUTING.md` / `CONTRIBUTING.zh.md` | `docs/design/` — mock-ups that old issue comments link to by URL |
| every `*.md` directly under `docs/` (one English + one `.zh.md` copy each), except this file | every `AGENTS.md`, including this one |
| their pictures: `docs/images/`, `docs/client-screens/`, `docs/logo/`, `docs/github_project.png` (the README's first picture) | `prompts/` and `.agents/` (templates, `lessons.md`, `review.extra.md`) |

The list is computed in one place, `external_docs` in `tests/lib/doc_links.py`; the checks below
use it. A new page directly under `docs/` is covered automatically — give it both language copies.

## How to write them

- **Say how it works now.** No history of how it got there: no "at first … later changed to …",
  no "since GitHub#N", no "before the rename it was …". A compatibility fact that still holds is
  stated as a present fact ("installs from before the rename keep the path X working"), without
  the story behind it.
- **No issue or PR numbers** (`GitHub#N`, `PR #N`, `#N` pointing at this repo's work). A link
  to an issue a reader should follow today (for example a feature still in progress) is fine.
- **Core outside, details folded.** Under each heading, one to three sentences a reader can stop
  at: what it is, whether it is on by default, how to turn it on or off. Rules, edge cases,
  long commands and long tables each go into their own folded block:

  ```html
  <details><summary>Details: what happens when the read fails</summary>

  …markdown…

  </details>
  ```

  Leave the blank line after `<summary>…</summary>` — without it GitHub does not render the
  markdown inside.
- **Headings never go inside a folded block.** `##` / `###` headings are link targets (other
  docs, templates and AGENTS.md link to them); a heading inside `<details>` is hidden until
  someone opens the block.
- **Both languages say the same thing.** Change `x.md` and `x.zh.md` in the same commit.
- **In the orchestration guide, upper case is for settings and the tool's variables only.** This
  applies to `docs/orchestration.md` / `docs/orchestration.zh.md` alone — the only documents whose
  upper-case names are checked. In an example script there (a hook, a command block), the
  script's own variables are written in lower case (`port=5555`, `dir="$WORKTREE"`); an
  upper-case name always means a setting from the config example or a variable the tool passes
  in. `tests/orchestration-docs.test.sh` relies on this: it does not try to work out from the
  text when a shell assignment takes effect (indentation, subshells, command-prefix assignments
  and commented-out lines made every such guess wrong in both directions), it checks every
  upper-case name it sees. Other documents' command blocks are not bound by it (the operations
  guide's verbatim blocks keep names like `KEY=…` / `CONF=…`, and tests run them as written).

## Where the reasons go

Design reasons, rejected alternatives and the history of a behaviour belong in the root
[AGENTS.md](../AGENTS.md) or in a comment next to the code — not in these documents. Agents
reading AGENTS.md need that trail; a user reading the docs does not.

## When a document must change

- A change to anything a user can see — behaviour, a default, a setting, a command, a label —
  updates the matching external document, both languages, in the same PR.
- Renaming or removing a heading means updating every link to it in the whole repository
  (other docs, `prompts/`, every AGENTS.md) in the same PR. The link check below finds them.
- A command block that a test runs verbatim (wrapped in `<!-- …:begin -->` / `<!-- …:end -->`
  markers) is moved as a whole and changed in both languages together; the tests compare the
  two copies.
- The explainer diagrams in `docs/images/` are generated: change `scripts/doc-diagrams/gen.py`,
  run `python3 scripts/doc-diagrams/gen.py`, commit the output.

## Checks

| What | Where | Run |
|---|---|---|
| Every relative link and `#anchor` in the external documents resolves; so do the links in `prompts/`, `.agents/` and every AGENTS.md that point at them; every external document has its other-language copy | `tests/doc-links.test.sh` (parser: `tests/lib/doc_links.py`, shared with `tests/client-docs.test.sh`) | `bash tests/doc-links.test.sh` |
| The client guide's screenshots, structure and network-boundary wording | `tests/client-docs.test.sh` | `bash tests/client-docs.test.sh` |
| The diagrams equal the generator's output, animate correctly, and each page references its own language's pictures | `tests/doc-diagrams.test.sh` | `bash tests/doc-diagrams.test.sh` |
| The orchestration guide names only real settings, and its example commands run as written | `tests/orchestration-docs.test.sh` | `bash tests/orchestration-docs.test.sh` |
| No issue / PR number in any external document (`GitHub#N`, `PR #N`, `owner/repo#N`, a parenthesised `(#N)`), command blocks included; internal files keep theirs | `tests/doc-numbers.test.sh` (`--numbers`, the `NUMBER` pattern in `tests/lib/doc_links.py`) | `bash tests/doc-numbers.test.sh` |

All of them are `# kind: guard` tests: they run in `bash tests/run.sh --quick`, on every PR and
in the pre-commit hook.

The number check deliberately lets two forms through, because telling them from a history
reference needs a reader: a bare `#42` (the README's worked example, a search example, "sort key
#1") and a link whose text is the number (`[#628](https://github.com/…/issues/628)`, a feature
still in progress). The reviewer checks those by reading.

The "no history narrative" rule is **not** checked by a text test: phrases like "at first" or
"后来" appear in plenty of legitimate sentences, and every pattern tried raised more false alarms
than real hits. The reviewer checks it by reading.

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L476**（踩过 2 次，最近 PR 642）按现状改写外部文档时，除搜 issue / PR 编号外，逐篇查首发版本、历史方案取舍等不带编号的演变叙述，并核对折叠区外是否只留核心句。
- **L356**（踩过 1 次，最近 PR 652）凭 issue 事件记录判断标签或开关状态时，按记录内顺序推出最终状态（加上或摘掉、关闭或重开），与当前读到的标签和开关逐项核对，对不上按未知处理、不写。
- **L468**（踩过 1 次，最近 PR 652）按评论线程认 agent 交付时，把首次开 PR、交付只写在正文且没有任何评论也当成一种交付依据，给出读取标记和发布结果，并用零评论线程走读取到发结论。
- **L477**（踩过 1 次，最近 PR 629）合入主干后、交付前，逐项核对客户端指南「正在开发中」清单里的 issue 是否仍开着，已合入的功能改写到对应章节。
- **L465**（踩过 1 次，最近 PR 618）首页或文档引用、重拍客户端截图前，打开成图，把标签颜色与仓库现在的标签逐个核对；录制数据过期就在截图脚本的换色表里改，不手改录制数据。
<!-- cavil-loop:pitfalls:end -->
