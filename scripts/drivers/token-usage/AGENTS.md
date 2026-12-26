# `scripts/drivers/token-usage/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L160**（踩过 1 次，最近 PR 247）解析 agent 会话记录认测试命令时，按工具调用类型分别解析参数（标准函数调用先解 JSON，编排代码另走识别）；认出是命令但读不出命令文本时记为解析不了，结果为未知。
- **L161**（踩过 1 次，最近 PR 247）按会话记录给测试命令计数计时时，只查语法的调用不算运行，超时挪到后台的命令不按工具返回时刻计时。
<!-- cavil-loop:pitfalls:end -->
