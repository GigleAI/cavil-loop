# `client/test/tauri/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L433**（踩过 2 次，最近 PR 595）凭外壳记录证明测试操作产生了角标清零等效果时，先让别的来源写不出同样记录（如在窗口隐藏时做 activate），并断言操作前还没有该效果
- **L234**（踩过 2 次，最近 PR 500）改客户端默认搜索或过滤条件时跑 `npm run test:tauri`，依赖特定卡片的用例先显式设定搜索条件再找卡片。
- **L87**（踩过 1 次，最近 PR 891）真实 App（Tauri + WebDriver）测试要把开关类控件置于某状态时，先读它当前是否已是目标状态，不是才点，再轮询等它确实到位；不要盲点切换，读不到状态时让测试失败。
- **L443**（踩过 1 次，最近 PR 592）客户端后台编译时新读 `client/src-tauri/` 以外的文件时，把所在目录加进 `mutations.mjs` 的 `COPY_ALWAYS`，并跑 `node test/tauri/mutations.mjs --check-copy`。
- **L434**（踩过 1 次，最近 PR 579）改真实 App 用例的步骤顺序或断言时，同一提交更新 client/README.md 测试表里对应那一行
<!-- cavil-loop:pitfalls:end -->
