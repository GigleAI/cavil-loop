# `client/src-tauri/crates/core/src/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L228**（踩过 1 次，最近 PR 321）客户端经 daemon 自带脚本提供的功能，要处理旧安装没有该脚本的情况；用来升级 daemon 的入口不得依赖这个脚本。
- **L227**（踩过 1 次，最近 PR 319）代跑 daemon 的 setup.sh 接入目录时，以它实际沿用的项目配置里的仓库和 agent 为操作对象，执行前核对，执行后按目录与仓库一起读回。
<!-- cavil-loop:pitfalls:end -->
