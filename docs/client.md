# Cavil Loop client guide

> **English** · [中文](client.zh.md)

The Cavil Loop client is a desktop app (macOS, Windows) for managing GitHub issues and pull requests. It puts several repositories and GitHub Project boards into one window: each issue sits together with its linked PRs, items are split into columns or groups by flow / iteration / status / milestone, and the parent and blocking relations between issues are drawn as a dependency graph — across repositories too.

**It works on its own**: all it needs is a GitHub account. It does not need this repository's daemon, it does not need a GitHub Project, and it needs no command-line programs. When you want an AI to take on work, connect the repository to the daemon as described in [the last section](#optional-connect-the-daemon).

![The board: columns by flow, each PR under its linked issue](client-screens/board.png)

> This page covers what the app shows and does. The rules for changing its code, and how it is built, are in the developer notes [client/README.md](../client/README.md) (Chinese). **The interface is Chinese until you switch it**: Settings → "Language · 语言" turns it to English (see [Language](#language)). Button names below are given as the Chinese interface shows them, with their meaning in brackets; the English interface may word them a little differently.

## Contents

- [What you need](#what-you-need)
- [First run (the client on its own)](#first-run-the-client-on-its-own)
- [Sources](#sources)
- [Board](#board)
- [Table](#table)
- [Dependency graph](#dependency-graph)
- [Search, filters and view settings](#search-filters-and-view-settings)
- [Details, the floating panel and tabs](#details-the-floating-panel-and-tabs)
- [Making changes from the client](#making-changes-from-the-client)
- [Narrow windows and touchscreens](#narrow-windows-and-touchscreens)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Network, credentials and offline use](#network-credentials-and-offline-use)
- [Sync log](#sync-log)
- [Updates](#updates)
- [Language](#language)
- [Optional: connect the daemon](#optional-connect-the-daemon)
- [In progress](#in-progress)

## What you need

- A GitHub account that can see the repositories you want to manage.
- A Mac with macOS 14 or later, or a 64-bit (x64) Windows 10 / 11 PC. Stable releases come with an Apple-silicon and an Intel package (the current stable release has no Windows package yet); development builds come with all three (see [Updates](#updates)). On Windows the daemon itself cannot run (see [Optional: connect the daemon](#optional-connect-the-daemon)); everything else works the same.

## First run (the client on its own)

Download the client from this repository's [Releases](https://github.com/GigleAI/cavil-loop/releases) page, install it, sign in with GitHub and add one repository or Project as a source — that is all the client needs.

1. **Download**: the newest entry tagged `client/vX.Y.Z` that is **not** marked Pre-release; on a Mac the `.dmg` ending in `-arm64.dmg` (Apple silicon) or `-x64.dmg` (Intel), on Windows the file ending in `-windows-x64.exe` (when no stable entry has it yet, take it from the newest development build that does, marked Pre-release).
2. **Install**: on a Mac, open the dmg and drag the app into Applications, then allow the first launch; on Windows, run the `.exe`.
3. **Sign in**: open the app and click "用 GitHub 登录" (sign in with GitHub), then enter the short code it shows on the browser page that opens.
4. **Add a source**: the gear at the top right opens Settings → "数据来源" (sources); type `owner/repo` (or the repository's URL) or a GitHub Project's URL and click "添加" (add).
5. **Back to the board**: click "返回看板" (back to board). After a few seconds the repository's open issues and PRs are on the board.

<details><summary>Details: which file to download, allowing the first launch, sign-in, repositories without a Project</summary>

- **Which entry**: the newest entry tagged `client/vX.Y.Z` without the Pre-release mark is a stable client release. The entry marked Latest at the top of the page is the daemon's weekly release, not the client. **On Windows**, pick the newest entry whose files include `-windows-x64.exe`: when no stable entry has that file yet, take the newest development build that has it. To get the newest changes first, install a development build instead: the entries tagged `client/vX.Y.Z-dev.N` and marked Pre-release, with an Apple-silicon and an Intel dmg and a Windows installer.
- **Apple silicon or Intel?** Apple menu → About This Mac: a "Chip" line reading Apple M… means Apple silicon, a "Processor" line reading Intel means Intel.
- **macOS blocks the first launch**: allow it in one of the two ways the dmg window describes: System Settings → Privacy & Security → "Open Anyway", or double-click "复制放行命令" (copy the allow command) in the dmg and run the copied command in Terminal.
- **Windows**: the installer is not code-signed, so Windows shows "Windows protected your PC" (Microsoft Defender SmartScreen) the first time: click "More info", check that the app is "Cavil Loop" from this repository's Releases page, then "Run anyway". It installs for the current user only (no administrator needed) and adds a Start menu entry; updates later install themselves without this prompt.
- **Sign-in**: this is the client's own sign-in; approve it on the browser page. The credential goes into the macOS keychain (on Windows: Windows Credential Manager).
- **Picking a source**: instead of typing, click "从 GitHub 选…" (pick from GitHub) to choose among the repositories and Projects you can see.
- **With repositories only, no Project**: iteration and status are stored in a Project, not in the repository, so with columns by iteration or status every card lands in one column. The default "流程" (flow) columns go by labels and open / closed only and are not affected; you can also use columns by milestone, or the table grouped by repository / milestone; once you create a Project, add it under sources too.

</details>

![Settings → sources: one Project and one repository](client-screens/settings-sources.png)

## Sources

A source is a GitHub Project or a repository; add as many as you like under Settings → "数据来源" (sources). While the app is open it syncs about once a minute, and the refresh button or ⌘R syncs now; when an opened item's detail shows it newer on GitHub than the list's copy, that one item is updated in the list at once, without waiting for the next round; each page of a source is shown as soon as it is read; when a read fails half way, the pages it read stay shown and the rest keeps the previous copy, so items never "disappear".

<details><summary>Details: sources, merging, importing a saved web view, organization Projects</summary>

- **Two kinds**: a GitHub Project (`github.com/orgs/<org>/projects/<number>` or `github.com/users/<user>/projects/<number>`) and a repository (`owner/repo`). Settings → "数据来源" (sources) lists each one; switching its "在看板显示" (show on board) off hides its items from the board for the moment (the source keeps syncing; its row fades and says "看板上暂不显示" (hidden from the board)).
- **One item, one entry**: an issue that is in several sources is merged into one by `repo#number`. Iteration and status belong to each Project, so when two Projects disagree the item shows once in each column; the milestone belongs to the repository.
- **Importing a saved web view**: when you add a Project, the client reads one view saved on its GitHub page (the one in the URL if it ends in `/views/N`, else the first) and copies its layout, grouping, sort, columns and filter. This happens once; later changes on the web page are not followed. Whatever cannot be copied (grouping by a custom field, the roadmap layout, …) is listed at the top of the view.
- **An organization's Project cannot be read**: usually the organization restricts third-party apps and an owner has to approve. The developer notes explain it step by step in "[读不到组织的 Project 怎么办](../client/README.md#读不到组织的-project-怎么办401)" (when an organization's Project cannot be read).

</details>

<details><summary>Details: syncing, reading only what changed, GitHub's rate limit</summary>

- **Syncing**: the top bar shows when the client last checked. A source is shown as soon as it is read, without waiting for the round's other sources; while it is read, each page's items are updated in the list as soon as the page is in (added and updated, never removed). Only a source read to the end drops the items deleted or moved away on GitHub. When a read fails half way the status says it failed and was "only partly refreshed: N items updated, the rest is from HH:MM", and the next round reads again from where it started.
- **Sync stuck**: every 15 seconds the client looks at the sync in progress. After about 3 minutes with no progress at all, the dot in the top bar turns yellow and a few words follow "上次检查" (last checked; before any check succeeded, they show on their own): stuck while reading GitHub it says "同步卡住，已重来" (sync stuck, restarted) — the client gave that round up and syncs again at once; stuck at a step that would lose the sign-in or damage the data on this machine if cut short (renewing the sign-in, saving to this machine) it only says "同步卡住" (sync stuck) and waits for the step to end. Hover over it to see which step. The yellow stays until the next check succeeds. If it never ends, quit the client completely and open it again: on macOS press ⌘Q or use Quit in the menu, on Windows use "退出" (Quit) in the notification-area icon's menu; closing the window is not quitting, the client keeps running in the background. Time asleep does not count, so waking the computer does not set it off.
- **Reading only what changed**: each round first checks for changes: the board and repository checks are conditional REST requests — when nothing changed GitHub answers "not modified" (304), which does not count against the REST quota, a changed answer (200) costs 1 call; with a board, each round also counts the boards' items with one GraphQL query (about 1 point); once a check sees a change, only the changed items are read again — a large board is not read in full every minute. Full reads still happen regularly to catch what the checks cannot see: about every 10 minutes for a repository, about every 60 minutes for a board read by changes; a round with more than 100 changed items, an item taken off a board, or several failed reads of changes in a row reads in full right away. Hovering "last check" shows when each source was last read by changes and in full.
- **GitHub's rate limit**: the sync sends its requests one at a time (GitHub asks for that, to avoid its short-time limit) and keeps no quota of its own: GitHub's quota is shared by the whole account (per hour 5000 GraphQL points and 5000 REST calls), and the client reads as long as GitHub answers. Only when GitHub refuses with its rate limit does a yellow "GitHub rate limit (resumes HH:MM)" appear next to the refresh button; the board keeps what it showed, nothing more is sent until then, and reading resumes by itself. Its details say whether the hourly quota is used up or too many requests came in a short time, with GitHub's own words. While the quota is used up, other programs on the same account (command line, daemon) are refused too.

</details>

<details><summary>Details: the window's top row, light / dark, how Settings is laid out</summary>

- **The window's top row**: one row at the top of the window — logo, open tabs, search box, sync status, refresh, new (➕), settings, account; all of it stays while a detail tab is in front. The search box is small until used (it still shows the current search); click it or press `/` to widen it. On macOS this row is the window's title bar: the traffic lights sit at its left, drag an empty part to move the window, double-click it to zoom.
- **Light / dark**: Settings → "外观" (appearance) offers three choices: "跟随系统" (follow the system, the default — the window switches when the system does), "浅色" (light) and "深色" (dark). The choice takes effect at once for the board, table, graph, details and discussions and label colours, and on macOS for the title bar and menus too; it is kept on this computer and survives a restart.
- **How Settings is laid out**: the contents on the left come in two parts, "常用" (common) and "高级" (advanced). The common cards (language, appearance, sources, reminders, updates, local daemon, account) are shown at once; "流程标签" (flow labels), "顶栏计数" (view-bar counts), "快捷键" (shortcuts) and "远程 daemon" (remote daemon) sit in the "高级设置" (advanced settings) block at the bottom of the page, folded each time Settings opens — clicking one of them in the contents, or "在设置里改快捷键" in the shortcut list, opens the block first (on Windows the remote daemon counts as common). The less used options of a common card are under the card's own "高级": the reminder card's "切到 App 时收起全部系统通知", the local daemon's dependency checks (opened by itself while something is missing), the account card's sign-in method and Client ID (opened by itself while the Client ID is missing or does not fit). Each setting's explanation sits behind an ⓘ next to its name: it shows while the pointer is on it, while it has keyboard focus, or after a click; Esc or a second click hides it. Warnings, errors and "what pressing this does" stay in sight, and each card's longer explanation is still in the "▸" fold at its bottom.

</details>

## Board

The board puts items into columns by flow (the default for a new install), iteration, status or milestone — switch with "分列" (columns) on the view bar — with each PR under its linked issue. By flow, the five columns are "等人处理 / 运行中 / 未开始 / 稍后处理 / 已完成" (waiting for a person / running / not started / later / done), so you see at a glance what waits for you and what an agent is doing; by iteration, status or milestone, dragging a card to another column changes that value.

<details><summary>Details: columns, swimlanes, PRs under issues, what a card shows</summary>

- **Columns by flow**: each card goes into one column, by the label names of the item's own repository (Settings → "流程标签", flow labels); the first that holds decides: the "等人处理" (waiting for a person) label, open or closed (the reminders' rule) → 等人处理; closed / merged → 已完成; the "暂缓" (parked) label → 稍后处理; the "运行中" (running), "交给 agent" (hand to the agent) or "等前置" (waiting on a prerequisite) label, or any of "其他流程标签" (other flow labels, default `pending/*, doing/*, Done`) → 运行中; any other open item → 未开始. The "运行中" column holds more than the top bar's "运行中" number: the number counts only the "运行中" label, the column everything that is the agent's turn. With PRs under issues, an issue goes into the first of the columns of itself and its open PRs (an issue with `pending/PR` whose PR has `pending/human`: both in 等人处理). Which items are listed is still up to the search box and the two switches; the columns only decide where each goes: "显示已关闭" (show closed) has a switch of its own here, on by default, and with it off there is no 已完成 column; with "显示稍后处理" (show later) off, or the "暂缓" field left empty, there is no 稍后处理 column; when the search box itself names the state or the parked label, both columns are there. 已完成 can be long (the client keeps every closed item it has read); it follows the view's sort and scrolls inside the column. Cards cannot be dragged or moved ("移到…") here — hand over, wait on a prerequisite or park from the buttons in the detail. A client that saved a column mode before keeps it; pick "流程" under "分列" once.
- **Columns by iteration, status or milestone**: by iteration, ended iterations are folded into the leftmost column (click to open it); items without an iteration go to "无迭代" (no iteration). Dragging a card to "no iteration" clears it.
- **Swimlanes per repository** ("按仓库分泳道"): one row per repository, each scrolling sideways and folding on its own; the button next to a repository's name opens it in the browser.
- **PRs under their linked issue** (a switch in view settings, on by default): "linked" means GitHub's linked pull requests in the issue sidebar, plus any issue a PR body names with `Closes` / `Fixes` / `Resolves` / `Refs #N`. The PR is indented with "↳" and sits in the issue's column.
- **On a card**: repository and number (the number in bold; when the card is narrow only the repository is cut short), title, labels, iteration, author and assignee avatars, and which board a Project value comes from.
- **A card that waits**: an item with the "等前置" (waiting on a prerequisite) label says under its labels which issues / PRs it still waits for (unfinished ones only, three at most, then how many in all; from the prerequisite registration for the daemon and the sidebar's "Blocked by"), and the earliest start in this computer's time zone when one is registered. With the "等人处理" (waiting for a person) label on too, one more line: "有事要看，看完去掉 `pending/human`；等到后会自动继续" (something to read; it goes on by itself) is the agent telling you something; "已叫停，等到后也不会自动继续" (stopped) is a person's stop; "有 `pending/human`，没能确认会不会自动继续" (could not tell) means the record was not read in full, or the registration is by an account the client cannot confirm: look on GitHub.

</details>

## Table

The table lists items in groups (iteration, status, milestone, priority, repository or none), with PRs under their issue and sub-issues indented under their parent. An item and the PRs and sub-issues under it form one block: no line inside a block, a darker line between blocks, and every second block shaded light grey; once column widths have been dragged, the repository, iteration, status and milestone columns keep to one line, ending in "…" when the text does not fit, with the whole text shown on hover. Labels, assignees, iteration, status and milestone can be changed right in a cell. At the top of its left column, "收件箱" (inbox) and "最近完成" (recently done) each show a flat list of the items that concern you, newest update first.

![The table: grouped by repository, then by iteration; PRs under their issue, sub-issues indented with their progress](client-screens/table.png)

<details><summary>Details: inbox (waiting for me and GitHub notifications) and recently done, groups, columns, editing, folding, new issues, empty repositories</summary>

- **Inbox and recently done**: these two entries are always at the top of the table's left column, with the repository list below a line (turning "左侧按仓库切片" off hides only the repository list; a "全部" (all) entry then sits under the two and leads back to the ordinary table). Picking one replaces the table with a flat list — sub-issues are not indented; in the inbox a PR goes under its issue, see below — whatever the sort in view settings: with the lists' default groupings newest update first (the inbox in two groups, each in that order), regrouped as under "The inbox grouped" below, with the repository always shown as a column and a "序号" (No.) cell on the far left that counts the rows shown 1, 2, 3… (each group counts from 1, and an issue shown with its PR gets no number; only a count: it follows the order and the search, is saved nowhere, cannot be moved or resized, and a click on it opens the item like its title); the entry picked and the number of days are remembered on this machine; clicking the entry already picked goes back to the ordinary table. Both lists hold only the items within the conditions picked in the "只看我的" (only mine) panel, whether or not the view bar's switch is on, and nothing while the signed-in account is not known yet; the search box and "显示稍后处理" (show parked) still apply, "显示已关闭" (show closed) does not.
  - "收件箱" = the items carrying the waiting-for-a-human label (each repository's own name, `pending/human` by default), open or closed, plus the items with an unread GitHub notification that concerns you (mentioned, a reply, a review request, an assignment); those rows end with the reason, leave once opened in the app, come back with newer activity, and also leave once read on GitHub. Opened, it shows by default two groups: "待我处理" (waiting for me: the waiting items, with a count on the group's head) above "GitHub 通知" (GitHub notifications, no count); an item both waiting and notified is listed once, under "待我处理"; an empty group is not shown, and a click on a group's head folds it. A row listed because it waits for you leaves that waiting label out of its labels cell, whatever the inbox is grouped by — the row is there because of it; it is still ticked when you click the cell to change labels, and shows everywhere else (the ordinary table, the board, the details, and an issue shown only with its PR, even when that issue carries it). The number on the left counts only "待我处理" — red while there is something, a grey 0 otherwise; GitHub notifications light a blue dot next to it, never counted. The notification part needs "也提醒 GitHub 上和我有关的新动态" (also remind me of GitHub activity) on in Settings; with it off, signed in through a GitHub App (which cannot read notifications), or before a first successful read, there is no notification group and no dot, and the line above the list says why. A read that fails after a successful one keeps what that one found, dot included; when GitHub refused it, the line above the list gives the reason and says the notifications are from the last successful read, while a passing failure (network) says nothing and is read again about a minute later. It need not match the Dock badge: the badge counts only what you have not seen yet and clears when you switch to the window.
  - In the inbox a PR goes under its issue (the same link as in the ordinary table: GitHub's "Linked pull requests", plus Closes / Fixes / Resolves / Refs #N in the PR's description), following "PR 放在 issue 下" (PRs under issues) in view settings — switched off, each PR is a row of its own. When the issue is not in the inbox itself it is listed too: faded, marked "随 PR 显示" (shown with PR), with no number, counted neither in the group head nor in the left column. It is listed whatever the search and the "只看我的" conditions, but not when it carries the parked label while "显示稍后处理" is off, nor when no data source holds it. With the default two groups an issue shows at most once in the whole inbox: with its PRs in both groups it goes to "待我处理" only, and the PR under "GitHub 通知" stays a row of its own; an issue listed in the other group is not shown again either. A PR linked to several issues goes with the first of them only (as in the ordinary table); when that issue is in the other group the PR stays a row of its own, never moved under another of its issues shown in its group. Such a block is placed by the newest update among its listed rows; the issue brought along does not count. Regrouped, the inbox works by its own rules, below.
  - "最近完成" = issues closed as completed and merged PRs, updated within the last N days (7 by default; pick 1 / 3 / 7 / 14 / 30 above the list, or "自定义…" for any whole number from 1 to 365). Issues closed as not planned or duplicate and PRs closed unmerged are not done; neither is a closed issue whose close reason has not been read yet — the line above the list says how many, and they are sorted out once a later sync reads the reason. It goes by the update time, so an item finished long ago comes back to the top when someone comments on it.
- **Groups**: with "左侧按仓库切片" (repository list on the left) on, the left side lists repositories; with "全部" (all) picked, the table is split by repository first, then by the chosen grouping.
- **Each list its own grouping**: the inbox, recently done, and "全部" (all) with the repositories each keep a grouping of their own; the grouping box in view settings shows the one of what is picked on the left and says whose it is ("分组（收件箱）", "分组（最近完成）", "分组（全部和各仓库）"), so the inbox can go by priority while "全部" stays by iteration. The inbox starts as its two groups ("待我处理 / GitHub 通知"), recently done as one group. **Priority** means the labels whose name starts with `priority/` (any case, e.g. `priority/p0`): one group per such label, its head showing the label, the same name in every repository one group (with the repository layer of "全部" on, one per repository section), in name order with numbers by size (`p2` before `p10`), any case, with "无优先级" (no priority) right before `priority/p2` (after `priority/p1`), the tier of items without a priority label, and last when there is no `priority/p2` or later; an item with two of them is in both groups. Grouped by priority, every row goes by its own labels, "全部" too: a PR is under its issue only when both are in the same group, otherwise a row of its own (a `priority/p0` PR whose issue has no priority is in the p0 group, its issue under no priority); "its issue" is the one the ordinary table puts it under (the first of several), never another one that happens to share its group. An issue brought along only for its PRs shows once, at the first place shown holding one of them: with the repository layer on, the first repository section (in the list's order) with one of its PRs, and there the first group with one. A priority group has no "＋ 新建 issue", and neither have the flat lists' groups; grouped by priority, rows can be dragged to another group, see "Editing in a cell" below.
- **The inbox grouped** (anything but its default two groups): every row goes to the group of each of its own values — an item with two priority labels is listed in both groups, waiting or notified, and the "at most once" rule above holds only for the default two groups; a PR goes under its issue only when both are in the same group (a waiting PR under a notified issue too), otherwise it is a row of its own. An issue brought along only for its PRs still comes once in the whole inbox, into the first group holding one of its PRs, and is never placed by its own value. Inside a group, blocks with something waiting for you come first, then by the newest update of their listed rows; the reasons at the row ends stay, so a row with neither a reason nor the faded "随 PR 显示" look is one waiting for you. The number on the left is unchanged.
- **Columns**: title, labels, linked PR, sub-issue progress, updated, iteration, status, milestone, author, assignees, last reply … pick them in view settings; drag the line between two columns to resize (double-click for the default), drag a header to move its column (the title column stays first). Author, assignees and last reply show the avatar alone; hover over it for the name. On a touch screen, open the item: its detail names the author and the assignees, and the discussion names whoever replied last.
  - **Last reply** (off by default) shows the avatar of whoever replied last; hover over it for the name (a GitHub App is marked "bot"), how long ago and the exact time. On an issue it is the newest comment; on a pull request the newer of the newest comment and the newest submitted review. "还没有回复" (no replies yet) means nobody has replied; "—" means it was not read: a closed item of a repository source is not read for it unless it carries the pending label or has a parent, sub-issue or blocking relation (those show their last reply); it also shows "—" right after a client update until the item is read again, or when GitHub's answer cannot be read.
- **Sub-issues**: the parent's row shows "N / M" done.
- **Editing in a cell**: click a labels, assignees, iteration, status or milestone cell to change it (iteration, status and milestone open a list: a click on an entry saves it, or pick with ↑↓ and save with Enter); while one is open, a click outside it only puts it away, it does not also open another item or cell; when grouped by iteration / status / milestone, a whole row can be dragged to another group (in "全部" and the repositories only). Grouped by priority, rows can be dragged to another group in "全部", the repositories, the inbox and recently done alike, and that changes the item's own priority labels: the target group's label is added first, then the one of the group it came from is taken off (a write that fails halfway leaves one priority too many, never none); its other priority labels stay; dropped on "无优先级" it loses all of them. The label added is spelt as the item's own repository spells it (matched in any case); when the repository has no such label, or its label list cannot be read, nothing changes and the notice says why — the client never creates labels for a repository. With "全部" split by repository, a row cannot be dropped in another repository's part.
- **Folding**: every group folds; neighbouring folded groups merge into one row "已收起 N 组 · 共 M 条" (N groups folded · M items). What is folded is remembered on this machine.
- **The repository in the title**: after a title the repository is a coloured letter icon plus the number (hover for the whole "repository #number"); rows already under a repository's heading show the number alone. The top of the detail has the same icon; board cards still write the name.
- **New issue**: every group's head has "＋ 新建 issue" (new issue) on its right, which creates the issue with that group's iteration / status / milestone already set, in the repository the group is under; it is there on a folded group too, and does not unfold it. When neighbouring folded groups are one line, each group's name is followed by a small "+" that creates in that group.
- **Repositories with nothing to show stay**: a repository in "数据来源" (sources) with "在看板显示" (show on board) on keeps its place in the table even when none of its issues / PRs is shown (a new empty repository, or everything filtered out by the search or by "显示已关闭"): 0 in the repository list, a section of its own under "全部", a group of its own when grouped by repository, and the same when it alone is picked (whatever the grouping) — each saying "no issues or PRs to show", and a new issue can be created in it (the dialog opens with that repository picked): grouped by repository through the "＋ 新建 issue" on its group's head, otherwise through the "＋ 新建 issue" on the line itself. A repository never read shows "—", says so and offers no "+" anywhere. A repository known only from a GitHub Project is unknown to the client while it has no items, and is not shown.

</details>

## Dependency graph

The third view button draws the parent / sub-issue and blocking relations between issues, across repositories too: parents as boxes, blocking relations as arrows. Only items with a relation are drawn; the number left out is shown at the bottom left.

![The dependency graph: parents drawn as boxes, blocking relations as arrows](client-screens/graph.png)

<details><summary>Details: what is drawn, boxes, arrows, where relations come from, moving around</summary>

- **What is drawn**: issues with a relation (those with a parent, with sub-issues, blocking or blocked) and pull requests tied to a prerequisite registration: a PR waiting with a registration of its own, and a PR some registration names as a prerequisite (the latter whether or not it has a registration or the label of its own, open or closed; see "Where relations come from" below).
- **Boxes**: a parent issue is a box with its sub-issues inside in GitHub's order, its header saying "N / M 子项完成" (N of M sub-issues done, counting sub-issues only); a pull request with a prerequisite registration also sits in the box its linked sub-issue sits in, without being a sub-issue; a sub-issue with sub-issues of its own is a box inside the box.
- **Arrows** point from the blocking item to the blocked one: thick amber while the blocker is open, thin grey once it is closed. Nodes say "被 N 项挡住" (blocked by N) or "挡住后面 N 项" (blocking N).
- **A PR to the issue it is linked to**: when a pull request and an issue it is linked to (the issue's "Linked pull requests" in its sidebar, or the PR's description naming it with Closes / Fixes / Resolves / Refs) are both drawn, a dashed line with an arrowhead runs from the PR to the issue: teal while both are open, thin grey once either is closed or merged. It is not a blocking relation and "被 N 项挡住" does not count it; but when an upstream item holds the PR through a chain of items that are all still open, its "挡住后面 N 项" counts across it, the issue and what the issue holds included. An issue nothing holds itself whose PR is held says "它的 PR 被挡住" (its PR is blocked), and its summary lists "它的 PR #N 被挡住（未完成）" under "被挡住".
- **Where relations come from**: the parent / sub-issue relations and "Blocked by" registered in GitHub's sidebar; in addition, for an open issue carrying the "waiting for prerequisites" label (default `pending/blocked`), the prerequisite registration for the daemon in its comments (only one written by the repository's owner, an organization member or a collaborator), drawn next to "Blocked by". The same goes for a pull request: an open PR carrying that label has the registration in its own comments read, and is drawn as a node with its prerequisites pointing at it, in the box its linked issue sits in (at the top level when that issue is not drawn or sits at the top level).
- **Across repositories**: when the other end of a relation is in another repository that is not among your sources, it is still drawn, dashed and marked "不在当前来源中" (not in the current sources), and can be opened on GitHub; an end hidden by the search is drawn faded.
- **Moving around**: drag to pan, scroll to zoom; "适应窗口" (fit, `F`) fits the whole graph, "进行中" (in progress) jumps to the first group that still has an open issue; the minimap at the bottom right can be clicked and dragged. Click a node for a summary, double-click to open its details.

</details>

## Search, filters and view settings

The search box uses GitHub's web syntax and filters the synced data locally as you type; the "显示已关闭" (show closed) switch decides whether closed and merged items are listed (off by default); "只看我的" (only mine) keeps only the items you opened or are assigned to, and in its panel you can also search for and pick other people to see only the items they opened or are assigned to (off by default); the "显示稍后处理" (show later) switch next to it decides whether items carrying the parked label (default `pending/later`) are listed (on by default). The flow numbers in the top bar filter on one flow label with a click (the ones rarely needed sit behind the "⋯ 折叠 N" button at its end), and view settings choose columns, grouping and sort.

<details><summary>Details: search syntax</summary>

- Plain text matches title, number (`135` / `#135`) and label names, including the middle of a Chinese word.
- `label:` `status:` `milestone:` `assignee:` `author:` `repo:` `project:` `iteration:` `is:` `no:` `has:` (e.g. `is:open`, `is:pr`, `no:milestone`), a leading `-` excludes, `@me` is you, `@current` / `@next` / `@previous` are iterations.
- Anything not supported (iteration comparisons and ranges, for example) is listed in a yellow bar above the board and ignored — it never turns into "0 results".

</details>

<details><summary>Details: the "显示已关闭" (show closed) switch</summary>

- A new install starts with an empty search box. The switch left of "视图设置" (view settings) on the view bar lists only open issues / PRs while it is off; on, closed and merged ones are listed too. Each view keeps its own: the board, the table and the dependency graph one each (off by default), plus one for the board by flow (on by default); while a top-bar number is lit, that number's own (the switch says whose, e.g. "显示已关闭（等人处理）"), which starts the way the number counts — on for "等人处理" (waiting for a human), off for the others — and can be switched by itself afterwards. All of them are remembered across restarts.
- When the search box itself says `is:open` / `is:closed` / `is:merged`, the search box decides and the switch is greyed out.
- In the dependency graph with the switch off, closed parents, blockers and sub-issues that open items need are still drawn, faded; closed items unrelated to any open one are left out.
- The switch only covers items already read: a repository source reads every issue / PR of the repository, however long ago it was closed; a Project source reads every item on the board. A repository source reads its whole history at its first sync and then about once an hour; an old item deleted or moved to another repository on GitHub can take that long to leave the client.
- Items are hidden by open / closed, not by the Project's Done column or the `Done` label: an item that is open but sits in the Done column shows up; to hide it, write `-status:done` in the search box. When a Project's saved web view is imported, words that only hide finished items (`-status:done`, `-label:done`, `is:open`) are left out of the search box, and a saved search made only of those words is emptied.

</details>

<details><summary>Details: "只看我的" (only mine)</summary>

- The "只看我的" button with a down arrow, left of "显示已关闭" on the view bar (a thin line keeps it apart from that switch), opens a small panel — with a mouse it opens as soon as the pointer rests on the button and closes once the pointer leaves the button and the panel; a tap or Enter opens it too, and a click elsewhere or Esc closes it. The panel holds the switch "只看" (only), and below it two sections, "提出者" (opened by) and "负责人" (assignees). Each has one box — "我提出的" (opened by me: the author is the signed-in account) and "指派给我" (assigned to me: the account is among the assignees), both ticked by default — and under it the people picked so far and a search box. Type a few letters in the search box and a list shows everyone who opened (or is assigned) an item read so far, with how many items each (the signed-in account is not listed: it is the box above); ↑↓ move, Enter or a click picks or removes, Esc puts the list away and a second Esc closes the panel. Picked people show as small tags with an ×, which removes them. An item shows when any ticked box or picked person matches; to see only other people's items, pick them and untick both boxes. At least one condition stays (a box or a person); to stop narrowing, turn the switch off. While it is on the button is highlighted; it reads "只看我的" while only the boxes decide, and "只看 N 人" (only N people) once others are picked (N counts the different people in both sections, the signed-in account once while either box is ticked). While you type in a search box, the pointer leaving the button and the panel does not close the panel.
- The whole window keeps one: the board, the table and the dependency graph all follow it, and the top-bar numbers (and the preview under Settings → "顶栏计数") count only those items. Switching layouts, clicking a top-bar number or importing a Project's web view leaves it as it is, and it is remembered across restarts.
- It adds to the search box and the "显示已关闭" switch: an item is listed only when all of them let it through. With only "我提出的" ticked the list is what `author:@me` in the search box lists; with only "指派给我", what `assignee:@me` lists; a person picked under "提出者" adds what `author:<login>` lists, and one under "负责人" what `assignee:<login>` lists.
- Items brought along faded with a match (the issue of a matched PR, sub-issues under a matched issue in the table, related items in the dependency graph) are shown by the same rules as for a search: they are not matches and are not counted in the top-bar numbers.
- When "只看我的" is on and leaves nothing to list, a note under the view bar says so ("已开「只看我的」") with a "关掉「只看我的」" (turn it off) button ("已开「只看」" and "关掉「只看」" once other people are picked), in all three layouts — so an empty list is not mistaken for missing data (the switch and the picked people are kept across restarts).
- While the signed-in account is not known yet the button is greyed out and nothing is narrowed; the switch stays saved and applies once the account is known. System notifications and the Dock badge are not affected; which items remind is set under Settings → "提醒哪些条目".

</details>

<details><summary>Details: flow numbers in the top bar, a PR's issue shown with it, view settings</summary>

- **Flow numbers**: by default, left to right, "未处理 / 等人处理 / 等 agent / 运行中 / 稍后处理" (untouched / waiting for a human / waiting for the agent / running / later). "未处理" counts open items with no label at all; the others count the items of the checked sources that carry their label ("稍后处理" counts the label set in the "暂缓" (parked) field of Settings, default `pending/later`): "等人处理" counts open and closed ones (an autopilot PR's merge closes the issue and leaves `pending/human` on it for a human to look at), the others open ones only. Click a number to filter on that label (`label:"…"`); the list follows that number's own "显示已关闭" switch, so by default it is exactly the items counted. Click it again to get your previous search back. Some numbers are kept behind the "⋯ 折叠 N" (folded) button at the end of the bar: by default "稍后处理" always is, "运行中" never is, and the others are while they count 0; a number with a condition of your own that picks just the parked label always is too, as long as every repository of the ticked sources uses that name for its parked label (with a Project ticked: as long as no repository renamed its parked label — otherwise it folds at 0, and you can set that row's "折叠" to "总是折叠" (always) in Settings); with the "暂缓" (parked) field left empty in Settings this rule is off, even when a repository has a parked label name of its own; open the button to see and click them as usual, and it lights up while the number you are filtering on is folded. Which numbers are shown, what each counts and whether it folds (each row's "折叠" (fold): 不折叠 never / 为 0 时折叠 at 0 / 总是折叠 always) is set in Settings → "顶栏计数" (top-bar numbers); the preview strip above the table shows the result over the current data as you edit, folded numbers after a "折叠区" (folded) mark.
- **The "显示稍后处理" (show later) switch**: it sits between "显示已关闭" (show closed) and "视图设置" (view settings), with a thin line between it and "显示已关闭" so each switch reads with its own words, is on by default, and is one switch for the board, the table and the graph (kept on this computer). Turned off, items carrying the parked label — recognised by the parked label name of the item's own repository, open or closed — are not listed on the board or in the table, also while you search for something else, and nothing brings them along (a sub-issue under its parent in the table, an issue under its PR); the repository list and group counts leave them out. The dependency graph does not count them as its entries, but when one is the parent, a sub-issue or a prerequisite of an ordinary item it is still drawn, faded, and "被 N 项挡住" (blocked by N) still counts it. The top-bar numbers are unchanged, and the tooltip on them says "另有 N 个稍后处理的条目没显示" (N more later items not shown). A search that names the parked label itself — clicking "稍后处理" (in the "⋯ 折叠 N" button), or `label:pending/later` / `-label:pending/later` with the parked label name of any repository of the ticked sources — decides instead, and the switch is greyed out. With the "暂缓" (parked) field left empty in Settings nothing is left out and the switch is not shown. In the board layout, whose view bar is the widest, "视图设置" (view settings) and "快捷键" (shortcuts) show only their icon / `?` key so the bar stays on one line; hover them for the name.
- **A PR's issue comes along when only the PR matches**: while the search box holds a condition (a lit top-bar number included) and "PRs under their issue" is on, a PR that matches whose linked issue does not brings that issue along on the board and in the table, the PR indented under it as usual. The issue is faded: a dashed card with the line "随 PR 显示 · 不在筛选结果里" (shown with its PR · not a search match) on the board, a "随 PR 显示" tag at the end of its table row; it does not drag, and opens as usual. Only issues already read come along, one per PR (the first in the current sort that may take the PR; none when the PR already sits under a matching issue), only from the picked repository when one is picked, and a carried issue brings none of its own sub-issues. In the table with sub-issues indented, an issue that already comes along as a sub-issue of a matching issue stays there (one row per group) and the PR goes under it. The top-bar numbers and "搜索命中 N 条" (N search matches) count matches only; column, group and repository-section counts count what is shown, faded items included; the numbers' tooltip adds "另有 N 个 issue 随命中的 PR 显示" (N more issues shown with matching PRs).
- **View settings**: column / grouping mode, sort (including "Project 里的顺序", the Project's own order), which columns to show, PRs under issues, sub-issues indented. The search text and view settings are remembered across restarts.

</details>

## Details, the floating panel and tabs

A click on a card or a table row opens its details in a panel floating on the right of the board; ⌘-click opens the item as a tab instead, details filling the window. Click outside, press Esc or click "收起 ›" (hide) to close the panel; ⌘W closes a tab.

![Details floating on the right of the board](client-screens/detail.png)

<details><summary>Details: panel width, what the details show, tabs, unsent text</summary>

- **The floating panel** is by default as wide as leaves the list behind about 15 characters of title, following the window (drag the left edge to change the width, which is then remembered; double-click the edge to go back to the default). It shows body, discussion, labels, assignees, iteration, status, milestone; a PR also has its checks and the merge button.
- **The detail's top line** holds the number, author, assignees, labels and each board's iteration; it always shows and they can be changed right there. When the line has no room, the labels and iterations move together to a second line at the top, never cut off. The milestone and the boards' status under the title fold away with the fields button at the top (remembered on this computer). The narrow phone layout differs; see [Narrow windows and touchscreens](#narrow-windows-and-touchscreens) below.
- **Mermaid diagrams in a discussion** are drawn on this computer and shown as a picture (light / dark following the window); the source is folded under it in "流程图原文" (diagram source), where it can be copied and ⌘F finds it. A source with an error says the diagram could not be drawn and shows the source unfolded, with "在 GitHub 打开" (open on GitHub). The "预览" (preview) under the reply box does the same. The other blocks GitHub's web page draws itself (maps, 3D models) are not drawn by the client: they show as ordinary code blocks, with a line saying only GitHub's web page draws them.
- **In the dependency graph** a click on a node only shows its summary; a double-click, or "打开详情" (open details) in the summary, opens the panel; a node outside the current sources has only the summary and "open on GitHub", no details.
- **Tabs**: ⌘-click, right-click → "在新标签页打开" (open in new tab), or "在标签页打开" (open in tab) at the top right of the panel. The tabs sit in the window's top row (right of the logo), "首页" (home) being the board / table / graph, and scroll sideways when there are more than fit; ⌘4 … ⌘9 switch tabs (home counts as the first). Open tabs come back after a restart.
- **Unsent text** in a reply box stays with its tab / panel when you switch away and back; closing a tab that holds unsent text asks first.

</details>

## Making changes from the client

Changes go straight to GitHub, and the item is read back afterwards: labels, assignees, milestone, iteration and status, replies and edits, new issues, closing and merging. Anything that did not go through is said in the notice at the top of the window; offline, every change is greyed out and nothing is queued.

<details><summary>Details: labels, assignees and milestone, replies, new issues, closing and merging</summary>

- Labels (`L`), assignees (`A`), milestone (`M`), a Project's iteration and status: the new value shows at once and is marked until GitHub confirms it; you can resend or drop it.
- Assignees: "改负责人" (assignees) after the assignees in the detail's header ("+ 指派" (assign) while there are none), or the table's assignees cell, opens a picker of the accounts that can be assigned in that repository, the ones already assigned ticked at the top, then you. Each click adds or removes one person, so someone added at the same time by somebody else stays. An account GitHub does not take (for example one without access to the repository) is reported as not saved in the notice; an item has at most 10 assignees, and once it is full the unticked accounts are greyed out. When the assignable accounts cannot be read the picker says why, and the ones already assigned can still be removed.
- When the label picker opens, the labels the item already carries are ticked at the top, followed by `autopilot`, `pending/human`, `pending/later`, `pending/agent` (the label names set under "流程标签" (flow labels) in Settings, the parked label included; ones the repository lacks are not listed), then the rest in the repository's order. While it is open a click only moves the tick, never the rows; closing and reopening sorts again. The milestone picker lists the current milestone first.
- Reply (⌘↩ sends, ⌘⇧P previews), edit your comments and the body, tick the task lists in a body.
- Quote reply: "引用回复" (quote reply) under every comment, the body and each review puts the whole source into the reply box as a `> ` quote, ready to write under it; select some words in the discussion and press that entry's "引用回复" or `R` to quote just them. A whole quote keeps the source's formatting; the hidden markers you never see on the web are emptied to `<!-- -->` (invisible once sent, too; the expandable usage line at the end of an agent's comment comes along; delete it if you don't want it); a quoted selection carries the words only, without links or code formatting. With a selection across two comments, `R` only jumps to the reply box. While the reply box cannot take text (offline, an action on its way) the button is greyed out.
- New issue (`C`): pick the repository, optionally set labels, milestone, iteration and which boards it joins. It starts on the repository of the last issue you created (remembered on this machine, across restarts).
  - To put an image in the description: the client cannot upload images to GitHub, so after pasting press "到 GitHub 网页上继续新建" (carry on on GitHub's page). Title, description, labels, milestone and boards go along; no issue is created at this step. Once you paste the image there and submit, the client recognises the issue and fills in the iteration / status that is still empty (submit within 24 hours of opening the page; the client has to be running to do it); a value picked on the page is left alone. The description ends with a line that is invisible on the page; the client recognises the issue by it, so keep it.
  - When the description is too long for the page's address it stays in the dialog, and the screenshot on the clipboard is not touched: paste the image on the page first, then come back and press "复制正文" (copy description); "复制截图" (copy screenshot) puts the screenshot back on the clipboard.
  - When the chosen repository lacks the labels "交给 agent" (hand to agent) and "托管" (autopilot) need, the missing ones are listed under the buttons. If the account has write access, "在这个仓库建好这 N 个标签" creates them with cavil-loop's install-time colours and descriptions (existing labels are not changed), and the two buttons work right away. Without access (or if GitHub refuses), each label's name, colour and description are listed, with "open the repository's labels page" and "copy the label list" to hand to someone who can, then "read again" once they exist. Progress and result appear in the notices at the top of the window, naming the repository; switching to another repository meanwhile shows only that repository's own state. The "等前置" (wait for prerequisites) dialog does the same when the waiting or waiting-for-human label is missing. Creating the labels does not connect the repository to the daemon: without it, no agent picks up an item carrying the dispatch label.
- Close an issue (pick the reason, optionally add a comment), close or merge a PR: each needs one more click in a confirmation dialog. When it succeeds the tab / panel it was started from closes, and the result is shown at the top of the window.
- Reopen a closed issue: at the bottom of its details, where "关闭 issue…" (close issue) is on an open one, "重新打开 issue…" (reopen issue) asks for one more click in a confirmation dialog. A comment can go with it; it is posted first, and the issue is reopened only once it went out. Labels stay as they are (`Done`, for example, is still there), the details stay open, and the result is shown at the top of the window. A PR cannot be reopened from the client.
- A closed issue can also be handed to the agent directly: the two buttons next to "发送" (send) then read "重新打开并交给 agent" (reopen and hand to agent) and "重新打开并托管（自动合并）" (reopen and autopilot). Once the comment went out the issue is reopened first, then the labels change (the daemon only picks up open items); if it cannot be reopened, no label is touched. Other labels (`Done`, for example) stay.
- "交给 agent" (hand to the agent) and "托管" (autopilot) next to the send button close the tab / panel they were started from as soon as the client accepts them, without waiting for GitHub; the progress and the result — including a later refusal, with "Retry" — are shown at the top of the window. Something refused before anything was sent (for example the same words still on their way from the reply box) keeps the details and the reply text as they were. Words typed into the reply box right after pressing are a new draft: the details then stay open with a line saying why.

</details>

<details><summary>Details: when a change did not go through</summary>

Anything that did not go through (close, merge, autopilot, hand to the agent, waiting on a prerequisite, a reply, an edited body / title, a ticked task, a new issue) is said in the notice at the top of the window, with at most two buttons plus ×:

- **GitHub surely refused it**: "Retry" does it again right away with the same choices (no confirmation dialog; it is still checked before sending), and the other button is "Handle it on GitHub" (an attached comment is copied to the clipboard first) or "Put it back in the editor"; × puts an attached comment that did not go out back into the item's reply box. A refused new issue: "Retry" creates it again from the same draft, or "Reopen draft".
- **Sent, but GitHub's answer never came**: "Check again" only reads GitHub and never sends a second time (only the one label step that can safely be sent again offers "Resend…", after saying what the late request may still cause); a new issue that may or may not exist is only looked for among recent issues with the same title, never created again. The other button, "Check on GitHub", has two steps: the first press opens the item's page and copies the text, then the same place becomes "Checked on GitHub, release the lock", and only that press unlocks. Until then there is no ×, and the text stays in the notice (also over a restart); if the original request lands later, the client finds it and unlocks by itself.

</details>

## Narrow windows and touchscreens

Make the window narrower than 640 points and it switches to a phone-style layout; widen it again and it switches back. Only the width decides, so a narrow window looks the same on every system. The window can now be made as narrow as 360 points, and it opens again at the width it was left at.

<details><summary>Details: what the narrow layout looks like, using a finger</summary>

| Wide window | Narrow window |
|---|---|
| 看板 / 表格 / 依赖图 (board / table / graph) buttons in the view bar, ⚙ in the top row | a bar at the bottom: 收件箱 (inbox), 看板 (board), 表格 (table), 设置 (settings); the inbox entry shows how many items wait for you |
| the view bar (column mode, 只看我的, the switches, the counts) under the top row | behind 「⋯」 at the right of the top row |
| several columns side by side | one column at a time: swipe sideways, or tap a column's name in the row above the board |
| the detail in a floating panel beside the board | the detail covers the window, and the top row and the view bar make room for it (on macOS the top row stays: it is the title bar); 「‹」 goes back to them as they were; the reply box stays at the bottom; the labels, milestone and board fields are one summary line until you tap it |
| an open PR's states, conflict notice, merge method and merge / close buttons above the reply row | one line with the states and the merge button; tap the states for the rest |
| every button of the reply row, and the head's buttons for the GitHub page, the fields and refreshing | 交给 agent, 托管 and 发送 stay; preview, 等前置…, 全部展开 (unfold all comments), the GitHub page, showing or folding the fields, refreshing the item and closing the issue are under 「⋯」 (more) at the top right of the detail |
| the table's rows | each row a card of three lines: the title, the labels, then the linked PR, the time and the rest in small type; an item and the PRs / sub-issues under it share one card, the lower rows set in and parted by a thin line; 收件箱 / 最近完成 / the repositories in a row you scroll sideways |
| removing or adding a label right on a board card | the card's labels are only shown, small; change them in the detail |
| up to three notices at the top, the rest behind 「还有 N 条」 (N more) | one notice, the rest behind 「还有 N 条」 |
| settings with a contents list on the left | one column |

- A window that starts in the narrow layout opens on 收件箱. What you pick in the narrow layout is the same view the wide one uses, so widening the window keeps it.
- **Moving a card without dragging**: hold a finger on a card (or right-click it with a mouse) and choose 「移到…」 (move to…), then the column. It does exactly what dropping the card there does.
- **On a touchscreen** (any layout), every button has a tap area of at least 44 × 44 points that belongs to it alone (label chips get taller so that removing and adding a label each have their own area), and the small buttons that otherwise appear only under the mouse pointer — removing or adding a label on a card — are always shown. The fold arrows are larger, and the keys printed next to buttons are left out.
- **On an iPhone or iPad** the app does not zoom (pinch or double tap) and never scrolls sideways; tapping a text box does not zoom into it. The app fills the screen and keeps its content clear of the status bar and the home indicator.
- In any layout, the reply box and its buttons stay at the bottom of the detail: when a notice or the fields take room, the discussion above them gets shorter and scrolls. The reply box is one line while empty and grows with its text, into the room the discussion can spare (it can always reach about four lines). When the buttons under it would not fit on one line, their key hints are left out — the keys still work, and each button's tooltip names its key; when the window is too short for everything, scroll the detail down and the discussion comes out from under the reply box.

</details>

## Keyboard shortcuts

Keys follow GitHub's web pages where they can. Press `?` for the full list (also in the "快捷键" (shortcuts) section of the developer notes); Settings → "快捷键" (shortcuts) changes them. The table writes the Mac's keys; on Windows and Linux, Ctrl takes ⌘'s place. The common ones:

| Keys | Does |
|---|---|
| `/` | jump to the search box |
| `C` | new issue |
| ⌘R | sync now (in a detail tab: re-read that item) |
| ⌘, | open settings |
| ⌃⌘1 / ⌃⌘2 / ⌃⌘3 (Control and Command together; ⌥⌘1/2/3 and ⌘⇧1/2 work too) | board / table / dependency graph |
| ⌘1 / ⌘2 / ⌘3 | the table's 收件箱 (inbox) / 最近完成 (recently done) / 全部 (every item, no group picked) |
| ⌘4 … ⌘9 | go to the tab at that place (home counts as the first, ⌘9 is the last) |
| ⌘W | close the current tab |
| ⌘F | find text on the page (the detail's discussion included; the search box is not touched); ↩ / ⇧↩ or ⌘G / ⌘⇧G next / previous, Esc closes |
| `L` / `A` / `M` / `R` in details | labels / assignees / milestone / jump to the reply box (with words selected in the discussion: quote them into it) |
| ⌘↩ | send a reply, confirm a dialog |
| ⌘= / ⌘- / ⌘0 | zoom in / out / actual size of the whole window, kept for the next start (macOS: the "缩放" (zoom) menu; Windows and Linux: Ctrl+= or Ctrl++ / Ctrl+- / Ctrl+0, which work anywhere — while typing, under a dialog, in the discussion) |

<details><summary>Details: changing keys</summary>

Settings → "快捷键" (shortcuts), click "改" (change) on a row and press the new key; Esc cancels. One action gets one key, and its old keys stop working (for example "new issue" has `C` and ⌘N by default; after a change neither creates an issue any more). Changed rows are marked "已改" (changed); "恢复默认" (restore default) puts the old keys back, and "全部恢复默认" (restore all) at the top of the section does it for every row. The shortcut list (`?`) marks changed keys the same way, and its "在设置里改快捷键 →" (change shortcuts in Settings) link goes straight to the section. Changes stay on this computer.

- **A clash is not saved**: when the new key is the key of another action that works at the same time, nothing is saved and the clash is named. Restoring one action whose default key another action now has is refused the same way: change or restore that other action first.
- **Fixed keys**: Esc, ↩, the arrows, ⌘4 … ⌘9, ⌘W and the zoom keys. Keys the system or text editing uses are not taken either (⌘Q / ⌘H / ⌘M, ⌘C / ⌘V / ⌘X / ⌘A / ⌘Z, and ⌘⇧3 / ⌘⇧4 / ⌘⇧5 on macOS). "Preview" in the reply box and the two buttons of the new-issue window need a key with ⌘.
- **A single key without ⌘** works only while the cursor is not in a text field; a detail action changed to such a key does nothing in the reply box or the discussion.
- A saved key that cannot be used when the app starts (say a newer version gives another action the same default key) is set back to its default, and the settings page names it and says why.

</details>

## Network, credentials and offline use

By default the client talks to GitHub only, and the sign-in credential stays in the system's credential store, used only by the app's back end. Tailscale machines are contacted only when you use "远程 daemon" (remote daemon): opening its add window asks every online device whether its remote entry is open, pairing talks to the one machine picked, and afterwards only paired machines are contacted — none of these requests carries a GitHub credential. Requests to GitHub follow the system's proxy settings (and proxy variables like `HTTPS_PROXY`); there is nothing to set up.

<details><summary>Details: GitHub addresses, proxies, Tailscale connections, links, credentials, offline</summary>

- **GitHub addresses**: syncing and changes go to `api.github.com` / `github.com`. A few other addresses are GitHub's own too: avatars (`avatars.githubusercontent.com`), images in discussions (GitHub's attachment addresses and image proxy), repository files (`raw.githubusercontent.com`), Release attachments quoted in a discussion, and — when the app updates itself — `release-assets.githubusercontent.com` / `objects.githubusercontent.com`, where GitHub redirects the package download. Mermaid diagrams in a discussion are drawn on this machine by the drawing program the app ships, with no connection at all: it runs in a hidden isolated page that cannot reach the network or the sign-in.
- **Proxies**: before each request the client looks for a proxy in this order: ① the variables `ALL_PROXY` / `HTTPS_PROXY` / `HTTP_PROXY` (hosts in `NO_PROXY` go straight, recorded as `direct`), present only when the app was started from a terminal; ② the system's proxy settings — on macOS the "Secure web proxy (HTTPS)" in the Network settings, or the "SOCKS proxy" when no HTTPS proxy is set; on Windows the "Proxy server": one address for every protocol is used as it is, separate addresses per protocol use the "Secure" one, or SOCKS when that is empty; ③ otherwise straight to GitHub. The system's exceptions (including "Exclude simple hostnames" / `<local>`) apply. Switching a proxy on or off, or changing its address, takes effect from the next request, without restarting the app. A "Web proxy (HTTP)" alone is not used (GitHub's addresses are HTTPS, and the system does not hand them to it either); with "Automatic proxy configuration" (PAC) or "Auto proxy discovery" the script is not run and the client goes straight; when the system's settings cannot be read, that request goes straight too. Which way each request went is the `via` field of the [sync log](#sync-log). Through a proxy the encryption is still between the client and GitHub: the proxy sees the host name, never the sign-in credential; a proxy that decrypts traffic and presents its own certificate is refused.
- **Compressed answers**: the client asks GitHub to compress its answers, usually a fraction of the original size.
- **Tailscale machines** (see [Optional: connect the daemon](#optional-connect-the-daemon)): ① opening the "添加远程 daemon" (add remote daemon) window under Settings → "远程 daemon" reads this computer's Tailscale device list once and sends every online device one HTTPS request without content, asking whether its remote entry is open — before any machine is picked or any pairing code entered; ② submitting a pairing code sends the pairing request to the one machine picked; ③ after pairing, reading its state, stopping / starting projects, reading its log and reading / saving a project's settings go to paired machines only. These connections accept only a full `*.ts.net` machine name, its addresses must all be Tailscale addresses, it must present a valid HTTPS certificate for that name, and none of them carries a GitHub credential. With the add window never opened and no paired machine, no such request is sent.
- **Links in a discussion go to the system browser**: clicking an `http` / `https` link in the detail view (on GitHub or not) opens it in the system browser, as github.com does, with no confirmation; so do ⌘ / Ctrl + click and a middle click, and links in the reply box's "Preview". The client itself does not visit the address and no credential goes with it. A link to a place on the page (a footnote) scrolls there in the discussion instead of opening the browser; other kinds of address (`javascript:`, `file:`, `mailto:` …) are not opened.
- **Credentials**: the sign-in credential is kept in the macOS keychain (on Windows: Windows Credential Manager, under the name `dev.luosky.cavil-loop.client/github-oauth`; keys of paired remote machines next to it) and used only by the app's back end; the pages in the window cannot read it. Signing out removes the credential and the local cache.
- **Offline**: the last synced data stays readable, the top bar says how old it is, and changes are greyed out.
- **Privacy policy**: [privacy.md](privacy.md) — the app collects no data.

</details>

## Sync log

The client records every read it sends to GitHub in a log file on this machine: one line per request, and one more line per source when a round has read it. When syncing is slow or a source cannot be read, it tells which source, which step, which page and where it got stuck. It is always on, stays on this machine and is never uploaded; the sign-in credential, request addresses and parameters, and what GitHub answered (its text included) are never written to it.

Where it is: macOS `~/Library/Logs/dev.luosky.cavil-loop.client/sync.log`; Windows `%LOCALAPPDATA%\dev.luosky.cavil-loop.client\logs\sync.log`; Linux `~/.local/share/dev.luosky.cavil-loop.client/logs/sync.log`. Past 5 MB the whole file is renamed to `sync.log.1` (replacing the older one), so there are at most two.

<details><summary>Details: what each line says</summary>

Each line is one JSON object; a field without a value is left out:

| Field | Meaning |
|---|---|
| `t` | when the line was written (UTC) |
| `round` | the sync round (counted from 1 after the app starts); a detail read or a single item's re-read is not part of a round and has none |
| `hand` | `true` = the round is a refresh by hand |
| `source` | the data source: `repo:<owner>/<repository>` or `project:<org or user>/<owner>/<number>` |
| `stage` | what the request reads, see below |
| `page` | the page within that step, from 1 |
| `item` | one item, `<owner>/<repository>#<number>` (the detail, a single re-read, one item's further relation pages); a repository the change check probes, `<owner>/<repository>` |
| `try` | the client's try of this request (it asks again after a 5xx); a dropped connection is retried by the app's back end itself and is not another try |
| `queued` | ms the request waited for its turn (the sync's requests go out one at a time) |
| `ms` | ms from sending to the end |
| `result` | how it ended, see below |
| `status` | the HTTP status GitHub answered |
| `gql` | the GraphQL error types (e.g. `NOT_FOUND`), never GitHub's words |
| `phase` | where a request without a complete answer broke: `connect` (name lookup, connection, TLS), `head` (sent, no answer came), `body` (the answer did not arrive whole), `whole` (the request's 30 s in total ran out) |
| `outcome` | a source's end line: `read`, `unchanged` (confirmed unchanged), `failed`, or `partial` (failed after the pages it read were shown) |
| `pages` | end line: the source's requests answered this round |
| `error` | end line: how a failed source ended (the same words as `result`) |
| `landed` | end line: the items a `partial` source had shown before it failed |
| `via` | how the request was sent: `direct`, `env` (a proxy from the environment variables), `system` (the system's HTTPS proxy), `system-socks` (the system's SOCKS proxy), `pac-unsupported` (the system uses automatic proxy configuration or discovery, not supported: sent straight), `unknown` (the system's proxy settings could not be read, or a proxy is switched on with a missing or broken address: sent straight). Never the proxy's address |
| `bytes` | bytes of the answer's body that came over the line (before decompressing, headers not counted); when the app's back end reconnects after a dropped connection, every try's bytes are added up, an incomplete one included |
| `sends` | how many times the app's back end sent this request (it reconnects by itself after a dropped connection, at most 5 times) |

`stage`: `viewer` the account check, `board-count` the board count, `change-check-fields` / `change-check` / `change-check-repo` the change check of a board's field list, of a board's item list (paged), of a repository, `board-items` a board's items, `repo-open` / `repo-recent` / `repo-closed-pending` / `repo-closed` a repository's four lists (open, the last 14 days, closed and waiting for a human, every closed one), `relations` the batch read of relations and subscriptions, `relations-more` one item's further relation pages, `loop-blocked` prerequisite registrations, `changes` the read of changes only, `detail` the detail, `notifications` notifications, `item-refresh` a single item's re-read.

`result`: `ok`, `http` (GitHub answered an error status), `graphql` (a GraphQL error), `rate-limited`, `held` (held back by a rate limit, not sent), `stopped` (a refresh by hand ran out of its read time), `cancelled` (the round was replaced by a newer one), `timeout`, `network`, `other`.

Example:

```json
{"t":"2026-12-03T12:01:07.412Z","round":41,"hand":true,"source":"repo:gigleai/cavil-loop","stage":"repo-closed","page":3,"try":1,"queued":0,"ms":15002,"result":"timeout","phase":"head"}
{"t":"2026-12-03T12:01:22.890Z","round":41,"hand":true,"source":"repo:gigleai/cavil-loop","outcome":"failed","ms":121480,"pages":2,"error":"stopped"}
```

Only reads are recorded; changes (a label, a comment, …) are not.

</details>

<details><summary>Details: before posting the log anywhere public</summary>

The log names organisations, repositories and item numbers (private ones too): do not post it to a public issue as it is. Run this in Terminal (on Windows or Linux, use the file location given above): it keeps only the diagnostic fields — time, step, page, duration, result, how it was sent, bytes, tries — replaces each source with "source1", "source2", … and each item with "item". Read the output, check that no repository name is left, then post it. It needs `jq`: macOS 15 and later ship it, earlier systems need it installed.

```bash
jq -cs '(map(.source // empty) | unique) as $s | .[] | . as $l
  | {t, round, hand, stage, page, try, ms, result, phase, via, bytes, sends, outcome, pages, landed, error}
  + (if $l.source then {source: ("source" + (($s | to_entries | map(select(.value == $l.source)) | .[0].key + 1) | tostring))} else {} end)
  + (if $l.item then {item: "item"} else {} end)
  | with_entries(select(.value != null))' ~/Library/Logs/dev.luosky.cavil-loop.client/sync.log | tail -200
```

</details>

## Updates

The app checks for, downloads and installs updates itself; Settings lists what changed in each version. "更新渠道" (update channel) in Settings is stable (the default) or development.

<details><summary>Details: the two channels, switching back to stable</summary>

- **正式版** (stable, the default): only the stable releases tagged `client/vX.Y.Z`, which pass the full tests. A new one comes out with the weekly release whenever the client changed that week. The one for everyday use.
- **开发版** (development): stable releases too, and on top, after a merge into main, a build decided by one rule shared with the nightly run (tag `client/vX.Y.Z-dev.N`): usually one comes out when the client changed and none when it did not; one that did not come out is tried again, by the same rule, by the next merge or the nightly run — new features first, but only the quick tests and the packaging checks have run, and it may be unstable.
- **Which platforms a release covers** is a separate question from the channel: an update reaches a computer only if that release carries a package for its platform (the files on the Releases page). The current stable release has Apple-silicon and Intel packages and no Windows package, so a Windows client on the stable channel is offered nothing until a stable release with a Windows package comes out; use the development channel meanwhile.
- Switching from development back to stable never downgrades; it waits for the next stable version above the current one. A development version sorts before the stable one with the same number (`0.5.3-dev.N` is below `0.5.3` and above `0.5.2`), so someone on a 0.5.3 development build who switches back to stable gets the next update at 0.5.3 or later.

</details>

## Language

Settings → "语言 · Language", the first section, switches the interface between Simplified Chinese (the default), English and following the system. The switch takes effect at once, with no restart, and is remembered on this computer.

<details><summary>Details: the three choices, what is not translated</summary>

| Choice | Shows |
|---|---|
| **简体中文** (Simplified Chinese) — the default | the Chinese interface; a setting this version does not recognise also reads as Chinese |
| **English** | the English interface |
| **跟随系统** (follow the system) | Chinese when the system's preferred language is any Chinese (`zh-…`), English for every other language; the choice shows which one it is now |

- The switch covers the window, the macOS menu and the notifications that follow.
- **Not translated**: what comes from outside the client is shown as written — on GitHub, titles, descriptions, comments, label / milestone / iteration / Project names, account and repository names, GitHub's own error messages and the release notes; the output of the daemon's scripts, of a remote daemon and its log; the error text of git, the system and other programs; and what you typed or named yourself (a search, a draft, a label name set in Settings). Only the words around them change language.
- The section's own name and the choice "简体中文" stay in Chinese in the English interface (and "Language" / "English" in the Chinese one), so someone who cannot read the current language can still find the way back.

</details>

## Optional: connect the daemon

The other thing in this repository is the daemon: label an issue `pending/agent` and an AI on your machine (Claude Code, Codex, …) picks it up, does the work and reports back on the issue / PR. The client can install the daemon for you and connect a repository to it; after that you can hand items to the AI from the client. **Without the daemon, everything above works the same.**

1. **Install the programs the daemon needs first** (the client only checks what is missing, it does not install them): `git`, `gh`, `tmux`, `jq`, `flock`, `bash` 4 or later (macOS ships 3.2), and the agent program you will use (such as `claude`). With Homebrew: `brew install gh tmux jq flock bash`. Then run `gh auth login` once in Terminal — the daemon uses `gh`'s sign-in, not the client's.
2. **Install the daemon**: Settings → "本机 daemon" (local daemon) → "安装" (install). It clones this repository from github.com into `~/.agents/skills/cavil-loop`; the checklist below it says which programs are still missing — install them and click "重新检查" (check again). Later, "更新 daemon" (update daemon) updates it.
3. **Connect the repository**: back in sources, click "接上 daemon" (connect) on the repository's row: pick an existing local copy of the repository or let it clone one, pick the agent; once the pre-check passes, click "开始" (start). It runs the daemon's own setup script (project config, the `pending/agent` and other labels in the repository, the background poller), showing the output as it runs.
4. **Hand over the first item**: create an issue and click "交给 agent" (hand to the agent) in its details (or add the `pending/agent` label). The daemon picks it up within about a minute and the label becomes `doing/agent`; when it is done the label becomes `pending/human` and the client sends a system notification.

Once the daemon is connected, the details get buttons to hand an item to the agent, put it on autopilot or wait for prerequisites; the client notifies you of items waiting for a human, and a project's everyday settings can be changed from Settings. How the daemon itself works: the repository's [README](../README.md).

<details><summary>Details: hand to the agent / autopilot / wait for prerequisites, notifications, flow labels</summary>

- **Hand to the agent / autopilot / wait for prerequisites**: three buttons in the details (⌘⇧Z / ⌘⇧C / ⌘⇧B). "交给 agent" adds the dispatch label; "托管" (autopilot) also adds the autopilot label, and the agent takes the item from proposal through development, review and merge; "等前置" (wait for prerequisites) records which issues / PRs this one waits for. If the reply box holds text, it is posted as a comment first, then the labels change; with an empty reply box a comment "继续" ("Continue" in the English interface) goes first, so the agent knows a person handed it back to go on; when the person ticked options in the agent's newest proposal, "Continue" is followed by which ones (question → option) and the comment they are in, unless it is exactly the list sent at the last hand-back. When the newest proposal cannot be told, or its ticks cannot be read, no option is listed, only a link to the comment. While a tick is still on its way to GitHub, the hand-back waits: press again once it has a result. To only ask a question, write it in the reply box before pressing. "Retry" from a notice or putting it on autopilot again never adds another one: only a comment of the earlier attempt that surely did not go out is sent again.
- **Notifications**: an open item newly labeled with the "waiting for a human" label (default `pending/human`) triggers a system notification, and the Dock badge counts the ones not yet seen (on Windows: a number over the app's taskbar icon). Closing the window keeps the app running and reminding: on a Mac in the Dock, on Windows as an icon in the notification area at the bottom right of the taskbar — click it to bring the window back, right-click → "退出" (quit) to quit. "开机自动启动" (launch at login) starts it there without a window. Opening an item in the window (clicking its card or its notification) removes the notifications about that item; other items' notifications stay. The item the floating panel shows is scrolled into view on the board / in the table and outlined in blue. In Settings → "提醒" (notifications) you can switch to "只提醒和我有关的" (only those that concern me: assigned to you, review requested from you, or — with nobody assigned — ones you are subscribed to on GitHub), useful when several people share a repository.
- **Background reminders on an iPhone or iPad**: with the app in the background, the system wakes it now and then for one check, and new items waiting for a person bring a system notification; the system decides when (five minutes after the last one at the earliest, often much later), and "后台提醒" (background reminders) under "提醒" (reminders) in settings turns it off. It needs notifications allowed for the app and "Background App Refresh" on in the system's settings, and swiping the app away in the app switcher stops the checks until it is opened again. After a long time in the background the system may take the app's screen away or end the app; the next check still tells what is new and notifies as usual. What was there when you open the app yourself counts as seen and is not notified later. The first check after signing in, adding a source, or changing the waiting label or which items remind only sets the starting point. When the app is opened again its screen loads anew and syncs; unsent text and an open detail are not restored.
- **GitHub activity that concerns you**: "也提醒 GitHub 上和我有关的新动态" (also remind me of new GitHub activity that concerns me) under Settings → "提醒" is off by default. Once you tick it, each sync round the client also reads GitHub's own notification inbox (at most once per interval GitHub asks for): when someone mentions you, replies in a discussion you opened or took part in, asks you for a review or assigns you an item in the data sources, a system notification goes out too. Items in no data source do not remind, and these notifications are not counted in the badge. When the same item is also newly labeled with the "waiting for a human" label in the same round, only one notification goes out. The title says "X mentioned me" or "X replied" only when the latest comment is confirmed to be new this time and written by someone else; otherwise it says "New activity", with how the item relates to you in the body (a PR you are asked to review, assigned to you, …). What is already there when the app starts, the account changes, a source is added or the option is switched on is history and does not remind. A read that fails records nothing and is read again next round, so nothing is lost. Below it, "在 App 里打开一条时，把 GitHub 上这一条的通知也标成已读" (when I open an item in the app, also mark its GitHub notification as read) is off by default: the client only reads and leaves GitHub's read state alone; switched on, showing an item with the window in front marks its unread GitHub notifications as read. Signed in with a GitHub App, GitHub does not let the app read notifications: both options are greyed out with how to change that. When GitHub refuses reading or marking read, the reason shows under the option and the other reminders go on.
- **Flow labels**: Settings → the "流程标签" (flow labels) section sets which label means running / hand to the agent / waiting for a human / parked / autopilot / waiting for prerequisites (keep them the same as the daemon's config); buttons, top-bar numbers, notifications, tab icons and the order of the label picker follow. The parked label (default `pending/later`) moves it up in the label picker, right after the waiting-for-a-human label, is what the top bar's "稍后处理" (later) number counts, and items carrying it are left out of the list while "显示稍后处理" (show later) is off; empty = none of these.

</details>

<details><summary>Details: project settings</summary>

Settings → "本机 daemon" → the project's "配置…" (configure) opens a form for the everyday settings: which agent, which model, how many workers at once, and so on. It opens with the common settings only; each group's less used ones are under "高级" at the group's end, and whole groups such as dispatch picking, flow labels, previews and polling are in the "高级设置" block at the bottom of the window. A fold holding a changed or wrongly typed value does not close. Each setting's explanation is behind the ⓘ next to its name; why a setting is not changed here, and "配置文件里没写这一项" (not in the config file), stay in sight. Where each setting goes is the daemon's registry's call; a daemon that does not send that information shows everything at once.

</details>

<details><summary>Details: renaming a flow label</summary>

In that form, a flow label (such as `pending/human` or `Done`) has "改名…" (rename). Type the new name; the daemon's own checks run as you type and each shows ✓ / ✗ / ?. The dialog lists every other daemon the client knows of that polls the same repository (other projects on this computer, paired remote machines) with "停掉它的轮询" (stop its polling); one that cannot be read counts as not stopped. Tick that nothing else polls the repository, then "改名（三处一起改）" (rename all three places): the label is renamed on GitHub (items carrying it keep it), then the project's config line, then the client's own name for that repository only — other repositories keep the shared names, and Settings → "流程标签" lists such names under "按仓库单独的标签名" (per-repository names) with "改回共用" (back to shared).

- **Counting under per-repository names**: the view bar counts each item under its own repository's name. A click puts all the names in the search box (`label:"A","B"`), and while that clicked number is lit the list keeps only items carrying their own repository's name (the same text typed or pasted by hand is an ordinary search: every item with either name, no number lit), so an ordinary label that happens to carry another repository's name is not listed; the names in that search come from the label settings, not from the items loaded, so a sync, a source ticked off or a repository's last item leaving changes neither it nor the list's match with the number, and a second click still gives back the search from before (changing the names in Settings changes the search, just as changing the shared label does).
- **Until all three are done** the daemon pauses that project, the item buttons that write flow labels in that repository are greyed, and the notice at the top of the window says where each place stands, with only the next safe step: "重试" (retry), "再查一次（只读）" (check again, read only) and "重发改名" (send again) when GitHub did not answer — never undo then, since the request may still land — "退回" (undo) only while GitHub is surely unchanged. A rename left unfinished (the app was closed half way) shows up again at the next start.
- **Other machines**: the done notice offers a one-line rename credential to copy; on each machine that was stopped, open that project's settings, choose "跟进另一台的改名…" (follow a rename done elsewhere), paste it, and start its polling again afterwards. Remote projects are renamed from the client on that machine.

</details>

<details><summary>Details: remote daemon, Windows</summary>

- **Remote daemon**: when the daemon runs on another computer, pair with it over Tailscale and see its state, stop / start it, read its log and change a project's everyday settings ("配置…", the same form as on this computer, saved on that machine) under Settings → "远程 daemon" (remote daemon). If that computer has the client too, turn on "允许其他电脑远程连接" (allow other computers to connect) under its "本机 daemon" to get a pairing code. The network boundary is described in [Network, credentials and offline use](#network-credentials-and-offline-use).
- **On Windows** the daemon cannot run on the same computer (it needs bash, tmux and a scheduler from macOS or Linux): Settings → "本机 daemon" (local daemon) only says so, and the repositories in sources have no "接上 daemon" (connect the daemon). Run the daemon on a Mac or Linux machine and connect the Windows client to it under "远程 daemon" (remote daemon) through Tailscale; Tailscale for Windows must be installed and signed in on the Windows PC.

</details>

## In progress

Client issues still open; the issue pages have the current state:

- A nightly development build for Windows and Mac, updated through the development channel: [#628](https://github.com/GigleAI/cavil-loop/issues/628)
- The client on iPhone and iPad (Android later), one interface for every device: [#774](https://github.com/GigleAI/cavil-loop/issues/774)
