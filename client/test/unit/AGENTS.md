# `client/test/unit/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L115**（踩过 1 次，最近 PR 189）用伪终端驱动交互命令的测试，对每个提示只应答一次并记录应答的是哪个提示；交付前连跑多次确认稳定。
<!-- cavil-loop:pitfalls:end -->
