# `scripts/remote-access/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L396**（踩过 1 次，最近 PR 535）给常驻远程入口新增客户端依赖的请求时，同一提交提高 remote_access.py 的接口级别，并用「旧进程 + 新磁盘代码」验证能换上新代码、客户端提示正确。
- **L290**（踩过 1 次，最近 PR 400）签名请求的防重放记录须跨服务重启有效，不能只存内存或只比较客户端时间与服务启动时间。
<!-- cavil-loop:pitfalls:end -->
