# `client/scripts/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L335**（踩过 1 次，最近 PR 964）计算 GitHub 发版草稿已等待多久时不用 `created_at`（它是所在提交的时间），改用交接动作写入的附件上传完成时间，读不出按未知处理
- **L598**（踩过 1 次，最近 PR 791）按 App Store Connect 状态决定动作时，把版本 READY_FOR_REVIEW 当作已加进草稿但未提交，把审核提交 UNRESOLVED_ISSUES 当作会与版本被拒同时出现；假服务照这两种情形模拟。
- **L588**（踩过 1 次，最近 PR 788）改开发版交接步骤时，按推送与定时两路运行撞上同一提交推演：证据齐全的「同一提交草稿已交过」或「已完整发出」正常结束且零写入，缺文件、读不出或提交不符仍报错，不假定前面的构建判断已挡住重复。
- **L223**（踩过 1 次，最近 PR 630）打标签或建发布页前读远端标签，核对它存在且仍指向受测提交，不认本地残留引用；`gh release create` 带 `--verify-tag`。
- **L478**（踩过 1 次，最近 PR 630）判断 GitHub 发版附件是否就绪时不只看文件名：要求名字明确、state 为 uploaded 且 size 大于 0，缺字段按读不出处理、不写。
<!-- cavil-loop:pitfalls:end -->
