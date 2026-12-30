# `tests/lib/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L315**（踩过 1 次，最近 PR 417）为 shell 脚本写禁写法守卫时，先评估逐字匹配的误报代价；可接受就不手写引号、下标、here-doc 解析，也不配自动改写。
- **L140**（踩过 1 次，最近 PR 221）用常驻进程代替每次新启动的 Python 时，调用方的启动相关设置不一致就在执行前退回原方式，异常栈从原脚本帧开始打印。
<!-- cavil-loop:pitfalls:end -->
