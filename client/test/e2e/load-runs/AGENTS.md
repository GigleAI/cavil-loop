# `client/test/e2e/load-runs/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L72**（踩过 1 次，最近 PR 538）在负载下跑 e2e 验收且要求「每个采样都在区间内」时，用高频反馈（如按运行进程数每数秒增减补负载循环）控制负载，不靠每分钟看一次滞后的 1 分钟平均值；交付按单个采样统计范围外个数，不以中位数代替。
<!-- cavil-loop:pitfalls:end -->
