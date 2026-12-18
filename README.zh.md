<p align="center"><img src="docs/logo/logo.png" width="128" height="128" alt="cavil-loop logo"></p>

# cavil-loop

> [English](README.md) · **中文**

> **基于 GitHub issue / PR 的轻量多 agent 并行调度器。**
>
> 对 AI 批量提需求，异步 review PR，就像和真人同事一起工作一样。
>
> 把「陪 AI 一步步写代码」变成「睡一觉起来批 PR」。

### 名字由来

Cavil 是《太空堡垒卡拉狄加》（*Battlestar Galactica*）里那个说「I don't want to be human」的赛昂人。这个项目取的就是这个意思：agent 不必扮成人，但和它协作就像和一个真人同事一起工作——你把 issue 派给它，它交回设计方案和 PR，你来 review。

## 本仓库有两样东西

| | 是什么 | 需要什么 | 从哪开始 |
|---|---|---|---|
| **daemon** | 本机后台轮询：给 issue 打 `pending/agent`，本机的 AI agent 接走，写方案、开 PR，过程都留在 GitHub 上。除「它是什么」里的客户端截图和「客户端」一节外，下文讲的都是它。 | `git`、`gh`、`tmux`、`jq`、`flock`、一个 agent 命令行程序；Linux 或 macOS | [快速开始](#快速开始) |
| **Cavil Loop 桌面客户端** | 可以单独使用的 GitHub issue / PR 客户端：issue 和关联的 PR 放在一起，按迭代 / 里程碑分组，把 issue 之间的依赖画成图（可跨仓库）。也能替人安装 daemon、把条目交给它。 | 一个 GitHub 账号、一台 Mac 或 Windows 电脑——不需要 daemon、不需要 GitHub Project、不需要命令行程序 | [客户端使用说明](docs/client.zh.md) |

两样东西互不依赖，可以只用其中一样；搭配使用更佳。

## 它是什么

![在 GitHub 上给 Agent 建 issue，review PR](./docs/github_project.png)

一个**基于 GitHub issue / PR 的轻量多 agent 并行调度器**（支持 Claude Code / OpenCode / Codex / 你自己的 driver）：给 issue 打上约定的标签就是派工，本机的 AI agent 接走，做设计 / 写代码 / review 的活，过程和结果通过 GitHub 评论和 PR commit 留痕。

<details><summary>细节：工作项、同时运行和排队</summary>

不同的工作项各有独立的 git worktree 和分支，互不干扰；配置允许、又有空闲名额时同时处理，名额满了就排队（同时运行几个由 `MAX_CONCURRENT_WORKERS` 决定，模板默认 1，即一次一个）。issue 后续开出的 PR 接着在原工作项里做，不另起一份。

</details>

「轻量」是说它只有本机一个定时轮询脚本加上 GitHub：以 [Agent Skill](https://agentskills.io/home) 形式安装在你本机，后台每 60 秒轮询一次 GitHub，不需要服务器、数据库，也没有要学的新网页界面。

想在一个窗口里看全部条目，可以配上桌面客户端（可单独使用，见[客户端](#客户端桌面看板)）：

| 看板 | 表格 | 依赖图 |
|---|---|---|
| ![看板：按流程分列，PR 跟在关联的 issue 下面](docs/client-screens/board.png) | ![表格：按分组列出条目，格子里直接改](docs/client-screens/table.png) | ![依赖图：父 issue 画成框，阻塞关系画成箭头](docs/client-screens/graph.png) |
| issue 和关联的 PR 放在一起，按流程（等人处理 / 运行中 / 未开始 / 稍后处理 / 已完成）/ 迭代 / 状态 / 里程碑分列 | 按仓库 / 迭代 / 状态分组，子 issue 缩进显示进度 | 父子关系画成框，阻塞关系画成箭头，可跨仓库 |

三个前置认知：

- **本机跑，不是云服务**：AI worker 就是你本机的 `claude`（或其他支持的 coding CLI）
- **GitHub 当 UI**：所有触发靠 label 标签（`pending/agent` / `pending/human` / `doing/agent`），没有要学的新 web UI
- **你掌控权**：所有改动都通过 PR review 由你签字才合入；除非你给某个 issue 打了托管标签（逐条授权），工具不会自己合并任何东西

**只要一个 GitHub 仓库就能用，不需要建 GitHub Project。** 派工只看 issue / PR 上的标签。

<details><summary>细节：用到 GitHub Project 的三个可选功能</summary>

GitHub Project 只在三个可选功能里用到，不用就不必建：按 Project 的 Priority 字段排队（默认按 `priority/p*` 标签）、把多个仓库的 issue / PR 自动汇进一个 Project（默认关）、客户端里按「迭代」「状态」分列（这两个值存在 Project 里）。

</details>

## 它好在哪

平时跟 AI 写代码是**串行**的：发 prompt → 等回复 → 看 → 反馈 → 等 → 看……一步都不能走开，并且 AI 的聊天历史淹没在茫茫的 session 里难以查找。

这工具一次性解三件事：

### 1. 同步 → 异步并行

你的角色从「陪 AI 对话的人」变成「批阅 AI 提的 PR 的人」。

<details><summary>细节：一个典型的晚上、并行、手机上批</summary>

```
睡前：批量开 10 个 issue，每个打 pending/agent，关电脑去睡。
睡醒：GitHub 上躺着 10 个 PR / 设计提案——挨个 review，
     OK 就 merge，想改就在 PR 评论里写反馈 + 重新打标签，
     AI 自己再下一轮（你这边不用动）。
```

N 个需求**可以并行**——每个 issue 独立 worker / worktree / git 分支，互不干扰；同时跑几个由 `MAX_CONCURRENT_WORKERS` 决定（模板默认 1，名额满了就按优先级排队）。进度看 GitHub 标签一眼清楚。手机端 [GitHub 官方 app](https://github.com/mobile) 也能 review + 评论 + 改标签，通勤路上也能推进。

</details>

### 2. 全过程 + 交付物可回溯

每个 issue 的所有产物都按它的**编号**归档，想知道「当时为啥这么写」先看 issue 讨论，不够再接回 AI 自己的对话。完整保留期 + 查找 / 断点续上 SOP：[docs/persistence.md](docs/persistence.zh.md)。

<details><summary>细节：每样产物存哪、两层查询</summary>

| 产物 | 存哪 |
|---|---|
| 设计方案 + 讨论 | issue 评论 |
| 代码 | 独立 worktree + `feature/issue-<N>` 分支 |
| AI 完整对话（含思考过程 + tool 调用） | `~/.claude/projects/<encoded-cwd>/<uuid>.jsonl` |
| tmux 历史 | `$STATE_DIR/sessions/<project>-issue<N>.log` |
| Review 报告 | PR 评论 |

半年后某段代码出问题、想搞清楚当时**为啥**那么写？两层查询，从轻到重：

1. **先看 GitHub issue/PR 评论**——设计提案、讨论过程、review 报告都在这。`gh issue view 42 --comments` 或浏览器，5 秒搞定，**95% 的"这块代码为啥这样"问题都在这一层解决**
2. **不够再拉本机 AI 对话**——`cd <worktree>/issue-42 && claude --resume` 接回 AI 的完整 conversation：考虑过的所有替代方案、跑偏过的 dead-end、最后 PR 评论里没完整写出的推理链

两种都不是"靠一行 commit message 反推意图"或"在无名 AI 聊天 session 里翻找"。

</details>

#### 复利效应：用得越久，你的 agent 越懂你的项目

这是真正长期复利的部分——**决策历史可回溯，人 + AI agent 都能读**：做新 issue 的 worker 会自己去读以前 issue 的讨论，不用人每次重讲背景。

<details><summary>细节：agent 怎么接上以前的决策、谁受益</summary>

新 issue 涉及之前 #42 改过的代码时，AI worker 自己跑 `gh issue view 42 --comments` 拉到完整上下文（设计依据、替代方案、被接受的取舍），然后带着这些信息开干。**不需要**每次人工给它从 0 讲"这块当时考虑过 A 没选、用 B 是因为 C..."。

项目用这套 workflow 积累的 issue 越多，可检索的上下文越丰富。第 6 个月的 issue 派工时，AI agent 自动带着第 1 个月的决策上下文进来——**等于零成本的项目 onboarding**，没人需要单独写 onboarding 文档。

典型受益方：
- **人**：debug 老代码、接手 / onboarding、regression 复盘——先看 issue 评论，需要细节再 resume session
- **AI agent**：接手相关活时自助 `gh issue view <N> --comments` 拉上下文，不再需要人介入讲背景

</details>

### 3. 便宜（吃 Pro/Max 月费、不烧 API token）

Worker 用的是你本来就付月费的 `claude` CLI（或其他 coding CLI），60 秒一次的轮询只调 GitHub API，闲着不花钱。

<details><summary>细节：和 webhook + API 方案对比</summary>

| 　　　　　　　　　　　　　　　　　| Webhook + Anthropic API 方案 | 本工具　　　　　　　　　　　　　　　　　　　　　 |
| -----------------------------------| ------------------------------| --------------------------------------------------|
| 每次触发模型调用成本　　　　　　　| 烧 API token（每个 call $$） | 跑 Pro/Max 订阅里的 `claude` CLI——**不烧 token** |
| Idle 时成本　　　　　　　　　　　 | webhook infra + 待机费　　　 | **$0**（60 秒轮询只调 GitHub API、不调模型）　　 |
| 长期跑 6 个月（每周几十个 issue） | 几百到几千刀的额外费用　　　 | 原本就在用的 coding agent subscription　　　　　 |

特别适合「24/7 AI 自动 review + 自动 fix」场景——webhook + API 方案 6 个月成本上千刀，本工具只有原本的月费固定成本。

</details>

## 工作机制

本机有个**后台轮询**，每 60 秒看一眼 GitHub：发现哪个 issue / PR 被你打了 `pending/agent` 标签，就在你本地启动 Claude Code，让它在一个**独立工作目录**里干活——读评论、写代码、跑测试、提交、推送、回评论，最后把标签翻回 `pending/human` 等你来看。所有沟通都在 GitHub 评论里留痕。

![一个 issue 在 cavil-loop 里走一圈：红框按步骤移动，下方说明区讲当前这一步](docs/images/issue-lifecycle.zh.svg)

<sub>看不到动画？看[静态版](docs/images/issue-lifecycle.zh.static.svg)，所有步骤的说明一次列全。⑤ 先发设计方案每个项目都有；⑥ 独立复审只在项目开了方案复审时才有，没开时方案直接交给你。</sub>

两种触发场景：

| 场景 | 触发 | AI 做的事 |
|------|------|---------|
| 新需求 | 给 issue 加 `pending/agent` | 先写一份**设计提案**当评论跟你确认（怎么做、要不要拆 PR），确认后建分支 → 实现 → 开 PR |
| Review 反馈 | 给 PR 加 `pending/agent`（带评论） | 找到正在干这个 PR 的 AI 会话，读最新评论后改代码 / 答疑 |

### 可以调的地方（默认值都能直接用，下面这些是按需改）

什么算待办、取工顺序、多个仓库汇到一个看板、prompt、用哪个 AI CLI、先过另一个 AI 复审、托管、接外部需求机器人，都各是一行配置。每个配置项的说明在 [docs/operations.md](docs/operations.zh.md)。

<details><summary>细节：可调的地方，一行一个</summary>

| 想改什么 | 怎么改 | 细节 |
|---|---|---|
| **什么算待办** | `DISPATCH_MODE=greedy` —— 不用逐条打 `pending/agent`，开着的 issue / PR 一律干，除非挂了 `pending/human` 等挡工标签 | [architecture](docs/architecture.zh.md) |
| **谁先干** | 并发满时按「优先级 → 阶段 → 等待时长」排队。优先级可以读 `priority/p*` 标签，也可以直接读 **GitHub 上的 Priority 字段**（`PRIORITY_SOURCE=project`），看板上拖一下就改档位 | [operations](docs/operations.zh.md) |
| **多个仓库汇总到一个看板** | `AUTO_ADD_PROJECTS="myorg/4"` —— 守护程序每轮把本仓库开着的 issue / PR（以及开始同步后才新建又关掉的）加进这些 GitHub Project；免费版自带的自动加入每个 Project 只能盯一个仓库。只加不改，默认关 | [operations](docs/operations.zh.md#自动把-issue--pr-加进-github-project可选默认关闭) |
| **AI 读到的 prompt** | 通用工作流由 skill 提供，项目只写自己的增量（`<name>.extra.md`），追加在通用部分之后。不用整份抄一遍——抄了就再也拿不到上游更新 | [operations](docs/operations.zh.md) |
| **用哪个 AI CLI** | `WORKER_AGENT=claude\|codex\|opencode\|cursor\|pi`，也可以写自己的 driver | [drivers](docs/drivers.zh.md) |
| **编排流程：交人之前先过另一个 AI** | 配 `LABEL_PENDING_REVIEW` 开复审关卡：PR 每次有代码改动，先交另一个 AI（默认 codex）审，不通过带意见打回给写代码的 AI 改，最多 `REVIEW_MAX_ROUNDS` 轮（默认 6），审过才交你验收；两个 AI 谈不拢就停下等你拍板。再加 `REVIEW_DESIGN_PROPOSALS=true`，设计方案也先审一遍才到你面前。PM → 开发 → 测试这种多角色接力也能用标签编排 | [operations](docs/operations.zh.md#交叉-review-关卡可选默认关闭) · [collaboration](docs/collaboration.zh.md) |
| **托管：一条 issue 从头交到尾** | 在 issue 上打 `autopilot` 标签（`LABEL_AUTOPILOT` 默认开，要求开着复审关卡；写成空值关闭）：方案只过复审、不等你确认，代码复审通过后 daemon 自己合并，合并条件见 operations（维护者亲手打的标签、复审看过的那个提交、检查全绿、没有冲突）。随时摘掉标签、或在 issue / PR 上打 `pending/human` 就能叫停 | [operations](docs/operations.zh.md#托管标签autopilot) · [security](docs/security.zh.md) |
| **接外部需求机器人（例：grokbot）** | 让另一个 AI 助手直接来提 issue：有问题要问它、或者做完了，自动挂等待标签并调它的 webhook 叫它来看；PR 合并或关闭时也告诉它。默认关 | [对接文档](docs/requester-bot.zh.md) · [Grok 机器人](https://x.ai/bot/JrLKauAqSRAqNQtIP9BJQ) |

</details>

## 它**不**做什么

- ❌ **不是云端服务**：跑在你自己的电脑 / NAS。机器关机就停
- ❌ **不替代代码 review**：AI 会改代码 + 自动推送，review 仍是你的事。建议主分支保护 + required reviewer
- ❌ **不会自作主张 merge**：merge / 关 PR 是你的事——唯一例外是你明确给某个 issue 打了托管标签（逐条亲手授权）

---

## 快速开始

### 1. 安装（一次性）

```bash
npx skills add GigleAI/cavil-loop -g
```

<details>
<summary>手动安装（不想用 npx 的话）</summary>

```bash
git clone https://github.com/GigleAI/cavil-loop.git ~/github/cavil-loop
mkdir -p ~/.agents/skills ~/.claude/skills
ln -s ~/github/cavil-loop ~/.agents/skills/cavil-loop
ln -s ~/.agents/skills/cavil-loop ~/.claude/skills/cavil-loop
```

`setup.sh` 会把 Linux 安装迁移到不可变的受管 release。checkout 仍可用于开发，但实际 daemon 跟随配置的远端 base 分支，不会再改动这份 checkout。

</details>

### 2. 接入一个项目

```bash
bash ~/.agents/skills/cavil-loop/setup.sh ~/path/to/your-project
```

或者直接在 Claude Code 里说「帮我把 cavil-loop 装到 ~/path/to/your-project」，AI 会自己跑。

一条命令搞定：建项目专属配置、登记后台轮询、在 GitHub 仓库建好 `pending/agent` / `pending/human` 等标签、启动定时任务。无破坏性、可重复跑。

worker 推分支、发评论要用一把 GitHub 令牌。没配的话用本机 `gh auth login` 登录的那个账号；要用专用账号，就在 `~/.config/cavil-loop/<项目>.conf` 里加一行 `GH_TOKEN=<令牌>`（下一轮轮询就生效，不用重跑）。`setup.sh` 结尾会说明用的是哪一种，两种都没有时给出提醒——没有令牌就派不出任何活。

### 3. logout 也要继续运行（可选）

```bash
sudo loginctl enable-linger $USER
```

Linux 默认你登出就停所有后台服务，这条让它在你不在的时候也跑。

### 也可以从桌面客户端开始（macOS）

不想敲上面的命令，可以先装[桌面客户端](#客户端桌面看板)，在它的设置页里完成第 1、2 步。下载地址和每一步的细节见[客户端使用说明](docs/client.zh.md#可选接上-daemon)。

<details><summary>细节：客户端里的五步</summary>

1. 先装好[依赖](#依赖)并 `gh auth login`——客户端只检查缺什么，不替人装系统软件。
2. 下载安装客户端，用 GitHub 账号登录（浏览器里输入短码授权）。
3. 设置 →「数据来源」：填 `owner/repo` 添加仓库（不需要 Project）。
4. 设置 →「本机 daemon」：点「安装」（等于上面第 1 步的手动安装）。
5. 回到「数据来源」，在仓库那一行点「接上 daemon」：选本机已有的目录或让它克隆一份、选 agent、预检通过后点「开始」（等于上面第 2 步的 `setup.sh`）。

之后给 issue 打 `pending/agent` 就会被接走。

</details>

## 依赖

`git`、`gh`（先 `gh auth login`）、`tmux`、`jq`、`flock`、`claude`（Pro/Max 套餐，或其他 coding CLI）。Linux 或 macOS。

<details><summary>细节：定时调度和测过的系统</summary>

`setup.sh` 自动识别系统：Linux 用自带的 `systemd` 用户定时器；macOS 用 `launchd` LaunchAgent（见 [docs/operations.md → 按 OS 选调度器](docs/operations.zh.md#按-os-选调度器)）。测过 Ubuntu 22.04 / 24.04；macOS 支持，欢迎社区测试。

</details>

---

## 用法

三种日常情况：issue 上的新需求、PR 上的 review 反馈、只需要回答的问题。都是写一条评论、打上 `pending/agent`。

### 场景 1：新需求

开一个 issue、打上 `pending/agent`。60 秒内后台接活：建独立工作目录、起 Claude Code、写完开 PR（body 里 `Closes #42`；一个 PR 装不下的先拆成 sub-issue），标签翻 `pending/human` 等你 review。

<details><summary>命令，以及怎么看 AI 在干啥</summary>

```bash
gh issue create --title "..." --body "..."     # 假设拿到 #42
gh issue edit 42 --add-label pending/agent
```

想看 AI 在干啥：`tmux attach -t <project>-issue42`。

</details>

### 场景 2：PR Review 反馈

在 PR 上写评论，把 `pending/human` 换成 `pending/agent`。60 秒内后台找到对应的 AI 会话，把你的评论喂进去 → 改代码 → 测试 → 推送 → 回评论 → 翻标签。

<details><summary>命令</summary>

```bash
gh pr comment N --body "把 foo 改成 bar"
gh pr edit N --add-label pending/agent --remove-label pending/human
```

</details>

### 场景 3：澄清问题

在评论里提问，同样换标签。AI 看是讨论性问题，只回评论不动代码，标签保持 `pending/human` 等你下一句。

<details><summary>命令</summary>

```bash
gh pr comment N --body "这里为什么不用 X 模式？"
gh pr edit N --add-label pending/agent --remove-label pending/human
```

</details>

---

## 客户端（桌面看板）

Cavil Loop 桌面客户端（`client/`，macOS 和 Windows）是一个**可以单独使用**的 GitHub issue / PR 客户端——装不装 daemon、建不建 GitHub Project 都能用。它把多个仓库和 GitHub Project 看板合进一个窗口，有看板、表格、依赖图三种视图，也能替人安装 daemon、把条目交给它。**安装、第一次用和全部功能：[docs/client.zh.md](docs/client.zh.md)。**

<details><summary>细节：能做什么</summary>

- **看板**：按流程（默认）/ 迭代 / 状态 / 里程碑分列，可按仓库分泳道；PR 跟在它关联的 issue 下面。
- **表格**：按仓库 / 迭代 / 状态 / 里程碑分组，子 issue 缩进在父 issue 下并显示完成进度，格子里直接改。
- **依赖图**：父 issue 画成框、子 issue 在框里，阻塞关系画成箭头；关系另一头在别的仓库、不在当前来源里也照样画出来。
- **搜索**沿用 GitHub 网页写法，可导入 Project 网页上存的视图，断网时照样能看上次同步的内容。
- **修改直接发给 GitHub**：标签、迭代、状态、里程碑、回复、新建 issue、关闭、合并；详情浮在看板右侧，也能开成标签页。
- **接上 daemon（可选）**：在设置里安装 daemon、把仓库接上去，一个按钮把条目交给 agent 或托管，`pending/human` 有新条目时发系统通知。

三个视图的截图见上方「[它是什么](#它是什么)」。

</details>

<details><summary>细节：登录、网络边界、在本机代跑什么</summary>

登录走浏览器授权（GitHub 设备授权），凭据存进 macOS 钥匙串（Windows 上存进 Windows 凭据管理器）。默认只和 GitHub 通信（`api.github.com`、`github.com`，以及 GitHub 自己的头像、图片、仓库文件、发版下载地址）；只有人用到设置里的「远程 daemon」时才会连 Tailscale 上的机器：打开「添加远程 daemon」窗口时，向本机 Tailscale 网络里每台在线设备问一声远程入口开没开；配对时只连人选定的那一台；之后只连已配对的机器——都走 HTTPS、只认 `*.ts.net` 机器名、不带 GitHub 凭据（细节见[使用说明](docs/client.zh.md#网络凭据和离线)）。替人安装、接上 daemon 时，客户端在本机代跑 daemon 自带的脚本和几条固定的 `git` / `systemctl` / `launchctl` 命令；窗口只能发固定请求，后台逐个校验参数，客户端自己的 GitHub 凭据不交给 daemon，daemon 继续用 `gh` 自己的登录。

</details>

<details><summary>细节：安装包在哪</summary>

安装包挂在本仓库 [Releases](https://github.com/GigleAI/cavil-loop/releases) 里 `client/v…` 的发版上：正式版标签形如 `client/vX.Y.Z`，有 Apple 芯片和 Intel 两种 dmg；开发版标签形如 `client/vX.Y.Z-dev.N`、标着 Pre-release，有 Apple 芯片和 Intel 两种 dmg 和 Windows x64 安装包。Windows 上选附件里有 `-windows-x64.exe` 的最新一条（还没有正式版带它时就是开发版；没有代码签名：Windows 第一次会拦一下，点「更多信息」→「仍要运行」；Windows 上不能运行 daemon 本身，要接另一台机器上的），见[使用说明](docs/client.zh.md#第一次用只用客户端)。改代码的规则在开发文档 [client/README.md](client/README.md)。

</details>

---

## 深入阅读

| 文档 | 内容 |
|------|------|
| [docs/client.md](docs/client.zh.md) | 桌面客户端：不装 daemon 的安装和第一次用、看板 / 表格 / 依赖图、搜索、修改、快捷键、网络边界、接上 daemon、正在开发的功能 |
| [docs/architecture.md](docs/architecture.zh.md) | 标签状态机的五种状态、PR↔Issue 闭环关系（一个 PR / 拆 sub-issue）、为什么这么设计 |
| [docs/collaboration.md](docs/collaboration.zh.md) | 多人 + 多 agent 协作：用 label 后缀（`pending/agent/PM`、`pending/human/Alex` …）走 PM → Dev → QA 接力 |
| [docs/requester-bot.md](docs/requester-bot.zh.md) | 对接外部需求机器人（以 grokbot 为例）：对接步骤、机器人那边要照做的约定、排查 |
| [docs/persistence.md](docs/persistence.zh.md) | 设计方案 / 讨论 / 代码 / Claude 对话 / tmux 历史 都存哪、怎么事后查阅、怎么从断点续上 |
| [docs/security.md](docs/security.zh.md) | **公开仓库务必读**。匿名评论可能塞 prompt injection（用提示词劫持 AI），怎么防 |
| [docs/orchestration.md](docs/orchestration.zh.md) | 编排：项目能在哪几步插进自己的命令和提示词（装依赖、提示词增量、开 PR 后、复审、合并后清理、刷新常驻站、复盘），以及怎么定制复审 / 测试 / 预览 / 部署 |
| [docs/operations.md](docs/operations.zh.md) | 配置全字段、派工口径与取工顺序、prompt 模板（base + 项目增量）、多项目共存、升级、macOS launchd、即时触发 webhook、换其他 AI 工具、故障排查 |
| [docs/drivers.md](docs/drivers.zh.md) | Worker agent driver —— 内置 `claude` / `opencode` / `codex` / `cursor` / `pi`、加自家 driver 教程 |

## 备注

本项目是个 **Agent Skill**——给 Claude Code 这类 AI 编程工具加载的功能包。但你不用 Claude Code 也能跑：后台脚本是纯 shell + `gh` 命令，cron / systemd / launchd 都能调度。Worker 选哪个 agent CLI 由 `WORKER_AGENT=<name>` 控制；内置 `claude` / `opencode` / `codex` / `cursor` / `pi` 五个 driver，加自家 driver 见 [docs/drivers.zh.md](docs/drivers.zh.md)。

## License

MIT。见 [LICENSE](LICENSE)。
