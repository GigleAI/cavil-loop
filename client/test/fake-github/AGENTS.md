# `client/test/fake-github/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L294**（踩过 1 次，最近 PR 406）解析 GitHub Release 下载地址时，`releases/download/` 之后最后一段作文件名、中间全部作标签（斜杠可能原样或写成 `%2F`），附件比对用解析结果而非转义文字。
- **L152**（踩过 1 次，最近 PR 240）假 GitHub 扣住读取答复时，在请求到达时就定格答复数据，不到放行时才序列化。
<!-- cavil-loop:pitfalls:end -->
