# 目录经验：`client/test/tauri/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L70
- 规则：真实 App（Tauri + WebDriver）测试的点击要经唯一的公共点击函数，并在点之前把目标元素同步、瞬间滚进视口（不走平滑动画），不要依赖元素恰好在可视区内，也不要改 App 的平滑滚动迁就驱动。
- 适用：client/test/tauri/ 里设置页等可滚动页面中、位置会随内容变长而落到窗口下方的元素。
- 为什么：PR #421 之前设置页的「流程标签」一节变长，把勾选框挤到窗口下方（y=851，窗口高 820）；平滑滚动未结束驱动就判元素不可交互，隐藏启动用例两次都红，平时 main 只跑快速测试，推发版标签前的预检才发现。
- 这样做是对的：PR #421 把滚动放进公共 `click`，复用原 WebDriver 点击而不是 DOM 点击绕过检查，本机与分支 CI 的 8 项真实 App 测试全过（数字出自 PR 与复审评论）。
- Seen 1×: #421 https://github.com/GigleAI/cavil-loop/issues/378#issuecomment-6816790288 [client/test/tauri/]

### L87
- 规则：真实 App（Tauri + WebDriver）测试要把开关类控件置于某状态时，先读它当前是否已是目标状态，不是才点，再轮询等它确实到位；不要盲点切换，读不到状态时让测试失败。
- 适用：client/test/tauri/ 里依赖「显示已关闭」等有产品默认值、且默认值可能随版本变化的开关。
- 为什么：PR #891 查明，新装「流程」看板默认已打开「显示已关闭」，两条真机测试仍无条件点一下反而关掉，找不到 #138 而在每晚完整测试变红；PR 上不跑这些测试，隔一晚才暴露。
- 这样做是对的：PR #891 加共用的 `showClosed()`，读 checked、关着才点、再等勾上，两条测试共用；复审独立重跑 2 条真机测试通过。每晚完整测试的结果在输入里没有，不能宣称已转绿。
- Seen 1×: #891 https://github.com/GigleAI/cavil-loop/pull/891#issuecomment-7861821824 [client/test/tauri/]

### L108
- 规则：真实窗口负对照逐项结束后清掉测试驱动进程并确认端口已释放；测试没起来记为判不了，不算按预期变红，也不因此直接删掉该项。
- 适用：client/test/tauri/ 里逐项改坏、重编并启动真实 App 的负对照脚本。
- 为什么：上一项残留的驱动进程占着端口，下一项测试没起来，对应保护最终没有负对照证明。
- 这样做是对的：每项启动前检查端口空闲，失败时先清理残留并单独重跑该项。
- Seen 1×: #173 https://github.com/GigleAI/cavil-loop/pull/173 [client/test/tauri/]

### L117
- 规则：后台测试改假服务数据前，以本次启动后的汇总通知及其之后的角标确认首轮同步完成，不以任意角标记录或单独的汇总通知为准。
- 适用：client/test/tauri/ 的首轮判断函数及调用它的后台同步测试。
- 为什么：启动时会先把角标清零，汇总通知发出后角标也尚未立即更新，过早改数据会被并入基线或读错基数。
- 这样做是对的：启动前预置一条待处理，经共享判断函数取得基数 1 后再新增第二条，并扣住首轮读取验证慢顺序。
- Seen 1×: #196 https://github.com/GigleAI/cavil-loop/issues/186#issuecomment-6683878718 [client/test/tauri/]

### L118
- 规则：真实 App 测试要重启程序时，结束 WebDriver 会话后先确认本测试的进程已消失（超时清理），再启动下一次。
- 适用：client/test/tauri/ 里先登录退出、再隐藏启动且共用记录文件的场景。
- 为什么：结束会话不等程序退出，残留进程可能把记录写进下一次启动的范围。
- 这样做是对的：按本测试独有的记录文件路径识别进程，超时强杀，并断言重启后首条记录是本次隐藏启动。
- Seen 1×: #196 https://github.com/GigleAI/cavil-loop/pull/196#issuecomment-6686306608 [client/test/tauri/]

### L234
- 规则：改客户端默认搜索或过滤条件时跑 `npm run test:tauri`，依赖特定卡片的用例先显式设定搜索条件再找卡片。
- 适用：client/test/tauri/ 里按固定条目查找看板卡片的真实 App 用例。
- 为什么：新安装默认带上排除已结案的搜索词后，查找已结案卡片的两条原有用例一直失败。
- 这样做是对的：同步后先搜条目编号再找卡片，保留原有写入与隔离断言，不改产品筛选行为。
- Seen 2×: #334 https://github.com/GigleAI/cavil-loop/pull/334#issuecomment-6757864202 [client/test/tauri/] · #500 https://github.com/GigleAI/cavil-loop/pull/500 [client/test/tauri/]

### L433
- 规则：凭外壳记录证明测试操作产生了角标清零等效果时，先让别的来源写不出同样记录（如在窗口隐藏时做 activate），并断言操作前还没有该效果
- 适用：client/test/tauri/ 里测试指令与真实窗口事件会写出同一种记录的用例。
- 为什么：点通知后的真实焦点事件也写「切到 App」和「角标 0」，晚到时会冒充测试操作，让断言误通过。
- 这样做是对的：把该步挪到点通知之前、窗口仍隐藏时，先断言角标为 1，再要求没有窗口显示、正好一条切到 App、之后第一条角标为 0。
- Seen 2×: #579 https://github.com/GigleAI/cavil-loop/pull/579#issuecomment-6952097746 [client/test/tauri/] · #595 https://github.com/GigleAI/cavil-loop/issues/590#issuecomment-7034348144 [client/test/tauri/]

### L434
- 规则：改真实 App 用例的步骤顺序或断言时，同一提交更新 client/README.md 测试表里对应那一行
- 适用：client/test/tauri/ 下返工或重排用例步骤时。
- 为什么：用例挪了顺序后测试表仍写旧顺序，还把默认保留通知的步骤写成会收起通知，被复审打回。
- 这样做是对的：测试表把两项分开写，各自标明 activate 的时点，以及通知是保留还是收起。
- Seen 1×: #579 https://github.com/GigleAI/cavil-loop/pull/579#issuecomment-6952464290 [client/test/tauri/]

### L443
- 规则：客户端后台编译时新读 `client/src-tauri/` 以外的文件时，把所在目录加进 `mutations.mjs` 的 `COPY_ALWAYS`，并跑 `node test/tauri/mutations.mjs --check-copy`。
- 适用：client/ 下后台新增编译时读入的文件，或改动真实窗口负对照的副本拷法时。
- 为什么：后台开始编译时读英文对照表后，副本没带 `client/src/`，7 项负对照每晚都停在编译失败。
- 这样做是对的：副本清单带上 `src`，并在后台快速测试末尾对不改坏的副本跑 `cargo check`。
- Seen 1×: #592 https://github.com/GigleAI/cavil-loop/pull/592 [client/test/tauri/]

### L484
- 规则：把控件收进默认收起且收起时不渲染的区域，或改其显示条件时，搜出真实窗口用例里按该控件标识操作的步骤，同一提交补展开步骤并实跑这些用例。
- 适用：client/src/renderer/ 调整设置页等界面的控件位置或显示条件，而 client/test/tauri/ 有用例操作该控件时。
- 为什么：勾选框收进折叠后，真实窗口的隐藏启动用例在开头就报错，走不到要检查的同步断言。
- 这样做是对的：#635 先点卡片的「高级」、等折叠标记为已展开，再滚动勾选，原断言不变。
- Seen 2×: #635 https://github.com/GigleAI/cavil-loop/issues/631#issuecomment-7056656945 [client/test/tauri/] · #876 https://github.com/GigleAI/cavil-loop/pull/876 [client/test/tauri/]

### L485
- 规则：改变功能实际经过的路径、让旧代码降为兜底时，核对真实窗口负对照里指向该功能的条目，把仍改旧路径的条目改指到新路径。
- 适用：client/src/ 或 client/src-tauri/ 改动事件转交链路，且 client/test/tauri/mutations.mjs 有对应功能的条目时。
- 为什么：旧原文仍在文件里，静态核对发现不了，改坏后测试照常通过，要到夜间运行才暴露。
- 这样做是对的：#635 把链接条目从外壳开新窗口的兜底代码改指到窗口实际转交链接的那一行，条目数不变。
- Seen 1×: #635 https://github.com/GigleAI/cavil-loop/issues/631#issuecomment-7056656945 [client/test/tauri/]
