# `client/src/data/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L178**（踩过 1 次，最近 PR 263）不用 GitHub 看板字段值的 creator 或 updatedAt 推断最后一次是谁改的；没有可靠的修改来源时，非空且非目标值不自动覆盖，提示当前值交人决定。
- **L170**（踩过 1 次，最近 PR 255）判断派工标签是否加上只认本次新增的标签事件，不按条目当前有没有该标签来判成功、失败或补加。
<!-- cavil-loop:pitfalls:end -->
