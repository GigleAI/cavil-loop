# `client/test/tauri/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L70**（踩过 1 次，最近 PR 421）真实 App（Tauri + WebDriver）测试的点击要经唯一的公共点击函数，并在点之前把目标元素同步、瞬间滚进视口（不走平滑动画），不要依赖元素恰好在可视区内，也不要改 App 的平滑滚动迁就驱动。
- **L108**（踩过 1 次，最近 PR 173）真实窗口负对照逐项结束后清掉测试驱动进程并确认端口已释放；测试没起来记为判不了，不算按预期变红，也不因此直接删掉该项。
<!-- cavil-loop:pitfalls:end -->
