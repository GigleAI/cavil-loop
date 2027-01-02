# `client/test/support/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L114**（踩过 1 次，最近 PR 326）客户端新增会读取源码目录以外文件（如 README）的测试时，同一提交把该文件加进负对照沙盘的复制清单，并确认不改坏时基线是绿的。
<!-- cavil-loop:pitfalls:end -->
