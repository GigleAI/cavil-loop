# `client/test/device/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L596**（踩过 1 次，最近 PR 790）模拟器对系统后台刷新请求明确答不可用时，只把系统路径记为未验证，替身结果单独断言；系统接受请求却没唤醒、或唤醒后任一断言不过都让检查变红。
<!-- cavil-loop:pitfalls:end -->
