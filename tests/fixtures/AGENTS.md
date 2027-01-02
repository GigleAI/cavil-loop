# `tests/fixtures/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L569**（踩过 1 次，最近 PR 743）读取 gh 保存的登录前，清掉 `GH_TOKEN`、`GITHUB_TOKEN`、`GH_ENTERPRISE_TOKEN`、`GITHUB_ENTERPRISE_TOKEN`，假 gh 按同样的取值先后实现。
- **L460**（踩过 1 次，最近 PR 607）改脚本或模板里的 jq 判定表达式时，给组合条件的每一段加括号，并在 CI 实际使用的 jq 版本和本机版本上对拍同一批输入。
<!-- cavil-loop:pitfalls:end -->
