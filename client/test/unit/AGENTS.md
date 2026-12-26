# `client/test/unit/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L80**（踩过 1 次，最近 PR 692）给 daemon 新增或改名 agent 驱动时，同一提交更新客户端单元测试里写死的 agent 列表预期，并在 client 目录跑 `npm test`；不要因为提交没动 `client/`、客户端检查未触发就当作通过。
- **L171**（踩过 1 次，最近 PR 255）控制层测试断言结果提示前，等操作阶段本身变化，不以各步骤状态都成功代替。
- **L151**（踩过 1 次，最近 PR 240）测试来源删除后重加时，先扣住重加自动触发的同步，确认旧读取没有写回，再放开并断言新来源正常落地。
<!-- cavil-loop:pitfalls:end -->
