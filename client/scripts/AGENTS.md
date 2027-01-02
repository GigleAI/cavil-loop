# `client/scripts/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L335**（踩过 1 次，最近 PR 964）计算 GitHub 发版草稿已等待多久时不用 `created_at`（它是所在提交的时间），改用交接动作写入的附件上传完成时间，读不出按未知处理
- **L343**（踩过 1 次，最近 PR 431）生成发版页更新内容时覆盖上一个已发布版本到本版的整段提交，中间未发布且没写说明、但改了 App 的提交用标题补上。
<!-- cavil-loop:pitfalls:end -->
