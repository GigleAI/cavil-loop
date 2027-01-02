# `client/scripts/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L335**（踩过 1 次，最近 PR 964）计算 GitHub 发版草稿已等待多久时不用 `created_at`（它是所在提交的时间），改用交接动作写入的附件上传完成时间，读不出按未知处理
- **L615**（踩过 1 次，最近 PR 823）按路径识别或清理 cargo 构建产物时，同时覆盖 `build/<包名>-<编号>`（1.99 及以前）与 `build/<包名>/<编号>/`（1.100 起）两种位置，并用真实 cargo 产物分别验证。
- **L603**（踩过 1 次，最近 PR 795）改 mac-release.sh 与它调用的脚本之间的开关或参数时，按「Mac 上已装的旧拷贝调用主干新脚本」推演并实跑旧脚本
- **L604**（踩过 1 次，最近 PR 795）写停用 mac-release.sh 的步骤时，不把改设置或停主进程当作停住在跑的一轮；先 uninstall，再等按工作目录查进程什么都不列
- **L598**（踩过 1 次，最近 PR 791）按 App Store Connect 状态决定动作时，把版本 READY_FOR_REVIEW 当作已加进草稿但未提交，把审核提交 UNRESOLVED_ISSUES 当作会与版本被拒同时出现；假服务照这两种情形模拟。
<!-- cavil-loop:pitfalls:end -->
