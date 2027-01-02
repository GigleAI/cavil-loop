# `client/scripts/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L335**（踩过 1 次，最近 PR 964）计算 GitHub 发版草稿已等待多久时不用 `created_at`（它是所在提交的时间），改用交接动作写入的附件上传完成时间，读不出按未知处理
- **L223**（踩过 1 次，最近 PR 630）打标签或建发布页前读远端标签，核对它存在且仍指向受测提交，不认本地残留引用；`gh release create` 带 `--verify-tag`。
- **L478**（踩过 1 次，最近 PR 630）判断 GitHub 发版附件是否就绪时不只看文件名：要求名字明确、state 为 uploaded 且 size 大于 0，缺字段按读不出处理、不写。
- **L479**（踩过 1 次，最近 PR 630）覆盖草稿发版的附件前先确认它从未公开过：发布时间为空且同名标签确实不存在，任一读不出就不写。
- **L482**（踩过 1 次，最近 PR 630）Windows 上由 Git Bash 调原生程序时，核对以斜杠开头的参数没有被改写成 Windows 路径，并让 Python 输入输出显式用 UTF-8。
<!-- cavil-loop:pitfalls:end -->
