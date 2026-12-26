# `scripts/public-assets/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L76**（踩过 1 次，最近 PR 623）把「服务在严格模式运行」与「切换核验已完成」分开记录：服务启动状态不得当作发布就绪，验收记录在核验开始时固定进程号、启动时刻、代码与清单标识，写入时比对这组身份，对不上就保留待核验状态；测试覆盖核验中断、核验与落盘之间服务重启。
<!-- cavil-loop:pitfalls:end -->
