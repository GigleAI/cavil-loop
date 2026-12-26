# 目录经验：`scripts/drivers/token-usage/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L160
- 规则：解析 agent 会话记录认测试命令时，按工具调用类型分别解析参数（标准函数调用先解 JSON，编排代码另走识别）；认出是命令但读不出命令文本时记为解析不了，结果为未知。
- 适用：scripts/drivers/token-usage/ 里从 codex、Claude 会话记录提取命令的代码。
- 为什么：只用匹配编排代码写法的正则，标准 JSON 参数的测试命令被报成本轮没跑测试。
- 这样做是对的：夹具覆盖 JSON 参数、编排代码写法和解析不了三类，经真实统计入口断言次数与未知状态。
- Seen 1×: #247 https://github.com/GigleAI/cavil-loop/pull/247#issuecomment-6705854873 [scripts/drivers/token-usage/]

### L161
- 规则：按会话记录给测试命令计数计时时，只查语法的调用不算运行，超时挪到后台的命令不按工具返回时刻计时。
- 适用：scripts/drivers/token-usage/ 里按命令名识别测试并用调用与返回时刻估算耗时的代码。
- 为什么：开发中实跑发现 bash -n 被当成一次整套测试，超时挪后台的命令按返回前的时长计了时。
- 这样做是对的：用真实开发会话跑一次统计并逐条核对次数，发现的两处误判各补用例。
- Seen 1×: #247 https://github.com/GigleAI/cavil-loop/pull/247 [scripts/drivers/token-usage/]
