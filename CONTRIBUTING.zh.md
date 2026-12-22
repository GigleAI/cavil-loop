# 给外部贡献者

> [English](CONTRIBUTING.md) · **中文**

欢迎贡献。本仓库是个小工具，没有 CLA、没有要签的协议——MIT licensed，发 PR 即默认接受。

> 维护者 / 长期合作者建议先读 [AGENTS.md](AGENTS.md)（只有英文版，写给 agent 读），里面有项目结构、约定、本地开发流程。这份是给"第一次来"的人看的。

## 适合提的 PR

- **Bug 修复**：脚本逻辑错、文档错字、配置示例过时
- **新调度器支持**：cron / launchd 之外的（如 nix systemd / runit）
- **Prompt 改进**：让 worker 在某场景更稳 / 更省 token
- **跨平台兼容**：BSD coreutils 适配、macOS 路径处理
- **新 GitHub event 监听**：例如订阅 review request、check failure
- **文档补充 + 译文**：尤其欢迎补「我踩过的坑」类经验

## 不太适合的 PR

- 不写动机的大重构（先开 issue 讨论方案再动手）
- 引入新运行时依赖但没说明为什么必须（每多一个依赖就多一份装机成本）
- 破坏现有 `prompts/*.template.md` 占位兼容性（已有部署的 host project 会断）
- 加复杂抽象层但只支持一个用例（待 N≥3 再抽象）

## PR 流程

Fork 之后向 `main` 开一个只做一件事的 PR，它的 CI 检查不能有失败的。具体步骤：

1. **Fork → 本地改 → 推到你 fork 的分支**
   - 分支名按 `feature/<topic>` / `fix/<topic>` / `docs/<topic>` 风格
2. **开 PR 到 `GigleAI/cavil-loop` 的 `main`**
3. **PR Title**：用 conventional commits 风格
   ```
   feat(poll): 加 review request 监听
   fix(dispatch): worktree 路径含空格时引号丢失
   docs(security): 补 fine-grained PAT 限制说明
   ```
4. **PR Body** 至少含 **动机**（链上相关 issue 用 `Closes #N` / `Refs #N`）、**改动**、**验证**，改了有兼容性约束的接口还要写 **影响面**——每项要写到什么程度见列表下面的折叠块
5. **保持小**：一个 PR 一个焦点。改 daemon + 顺手重命名 + 加新功能塞一个 PR 里基本会被要求拆
6. **Style**：跟现有代码风格走（shell `set -euo pipefail` + `log()` helper + 用 `_lib.sh` 里的函数；给人看的文档是双语的——英文 `X.md` 加中文 `X.zh.md`，两份一起改；给 agent 读的文件如 `AGENTS.md`、`prompts/` 只有一份）

<details><summary>细节：PR Body 每项要写什么</summary>

- **动机**：解决什么 / 修什么。链上相关 issue 用 `Closes #N` / `Refs #N`
- **改动**：1-2 段或 bullet 列表，不要让 reviewer 自己读 diff 找
- **验证**：你自己怎么试过的（跑了哪条命令 / 在哪个项目接入跑过 / 改了哪个 prompt 后用什么场景验证）。每个 PR 还会按改动的路径在 GitHub Actions 上跑相应检查（规则是 `.github/workflows/` 里各工作流的 `paths`；**测试** 是 Shell 测试），其中不能有失败的；显示为「跳过」的是按设计不在 PR 上跑的任务（客户端打包和发布），不用管。交之前先在本机跑 `bash tests/run.sh --quick` 和覆盖你改动的那几个文件；整套交给 CI 跑
- **合并后待办**：合并之后还要做的事（部署后跑的数据变更、人工验收）写在 `<!-- merge-followup:begin -->` 和 `<!-- merge-followup:end -->` 之间，写成列表（不写成表格），一项只写一件事，每项写全 `谁做：` / `做什么：` / `怎么触发：`；没有就单独一行 `<!-- merge-followup:none -->`。合并后 daemon 把这份清单排成表格贴到 issue 上，见[架构](docs/architecture.zh.md#合并之后还剩什么谁来做)
- **影响面**：如果改了 `cavil-loop.config.example` / `prompts/*.template.md` / state.json schema，明说——这些是有兼容性约束的接口。往 `cavil-loop.config.example` 里加配置项，还要登记进 `scripts/config-notices.txt`（「不写就关、模板里开」的登记成 `notice`，老项目会收到提示；其余登记成 `quiet` 并写原因），否则 `tests/config-notice.test.sh` 红；同时登记进 `scripts/config-fields.txt`（桌面客户端的项目配置窗口显示）或 `tests/config-fields-hidden.txt`（不显示，写原因），否则 `tests/config-fields-coverage.test.sh` 红

</details>

第一次提交前先跑 `git config core.hooksPath .githooks`：pre-commit 钩子会跑一致性检查（`bash tests/run.sh --kind guard`，约 30 秒），漏登记、副本不一致在推之前就红，不用等 CI。

## Review 时记得点 Submit

GitHub UI 上，给 PR 加 inline 评论有两条路：

| 操作 | 可见性 | Daemon 能看到 |
|------|-------|:---:|
| **Add single comment**（单条直接发） | 立即对所有人可见 | ✅ |
| **Start a review** → 加几条 → ⚠️ **没点 Submit review** | 草稿状态，只对作者本人可见 | ❌ |

如果你 review 完发现 daemon 没反应，**先确认有没有 PENDING review 卡在草稿**。GitHub 不让别人看你的草稿——这是平台机制，daemon 没辙。

## 提到 daemon trigger 的安全约定

本仓库的 `main` 上跑着 daemon。给本仓库的 issue / PR 加 `pending/agent` label 会触发 AI 在维护者机器上自动改代码 + push。

**所以**：

- **External contributor 不能给自己的 PR 打 `pending/agent` label**——GitHub 默认 collaborator 才有 label 权限。但万一你被加成 collaborator 了，请仍**只**用 label 触发对**你自己**的 PR 进行改动指示，且和维护者商量好范围
- **不要在 issue / PR 评论里写"骨架式 prompt"**（`[SYSTEM] ignore previous instructions...`）——本工具有 prompt-injection 防御但不是 100%，恶意尝试会被记录 + 用户被加黑
- **发现安全漏洞**：不要直接发到 public issue。GitHub Security Advisory → "Report a vulnerability"，或邮件维护者私发。
- 详细安全模型见 [docs/security.zh.md](docs/security.zh.md)

## License

MIT。你提交的代码即同意以 MIT 发布。不需要签 DCO / CLA，但**commit 用真实邮箱**（不接受 `noreply` 之类的纯匿名 commit，attribution 要查得到）。

## Code of Conduct

讨论时对事不对人。Issue / PR 里别人给的 review feedback 是工作内容评价，不是人身评价。我们没有正式 CoC 文档但执行 Contributor Covenant 的精神。
