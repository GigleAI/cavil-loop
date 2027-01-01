# Design

> **English** · [中文](architecture.zh.md)

## Label state machine (five states)

Every issue and PR moves through five labels. You hand work to the agent with `pending/agent`; the daemon and the worker move the rest, and you never need to attach to a session to see where an item stands.

| Label | Set by | Meaning |
|-------|--------|---------|
| `pending/agent` | You | Wait for the agent to pick it up (issue waiting for dispatch / PR has review feedback to address) |
| `doing/agent`   | Daemon | Daemon is dispatching / worker tmux is running |
| `pending/human` | Worker / daemon | Wait for you to review / merge / decide |
| `pending/PR`    | Worker (when opening a PR) | Issue work moved to the PR for tracking; go look at the PR |
| `Done`          | Daemon (auto-cleanup) | On a PR once merged; on an issue once it is **closed as completed** |

<details><summary>Details: when an issue gets <code>Done</code></summary>

An issue gets `Done` when it is closed as completed — by a `Closes #N` merge, or by you closing it by hand with "Close as completed", which also strips leftover workflow labels. Closing an issue is always your call; the daemon never closes one. Issues closed as "not planned" / "duplicate" get no `Done`.

</details>

<details><summary>Details: the optional labels</summary>

- `pending/review` — the review gate, see [operations](operations.md#optional-cross-review-gate-off-by-default).
- `pending/merge` (only with the autopilot label configured) — on a PR: "review passed, waiting for the daemon to check and merge".
- `pending/blocked` (on unless `LABEL_PENDING_BLOCKED` is set to an empty value) — "waiting for another issue / PR (of this repo, or of a repo on the trusted list); the daemon puts it back on `pending/agent` once every prerequisite is done". With `LOOP_ACCOUNT_DEDICATED=true` the agent may put `pending/human` on as well to tell people something, and the item still resumes by itself; a `pending/human` a person puts on still stops it.
- `pending/later` (on unless `LABEL_PENDING_LATER` is set to an empty value) — "parked: never picked up automatically; a trigger label still dispatches it".
- The autopilot *mode* label itself, on an issue or on an existing PR. The daemon never removes a label a maintainer added — it only copies the issue's label onto the bound PR and takes that copy back once the authorization is gone. Its merge closes an autopilot issue, which then carries `Done` plus `pending/human` as a reminder for a human to look at; sub-issues split from it inherit its autopilot. See [operations](operations.md#autopilot-label-autopilot).

</details>

### PR↔Issue closure: decided at design time

The worker's design proposal picks one of two shapes, and you confirm it before any code is written: **A** — one PR closes the issue; **B** — the issue is split into sub-issues, each with its own PR. "One PR or several" is a design-time agreement, not the worker's default.

| Scenario | PR body uses | Issue state at merge | Daemon auto-cleanup |
|----------|--------------|----------------------|---------------------|
| **A. One PR**: one PR fully resolves the issue | `Closes #N` | GitHub auto-closes | Issue gets `Done` (in sync with the PR) |
| **B. Split into sub-issues**: more than one PR is needed | No PR on the parent; each sub-issue's PR uses `Closes #<sub>` | Parent stays open as the overview (`pending/PR`) | Each sub-issue gets `Done`; when **all** of them are closed the parent flips to `pending/human` with a summary comment. The daemon never closes the parent |

<details><summary>Details: why sub-issues and not several PRs on one issue</summary>

The whole tool is "one number = one branch = one worktree = one session". Several `Refs #N` PRs on one issue would leave the follow-up PR existing only as a sentence in a comment — nothing to queue, label or track — and it would have to reuse a branch / worktree the merge hook considers finished. A sub-issue has its own number, so dispatch / worktree / cleanup / weekly report apply unchanged.

An issue that already had one `Refs` PR merged with work remaining gets its remainder split into sub-issues on its next dispatch. `Refs #N` PRs opened by hand are handled as usual (issue → `pending/human` on merge).

</details>

<details><summary>Details: how a split runs</summary>

1. After you confirm B, the worker (`issue-comment.template.md` § A-split) creates each sub-issue, links it under the parent via the sub-issue API, and copies priority / Project iteration from the parent. Sub-issues with no prerequisite get `pending/agent` right away; ones that depend on another get `pending/human` — label them once the prerequisite merges. With the waiting label on (the default unless `LABEL_PENDING_BLOCKED` is set to an empty value) they get `pending/blocked` plus a prerequisite marker instead, and the daemon flips them to `pending/agent` by itself once the prerequisite merges
2. A sub-issue skips the design round: `dispatch-new-issue.sh` renders the development prompt (`issue-comment` + `sub-issue.template.md`) instead of the design one, **only if** all three hold — GitHub says it has a parent in this repo, its body carries `<!-- agent-split-from: #<parent> -->` naming that parent, and it was created by the write identity (bot). Any check failing (or erroring) falls back to the normal design round
3. The merge hook **unconditionally enqueues** the merged PR's issue (`state.json` `split_rollup_queue`) — whether it is actually closed is read by the rollup itself, because the hook's own state read falls back to OPEN on error; every tick drains the queue through `sub_issue_rollup`. The queue exists because the merged PR is already in `cleaned_prs` and will never be rescanned — a transient failure on the last sub-issue would otherwise leave the parent un-summarised forever. Any read or write failure keeps the entry for the next tick (up to `SUB_ISSUE_ROLLUP_MAX_TRIES`, default 30). Comment and label are tracked separately (`split_rollup_commented` / `split_rollups`), so a retry after a failed label flip does not post the comment twice. "All closed" is only concluded from a list known to be complete: it must contain the sub-issue that just closed, and its length must equal the parent's own `sub_issues_summary.total` — otherwise it is treated as not refreshed yet and retried. The merged issue's own comment and labels come from the merge hand-over (next section), which also never guesses a state it could not read

</details>

### After a merge: what is left to do, and who does it

A PR body says what still has to happen after the merge — a data migration after deploy, a manual check, a switch to turn on — between two marker lines, one item per line with who, what and how it is triggered:

```text
<!-- merge-followup:begin -->
- 谁做：维护者 ｜ 做什么：run `scripts/migrate-x.sql` on production ｜ 怎么触发：by hand once this PR is deployed
<!-- merge-followup:end -->
```

or a single line `<!-- merge-followup:none -->` when nothing is left. In the PR body it stays a list, one thing per item; a table between the markers counts as a wrong format. Workers are told to write it on every PR and reviewers check it. After the merge the daemon posts **one** comment on the issue the PR belongs to (on the PR itself when it belongs to no issue), listing every follow-up of that issue that has not ended — one table per PR, one row per item (who / what / when), whatever was confirmed as already executed before the merge in an extra column — and hands it to a human: the issue gets `Done` plus `pending/human` as a reminder, whether the merge closed it or it is still open. A follow-up ends only when a maintainer closes the issue by hand after that PR's merge — being closed by the merge itself does not count. The external requester bot is told "需求已完成" only when the evidence says nothing is left; otherwise it is told the request still has follow-ups, or that a maintainer will confirm.

<details><summary>Details: carry execution acknowledgements into the reminder</summary>

Before merging, a human with write access can comment on the PR with a single line, starting at the beginning of the line, `已执行：<exact 做什么 text>` or `已执行：` followed by one exact backtick-quoted file path from that action. The reminder carries that acknowledgement and its source link forward for that task only; a file acknowledgement leaves the other steps and verification pending. A bare `已执行`, quoted text, indented or fenced examples, bots, untrusted authors and replies edited after the merge do not confirm a task. These acknowledgements record execution, not successful verification, and do not replace user acceptance or the maintainer closing the issue.

</details>

| What the merged PR's body says | Issue still open | Issue closed |
|---|---|---|
| Follow-ups listed (or the markers are written wrong — the original text is quoted for a human to check) | Checklist comment, `pending/human` + `Done` | Checklist comment, `Done` + `pending/human` |
| `merge-followup:none` | "Merged, no follow-ups; closing is your call", `pending/human` + `Done` | `Done`, no comment |
| Nothing written | "Merged, the PR did not say", `pending/human` + `Done` | `Done`, no comment |

<details><summary>Details: how the hand-over runs</summary>

- **Markers count only on a line of their own**, outside code blocks and quotes — an example pasted in a code block is not a registration. Anything other than one well-formed list or one `none` (both, two begins, an item missing a field) is "written wrong": every marker's surrounding text is quoted (at most 4000 characters) with a pointer to the PR body.
- **One comment per issue, covering every PR**: each new merge on the same issue produces a new comment that lists the follow-ups of every earlier PR that has not ended, newest merge first. Nothing is posted twice: every comment carries a marker with a fingerprint of its content, and a comment whose post call failed is found by that marker on the next round instead of being posted again.
- **The local clean-up comes first**, as before: the comment and the labels wait until the merged PR's worktree and session are cleaned up (or the clean-up is given up because the PR has left the last 30 merged PRs). Rounds spent waiting are not counted as failures.
- **A PR whose body cannot be read** is listed as "body unreadable, follow-ups unknown" and re-read every round for 30 rounds, then every 30 rounds; once read, a new full comment follows. If its branch name does not tell which issue it belongs to either, after 30 rounds the reminder goes on the PR itself (comment + `pending/human`), its worktree is not cleaned up (check what is left by hand), and until the reminder is confirmed no later PR's bot notice says "完成".
- **Labels** are written one at a time, re-reading the issue before each write and checking it after — the one exception is an issue that stays open, which gets `pending/human` and `Done` in a single request (next point); an issue that already carries a new round's workflow label keeps its labels (the comment is still posted). An autopilot merge posts its description (the PR's summary block and the merge basis) as part of the same comment.
- **An issue that stays open** gets `pending/human` and `Done` in one request, then loses `pending/PR`. On an open issue `Done` does not count as a new round; when someone dispatches the issue again (adds `pending/agent`), the claim removes `Done` with the trigger label (PRs keep theirs). The request is sent at most twice per merge: a second time only when GitHub's answer carries a 4xx status and a complete read-back shows neither label on the issue afterwards. Any other unclear outcome — a server error, no answer, a read-back that fails, is incomplete or shows only one of the two, a restart in between — stops the hand-over for that issue: no further label is added and `pending/PR` stays, and the log and the hand-over record list the workflow labels left on it. This never re-adds a reminder a maintainer has just removed; the comment is posted either way. The record lives until another PR is merged into the issue, so a hand-over repeated after the PR's own labels failed does not send the request again. An issue whose reminder was already there before the merge (an earlier merge, or a maintainer's) is left as it is.
- **The merged PR's own labels**: it gets `Done`, loses the workflow labels it carried before the merge, and — when a reminder is due — gets `pending/human` last, one write at a time in the same way. Because the reminder always comes last, a `pending/human` the loop account added after the merge on a PR that already has `Done` and no other workflow label is the finished state; any other workflow label added after the merge (by someone else, or by the loop account on a PR that is not in that state) means a new round, and the PR's labels are left alone. When it cannot tell who added a label or when (a missing event, or the account cannot be read), it writes nothing and retries next round.
- **The bot notice** is computed from the same conclusion as the comment, twice from fresh reads, and sent only when both agree; it waits until the issue's comment and labels are confirmed.
- With `AUTO_CLEANUP_ON_MERGE=false` the hand-over still runs; only the local clean-up is skipped (the comment and labels do not wait for it).
- Every step that cannot read what it needs writes nothing and is retried next round: the next round reads again. The open issue's label request is the exception — once sent, a failed read is never a reason to send it again; the next round only reads, then stops as described above; after 30 failed rounds the issue is set aside until another PR is merged into it.

</details>

### State flow

```
New issue ──────────────────► label: pending/human (default, waiting for you to triage)
   │
   │ You add label: pending/agent
   ▼
pending/agent ──► daemon dispatch ──► label: doing/agent   ← visible in GitHub UI live
                                              │
                                              │ worker does work (branch / write code / run tests / push / open PR with `Closes #N`)
                                              ▼
                                       worker done →
                                          - PR  : pending/human
                                          - Issue: pending/PR (work transferred to PR for tracking)
                                              │
                                              ▼
                                       PR(pending/human) → you review
                                              │
                                              ▼ (you merge the PR)
                                       daemon auto-cleanup →
                                          - PR  : Done (PR closure)
                                          - Issue: closed by `Closes #N` → Done
                                          - Issue you close by hand as completed → Done (workflow labels stripped)
                                          - Sub-issue closed → if every sibling is closed too,
                                            parent issue → pending/human (you decide whether to close it)
```

Review converges instead of digging deeper each round: the first round after the last human action lists every problem it finds, later rounds only re-check that list and the fix. A project can write its own review standard in a `REVIEW.md` at its repository root.

<details><summary>Details: what later rounds look at, what bounces</summary>

The first review round after the last human action lists every problem it can find, numbered; later rounds only check that list item by item plus the fix itself — what changed between the commit the previous round reviewed and the current one, with whatever a plain merge of the base brought in subtracted (`scripts/review-scope.sh`; anything it cannot work out means a full review again). Suggestions (wording, naming, readability) never bounce; failed checks, conflicts, a broken hard rule, security and data loss always do. The reviewer still runs the fast tests itself; slow tests (browser, cloud preview, the whole suite, commands listed for the queue) are not rerun in full when a trustworthy passing result exists. The reviewer gets a project's `REVIEW.md` in full, workers get a pointer to it. The full decision table: [operations](operations.md#review-converges-everything-in-round-one-then-only-the-fixes).

</details>

A PR is never handed on while it conflicts with its base: the worker test-merges before every hand-off, and while a PR waits at `pending/human` the daemon can hand a recently updated one back to the worker when its base moves. That re-check is off by default (`PENDING_HUMAN_CONFLICT_AUTOFIX_DAYS=0`): GitHub already shows the conflict on the PR page, so the daemon neither checks nor comments; set the number of days to turn it on.

<details><summary>Details: the worker's conflict check before a hand-off</summary>

Every time a worker is about to flip a PR to `pending/review` / `pending/human` — first PR, rework round, even a pure discussion round (a round where the human only asked a question is the exception, below) — it test-merges the PR's latest pushed commit against the PR's base branch (`git merge-tree`, no working-tree change, no commit). On a conflict it merges the base in (never rebase / force-push), resolves it, runs only the tests of the files it resolved by hand and of anything it changed to follow the base (tests that already ran are not repeated; the checks started by the push cover the rest), pushes, then hands on; if it cannot resolve it, it aborts the merge and hands the PR to `pending/human` with the conflicting files listed. Being merely *behind* the base is not merged. The reviewer runs the same check before posting its verdict and fails a conflicting PR back to the worker, since it never pushes. A PR that starts conflicting *after* it reached `pending/human` is caught by the daemon instead — next block.

</details>

<details><summary>Details: the daemon's re-check of a PR waiting for you</summary>

While a PR sits at `pending/human` (and carries no `doing/agent` / trigger label — a review-capped PR waiting on your call is left alone), every tick compares the latest commit of its base branch (`git ls-remote`, which costs no GitHub API quota) and the PR's own head commit with the pair it last judged. Only when that pair changed does it judge that one PR, locally: fetch the base and `refs/pull/N/head` into the main checkout's object store (`--no-write-fetch-head --refmap=`, so no ref — not even `origin/<base>` — moves and the working tree is untouched) and run the same `git merge-tree --write-tree` test as the worker's hand-off check. A clean PR costs no GitHub API call at all; a conflicting one costs a `GET /pulls/N` (fresh state and labels) before each write to GitHub. That is about once per PR per base move, never per tick. A conflict is handled once per PR head commit:

| PR | What the daemon does |
|---|---|
| default (`PENDING_HUMAN_CONFLICT_AUTOFIX_DAYS=0`) | nothing: no check, no comment, label unchanged. GitHub shows the conflict on the PR page; relabel `pending/agent` yourself to have it fixed |
| `PENDING_HUMAN_CONFLICT_AUTOFIX_DAYS` set to N > 0, updated within N days, same repository | one comment, then label `pending/human` → `pending/agent` (or the fable / extra trigger label it was last dispatched with); the worker merges the base in and hands back as usual |
| N > 0 but older than N days, or from a fork | no comment, label unchanged; the commit is only recorded locally as handled |

GitHub's own `mergeable` field is deliberately not used. It is computed lazily and goes stale: measured on a real PR, `mergeable: true / clean` came from a test merge against a `main` three commits old, and asking four more times over 80 seconds did not recompute it; other PRs sat at `null / unknown`.

"Can't tell" never counts as "no conflict": a failed fetch, a missing object or a `merge-tree` error is retried next tick, at most `PENDING_HUMAN_CONFLICT_MAX_TRIES` (default 10) times per pair. If the base commit cannot be read, the tick checks nothing. Right before writing, the daemon re-reads the PR and requires every identity it acted on to still hold — open and not merged, same base branch, same head commit, same same-repo/fork status, still `pending/human` with no busy label; a missing field counts as a mismatch (a closed PR keeps its labels, so labels alone cannot stand in for "open"). On any mismatch it writes nothing, does not mark the commit handled, and judges the PR afresh next tick. It re-reads again between the comment and the label change, so a maintainer who relabels the PR in that gap (for example to `pending/review`) is not overridden: the label waits, and is added on a later tick only once the PR is back at `pending/human` alone. If the label change fails, the next tick re-checks the PR and retries it, without a second comment; the daemon records the pending label change before it posts the comment, so a crash right after the comment is resumed too. If by the next try the PR no longer conflicts (its base moved, it was retargeted to a clean branch, or it got a new commit), it is not handed back; if the same commit conflicts again later, it is judged afresh and, when handed back, the latest such comment is reused only if it names the current target branch — otherwise a new comment names the current one.

<details><summary>Details: an incomplete answer from GitHub</summary>

A re-read that comes back incomplete — a missing or wrongly typed state, merged flag, head commit, base branch, source repository (also when a deleted fork leaves it empty), label list, a label without a name, or an unreadable update time when the age decides — is not a verdict; neither is a failed read while a posted hand-back waits for its label change. Nothing is written or marked handled; the PR is re-read on each of the next `PENDING_HUMAN_CONFLICT_MAX_TRIES` ticks, then once every that many ticks, and never given up on, so it is handed back as soon as GitHub answers in full. A comment already posted whose label change is still pending is completed without looking at the update time.

</details>

The comment carries a hidden marker with the head commit (`mode=worker`); a marker already on the PR means the commit was handled (state lost, or another machine got there first), so it is not repeated. Reminder comments posted by older versions carry `mode=remind` and still count as handled, so they are never escalated into an auto-fix. Per-PR progress lives in `state.json` `pr_conflict`.

</details>

When a human only asks a question on an issue or PR, the agent answers in that thread and stops: no code, no push, no merging the base, no review, on autopilot items too. Only that item goes back to `pending/human` (an issue that already has a PR goes back to `pending/PR`). Handed back with no new comment, the agent carries on from where it was, once, but only when nothing changed since the answer; otherwise it asks for a comment 「继续」 ("continue").

<details><summary>Details: what "nothing changed" means</summary>

The answer carries a hidden record made by `scripts/feedback-fingerprint.sh` from one read of the item: content fingerprints of every piece of human feedback (maintainers and the requester bot; outside accounts do not count), the ticked options, the item itself (description, open / closed, labels other than the flow labels, a PR's head commit and base branch, an issue's open PRs), the loop account's flow comments, and the step to continue. On hand-back the same command compares: all equal → that step, done once (the skipped conflict handling then happens as usual); new or edited feedback → treated as this round's input; a changed item, deleted feedback, a missing or changed step record, changed flow comments, an old or broken record, or an incomplete read → the agent asks for 「继续」.

</details>

When a human's comment is a question that suggests a way ("could we use X to avoid Y?"), the agent first checks whether the suggestion works. If it does, the agent treats it as a change request, and the next comment that reaches a human quotes it and reports what was adopted and how it turned out. If one of them does not work, or review overturns a suggestion already adopted, the agent answers the human and stops; the other requests of that round go into a list of deferred items, and every reply while stopped carries that list. Handed back with no new comment, or asked only a follow-up question, it answers and stays stopped; once the human comments 「继续」 ("continue"), writes a new request or changes a ticked option, the agent handles the listed items and any new request against their current wording, then hands the work to review as usual.

> For multi-human + multi-agent workflows (label suffixes like `pending/agent/PM`, `pending/human/Alex`), see [collaboration.md](collaboration.md).

## Dispatch modes: label / greedy

`DISPATCH_MODE` switches what the daemon considers actionable. `label` (the default) only takes items carrying a trigger label; `greedy` takes every open issue / PR that no blocking label stops.

| | `label` (default) | `greedy` |
|---|---|---|
| Enters the queue | items carrying a trigger label (`pending/agent[/fable]`, `pending/review`) | every **open** issue / PR, unless a blocking label stops it |
| Blocking labels | — | `pending/human`, `doing/agent`, `Done`, `pending/PR`, `pending/review`, plus `GREEDY_SKIP_LABELS` |
| With nothing labelled | nothing happens | work starts immediately |
| Fits | a human picks what the agent works on | "anything filed here is work to do" |

> ⚠️ Under greedy, **anyone opening an issue immediately spends a worker's tokens** —
> anonymous outside users included on a public repo. Only enable it where "filed here
> means do it" is actually true.

<details><summary>Details: how the two modes combine, and how greedy closes its loop</summary>

The two are **not either/or**: in greedy mode the label passes still run first
(collection order: fable → default → review → greedy sweep), and whoever enqueues an
item first keeps it. So `pending/agent/fable` and `pending/review` still select their
own model / agent / template; greedy only sweeps up the rest with the default agent
and model. Sort keys (priority label → stage → waiting time) are identical in both.

In greedy mode the loop closes itself through the worker: dispatch flips
`doing/agent` (blocked), finishing flips `pending/human` (blocked) — so the same item
is never re-opened in a loop. If a worker dies before flipping, self-heal returns it
to the `pending/agent` queue. A worker that stopped empty-handed (no comment, no flip) while
its session is still alive is out of reach for both self-heal and the reaper; with
`STUCK_WORKER_QUIET_SECS` set the stuck-worker check handles it: one nudge → end the session
and redispatch → `pending/human` (see
[operations.md](operations.md#an-item-stays-on-doingagent-the-session-is-alive-nobody-is-working)).

</details>

## Re-entry and concurrency safety

Overlapping ticks, repeated dispatch and duplicate comments are ruled out by a lock, an immediate label flip and a per-item comment cursor:

- **flock**: `agent-poll.sh` uses `$STATE_DIR/poll.lock` to prevent simultaneous systemd ticks from colliding
- **Label flip is immediate on dispatch**: daemon sees `pending/agent` → dispatches → **first thing it does is flip to `doing/agent`**, and it reads the item back before handing the task over, so the worker always finds `doing/agent` in place when it starts. Once the task is handed over the daemon writes no more flow labels for that round. Next tick the daemon sees `doing/agent`, which isn't in the `pending/agent` scan set, so no re-dispatch
- **`doing/agent` is also a UI signal**: at a glance on GitHub you can tell "agent is working" (doing/agent) from "agent finished, waiting on you" (pending/human) — no need to attach tmux to know
- **state.json**: records the highest comment ID seen per PR, so the same comment is never dispatched twice
- **Active worker counting**: counts live workers via the tmux session naming convention; new tasks queue up when `MAX_CONCURRENT_WORKERS` is reached

## Poll pace: idle and failure backoff

A project that has been quiet for a day or more is polled less often (`POLL_BACKOFF_LADDER`), failed GitHub reads back off on their own ladder, and while backed off a cheap conditional request (`POLL_IDLE_PROBE`, on by default) brings a round forward as soon as something changes. This state only decides *whether* a tick talks to GitHub, never what it does; deleting that state file returns the project to full speed (which file that is: see the details below).

<details><summary>Details: what is saved, and the hard boundary</summary>

The scheduler wakes `agent-poll.sh` every `POLL_INTERVAL_SECS` and always will —
the script cannot change when its own alarm next rings, so the thing being saved
here is **API calls, not processes** (a process costs tens of milliseconds plus
one flock; calls are the scarce resource). What the backoff changes is the first
thing the script does after waking: decide whether to talk to GitHub at all.

**The hard boundary**: this state decides *whether this tick runs*, never *what
it does when it runs*. Who gets dispatched, whether the concurrency cap is full,
which session to reap — all of that is still read fresh from GitHub labels every
real poll. A corrupted pace file can only produce the wrong cadence; it cannot
produce a wrong dispatch or kill a live worker.

</details>

<details><summary>Details: the idle ladder and what counts as activity</summary>

**The ladder is keyed on how long the project has been quiet**, not on how many
idle polls have gone by (`POLL_BACKOFF_LADDER`, `<quiet secs>:<interval secs>`):

| Quiet for | Poll every | vs. a 60s tick |
|---|---|---|
| under 1 day | no backoff, every tick | 1x |
| 1–3 days | 5 min | 1/5 |
| 3–7 days | 10 min | 1/10 |
| 7 days or more | 30 min | 1/30 |

The top tier is "no gate at all", not "at most once per `POLL_INTERVAL_SECS`" —
an instance whose timer drop-in ticks faster than that keeps its cadence.

Any of these resets the quiet timer to zero on the spot: the daemon did
something (dispatch, self-heal, reap, cleanup); a worker is still running
(`doing/agent` on GitHub, or a live worker tmux session here); the queue has work
waiting even if the concurrency cap blocked it; or the repo changed. "Changed" is
a fingerprint over the rows this poll actually considered — number, updated_at
and labels for items carrying a label the daemon reacts to, plus bare membership
for every other open item so that a merge or a close still registers. It is
computed from the snapshot this tick already fetched, so it costs no extra call.

That fingerprint is also how multi-host setups stay independent: in label mode
another machine's churn on labels this machine does not watch will not wake it.
**Greedy mode cannot isolate** — a greedy candidate set is by definition every
open item in the repo, so everything is in scope. That is greedy's semantics, not
a bug.

</details>

<details><summary>Details: failure backoff</summary>

**Failing to read GitHub is not the same as having nothing to do.** Failures run
their own ladder — starting at `POLL_INTERVAL_SECS`, doubling on each further
failure, capped at `POLL_FAIL_BACKOFF_MAX_SECS` — and
deliberately **freeze** the quiet timer, so an outage never slows a busy project
down and recovery resumes at the pre-outage tier. Measured over 88 hours in which
every read failed with a 403 "account suspended": five projects ran 30040 polls;
the same window under this ladder is 905.

</details>

<details><summary>Details: three defences against a bad local file</summary>

All three fail *open* (broken state means poll, never means wait):

| Defence | What it covers |
|---|---|
| Heartbeat (`POLL_FORCE_SYNC_SECS`) | More than this since the last successful GitHub read → poll unconditionally, whatever the ladder, the fingerprint, or a bug in this logic says. It does **not** override the failure ladder: re-reading GitHub is precisely what that ladder exists to avoid, and a failure state is self-evident rather than inferred. |
| Only a state the writer could have produced | Before any decision to wait, the file must pass two tests. Each numeric field is checked for character class *and* digit width, since bash arithmetic silently wraps an oversized all-digit value into a plausible-looking timestamp. Then the fields are checked against each other: the writer always leaves `last_active <= last_poll <= next_due <= last_poll + the cap for whichever ladder it used`, so anything else cannot have come from this program and counts as corrupt. Corrupt means "due now"; the next real poll rewrites the file clean. |
| Two timestamps | Bash has no monotonic clock (`date +%s` is wall time), so both "next due" and "last polled" are stored. Clock jumps forward → poll; jumps backward → state is untrustworthy → poll; file cannot be written (full/read-only disk) → every tick polls, as if there were no backoff. |

</details>

<details><summary>Details: the idle probe (<code>POLL_IDLE_PROBE</code>)</summary>

Backoff saves calls at the price of a quiet project only noticing a new
`pending/agent` at its next tier. So while backed off, each tick that would be
skipped first sends one conditional request:
`issues?state=all&sort=updated&direction=desc&per_page=1` with the last ETag. Any
item whose updated time changes moves to the top and the ETag changes with it.
Unchanged → `304`, which does not count against the primary rate limit when
authenticated → skip as before; `200` → run a full poll now; unreachable, an
unexpected status, a broken local tag → poll too (fail open). A new tag is stored
as pending and only committed once that round has read GitHub in full —
committing first and then failing mid-round would make the next probe answer 304
and swallow the change. Not sent when not backed off, nor during failure backoff.

It only decides whether a tick runs, and can only bring a round forward, never
delay one; whether the woken round counts as activity is still the fingerprint's
call (an unrelated change elsewhere costs one round and leaves the tier alone).
It sees changes that bump an item's updated time (measured: adding / removing a
label, a new comment, a line-by-line review comment, a push and close / merge
all do — the review comment shows up about 10 s late on GitHub's side; being
cross-referenced does **not**). It does not see new commits on the base branch
or CI results — those wait for a full poll, so while the probe is on
full polls are additionally capped at `POLL_IDLE_PROBE_MAX_SECS` (default 600 s:
the 7-day tier goes from 30 to 10 minutes).

</details>

<details><summary>Details: where the state lives, and what runs outside the gate</summary>

The state is one file, separate from `state.json`, so deleting it returns the
project to full speed without losing the "which comments have I seen" cursors.
Which file: the path in `PACE_FILE` when the project's config or its scheduler
environment file sets it; otherwise `poll-pace.json` inside that project's
`STATE_DIR` (the default config puts it under `~/.local/state/cavil-loop/`, see
[operations → User-level state files](operations.md#user-level-state-files)).
Nothing has to be put back afterwards: the next tick polls at once and the daemon
writes a fresh file, so the project backs off again only after it has been quiet
again. A backed-off tick still writes one line to `poll.log`
saying which tier it is on and how long it will wait.

Two things run **outside** this gate on purpose. The first is the base-branch CI failure report
(`CI_FAILURE_REPORT_WORKFLOWS`, off by default — see
[operations.md](operations.md#report-a-failed-test-workflow-on-the-base-branch-off-by-default)).
`agent-poll.sh` calls it right after taking the poll lock and before the gate, so a red `main`
is reported within about five minutes even while the poller itself is backed off; it has its own
five-minute clock and failure backoff in `$STATE_DIR/ci-failure-report.json`, never reads or
writes `state.json`, and does nothing at all when the setting is empty. It runs under the lock
because it changes labels on its report issues, and its *do not dispatch* list is consulted at
every dispatch entry of the same round.

The project's own periodic check (`PROJECT_PATROL_CMD`, off by default — see
[operations.md](operations.md#run-the-projects-own-check-command-every-so-often-off-by-default)) is started from the
same place for the same reason. The poll only starts it in the background and goes on.

</details>

## When an agent hits its usage limit

Optional (`ENABLE_USAGE_LIMIT_PAUSE`). When a worker pane shows its subscription's usage-limit notice, the daemon stops dispatching to that agent until the reset time and hands the interrupted item to a human; the session itself is left alone. Details, limits and the manual lift: [operations](operations.md#agent-hit-its-usage-limit-pause-that-agent-hand-the-interrupted-item-to-a-human).

<details><summary>Details: what the daemon does</summary>

A usage limit shows up as a notice on the worker pane: the session stays alive, the label stays `doing/agent`, and none of the other safety nets apply (self-heal needs the session gone, the reaper needs the label gone). The daemon recognises the notice from the pane plus the session's own record, then (1) stops dispatching **to that agent** until the reset time — machine-wide, per agent and account directory, other agents carry on — and (2) comments on the interrupted item and moves it from `doing/agent` to `pending/human`. It does not touch the session. A human puts the trigger label back after the reset time; the next dispatch resumes the registered conversation.

</details>

## Worker session model

Each work item gets one git worktree, one tmux session and one agent process, all named after its number. A worker that dies is resumed into the same conversation on the next trigger, and the pane's output is kept in a log after the session ends.

- Each issue → one git worktree → one tmux session → one `claude -n issue<N> --dangerously-skip-permissions` process
- Naming: tmux session = `<TMUX_PREFIX>-issue<N>`, worktree = `<WORKTREE_BASE>/issue-<N>`, branch = `<BRANCH_PREFIX><N>`

<details><summary>Details: numbering, injection, roles, switching, resume, logs</summary>

- **Where N comes from for PR dispatch**: `pr_to_issue_num` runs a fallback chain — branch matches `<BRANCH_PREFIX>N` → use it; else PR body has `Closes/Fixes/Resolves/Refs #N` → use it; else fallback to the PR number itself. So an external PR or hand-opened meta PR (no `feature/issue-N` branch, no linked issue) still gets a stable N to drive worktree/session naming. GitHub-only assumption (issue/PR share namespace); see [AGENTS.md](../AGENTS.md#session--worktree--branch-naming) for cross-platform notes
- PR comment trigger: find the corresponding session, use `tmux load-buffer + paste-buffer -p` (bracketed paste) to inject the multi-line prompt, then `send-keys Enter` to submit
- **Two roles per work item**: every dispatch is either the `worker` role or the `review` role (derived from the prompt template kind). One tmux session still serves both, but the *model* conversations are kept apart — see "Session isolation" below.
- **Switching programs keeps the tmux session**: when a dispatch needs a different agent, model or role than the one running (e.g. coding → review), or the running program stops responding, the daemon does not delete the session. It stops the old program (process group TERM, then KILL — Claude ignores the SIGHUP tmux sends), starts the new one in the worker's own pane with `respawn-pane` (the pane is identified by the id recorded when the daemon created it, so panes a human split off are never touched; if the worker's pane is gone while a human's pane keeps the session open, the worker starts in a new window), and then restores "pane closes when its program exits". A terminal attached to the session stays attached and watches the new agent start; the scrollback and the session log carry on. A program that exits still takes the session with it, so "session gone = worker dead" holds.
- **Auto-resume**: if the worker session dies (`/quit` / restart / crash) and another trigger comes in, the dispatch script looks up the session id recorded for this `(work number, agent, role)` and resumes exactly that conversation (all context + tool history preserved); if there is none it starts fresh. User-initiated `/quit` in the middle of work doesn't lose progress.
- Session gone (and worktree also cleaned up) → automatically rebuilds the worktree from PR head branch + spawns a new session (applies the same resume logic above)
- **Pane log persistence**: each worker session opens with a `tmux pipe-pane` that appends pane output to `$SESSION_LOG_DIR/<tmux-session>.log` (default `$STATE_DIR/sessions/`). The file lives on after the tmux session exits — `cat` / `less` to review

</details>

> Where every artifact lives, how to look things up after the fact, and how to resume from a break point: see [persistence.md](persistence.md).

### Session isolation

When the reviewer runs the same CLI as the worker (`REVIEW_WORKER_AGENT` = `WORKER_AGENT`), both roles share one worktree, and "resume the latest conversation here" would hand each role the other's context. The daemon keeps one conversation per `(work number, agent, role)` so the review stays independent; review rounds 2..N reuse the review's own session, so the reviewer can check whether its earlier findings were addressed.

<details><summary>Details: what blocks each way of crossing roles</summary>

Every built-in agent resolves "resume" as *the most recent conversation in this
directory* — so the review would inherit the worker's context and stop being an
independent review, while the worker's next dispatch would inherit the review's.
Both directions are blocked:

| Mechanism | What it stops |
|---|---|
| `@worker_role` on the tmux session, compared in `tmux_session_matches_worker` | A review dispatch being *injected* into the worker's live session (injection never goes through the launch commands, so this is the only place that can catch it) |
| One session id per `(work number, agent, role)` in `$STATE_DIR/agent-sessions/` | Either role resuming the other's conversation |
| The `review` role never adopts an unregistered conversation | A first review picking up the worker's pre-existing session |
| The worker role adopts only conversations snapshotted in `.preexisting` | Any conversation created *after* role tracking began — whoever created it, we knew its role at the time — becoming adoptable because its registration went missing |
| A forced new session retires the old id instead of deleting it | The "resume died in 2s" fallback turning the reviewer's previous conversation into an unowned one |
| The post-launch read-back must prove the candidate was started with this dispatch's prompt | An earlier role's unclaimed session file landing inside this role's window and being claimed by it |
| Autopilot items with the outside-content protection on: only a session recorded in `.guarded` (started with the protection on) is resumed; any other is retired and a fresh one started, and a live one is not injected into | An old session that read outside accounts' original text — while the item was an ordinary one, or before the setting was turned on — being carried into an autopilot flow that is supposed to filter that text |

</details>

<details><summary>Details: when a driver cannot prove which session is its own</summary>

When a driver cannot pin an id at launch (codex) and the post-launch read-back
cannot prove which candidate is ours, that conversation stays unowned: nobody
adopts it (it is not in `.preexisting`), no later read-back claims it (it was
not started with that dispatch's prompt), the reason is recorded under
`.unresolved`, and the role starts a fresh session next round. That trades
context for never crossing roles, which is the direction this whole mechanism
exists to protect. Drivers opt in by implementing
three functions ([docs/drivers.md](drivers.md#optional-hooks-session-isolation));
a driver that doesn't only gets the "review always starts fresh" half.

</details>

### From a comment to the worker's prompt

Every dispatch stacks four layers into one prompt, fills in the placeholders, and hands it to the agent by pasting into the live session, resuming the role's conversation, or starting a fresh one. How a project replaces or extends the templates: [orchestration](orchestration.md#compose-prompt-templates-and-additions).

![How a comment becomes the worker's instructions: four layers stacked into one prompt, then pasted into a live session, resumed by number + role, or started fresh](images/prompt-assembly.en.svg)

<sub>No animation? [Static version](images/prompt-assembly.en.static.svg).</sub>

<details><summary>Details: the four layers and the three ways in</summary>

The layers, in order: the skill's base workflow template (a project may replace it wholesale with its own `<name>.template.md`), the skill's public lessons (`prompts/lessons.md`), the project's own lessons (at most 15 hard rules and 15 rules awaiting confirmation, those hit by the most PRs, without their examples and sighting records), and the project's additions (`<name>.extra.md`) — the last one wins on conflict. Placeholders such as issue number, branch and worktree are then filled in. Comment text is never pasted into the prompt; the worker reads it from GitHub itself, and every template tells it to treat that text as data.

The prompt then reaches the agent one of three ways: pasted into the worker's live tmux session (a review dispatch never lands in the coding session), passed to a resumed conversation looked up by `(work number, agent, role)`, or passed as the launch argument of a fresh session when there is nothing to resume (or the resume dies within seconds). See [Session isolation](#session-isolation) above.

With `ENABLE_ROUND_LOG` on (the default; `false` or an empty value turns it off), comments one agent leaves for another — a delivery handed to review, a review sending work back — are appended as sections of one *round log* comment instead of a new comment each; the worker then reads "the latest comment" as the latest unit of that view (every section is one unit). Comments to humans stay separate. See [Round log](operations.md#round-log-agent--agent-back-and-forth-in-one-comment-enable_round_log).

Projects can additionally install their own agent hooks — for example a Claude Code `PreToolUse` hook that injects directory rules before a file edit. That lives in the host project; cavil-loop does not ship or manage it. The right-hand column of the diagram (steps 5–6) shows one such hook as an example only.

</details>

## Design choice FAQ

Short answers to why the loop is built from worktrees, tmux, systemd templates and polling.

### Why git worktree

- Main working tree stays untouched, you can keep working on your own things in parallel
- Each issue gets its own directory, dependencies installed independently, no cross-contamination
- Removing a worktree doesn't affect git history

### Why tmux

- Claude Code is a TUI app, needs a pseudo-terminal
- Sessions can be reattached for you to watch progress / take over
- A dying session doesn't kill the worker process (well — Claude is a foreground process, so tmux dying does kill it; tmux is what keeps it alive)

### Why `paste-buffer -p` (bracketed paste)

A direct `send-keys` of a multi-line string would interpret each `\n` as Enter, submitting one message per line. `paste-buffer -p` uses the terminal's bracketed-paste protocol so the whole block is a single paste, which Claude Code (Ink/React-TUI) processes as one user message.

### Why systemd `@` template units

A single template service supports multiple project instances, so we don't install one per project. `%i` = instance key; `EnvironmentFile=%h/.config/cavil-loop/%i.conf` lets each instance read its own env.

### Why not just use Claude Code's `--from-pr`

Claude Code CLI has a `--from-pr` flag, but it depends on Anthropic's official GitHub App / Action flow. This project's "label + local daemon" approach exists specifically to **avoid that dependency**, so you can use your own machine + Max plan, no API key required.

### Why poll instead of subscribing to GitHub

GitHub has no subscription a local process can use, and its only push — a webhook — needs a public receiver set up by a repo admin. So the daemon polls, and while idle uses a conditional request that costs nothing when unchanged to bring pickup latency back to about one tick.

### Why this stack is cheap (vs webhook + Claude API)

The polling loop never calls a model, and workers run on your flat-rate CLI subscription rather than a per-token API key.

<details><summary>Details: where the tokens go</summary>

1. **The polling loop burns zero tokens**: `agent-poll.sh` running every 60 seconds is plain shell + `gh` API calls — **no model calls**. Idle = 0 token consumption. Only when it actually finds a `pending/agent` issue / PR does it dispatch to a Claude Code process.
2. **Dispatch goes through the Claude Code CLI, which is on your Max subscription**: workers are local `claude` CLI processes, billed under your Pro/Max plan; no API key, no per-token pricing. **This is why the weekly report's money column is a *list-price equivalent*, not a bill** — there is no per-token invoice to reconcile against, so the report shows the project's converted value and the flat subscription outlay as two separate rows and never divides one by the other. Versus the traditional webhook + Anthropic API approach (every trigger costs tokens), this is much cheaper long-term.

</details>
