# `scripts/weekly-report/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L463**（踩过 1 次，最近 PR 612）Python 处理缓存或网络 JSON 里的数时，先查类型和范围再做浮点转换或有限值判断，并用超大整数走真实入口。
- **L191**（踩过 1 次，最近 PR 274）出 PDF 时把图表嵌进 shadow root 这类独立样式作用域，@font-face 声明要放在页面顶层，并用 pdffonts 核对实际字体。
- **L146**（踩过 1 次，最近 PR 235）脚本启动前环境已预载主项目配置时，读另一个项目配置前先按名字清掉项目专属变量，不靠启动时的环境快照或子 shell 隔离。
<!-- cavil-loop:pitfalls:end -->
