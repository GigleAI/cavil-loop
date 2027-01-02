# 目录经验：`client/test/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L114
- 规则：客户端新增会读取源码目录以外文件（如 README）的测试时，同一提交把该文件加进负对照沙盘的复制清单，并确认不改坏时基线是绿的。
- 适用：client/test/ 里在复制出的沙盘中运行的单元测试与负对照脚本。
- 为什么：负对照副本原本不复制 README，读取它的新测试在基线里就失败。
- 这样做是对的：在负对照脚本的复制清单里加上 README.md 后重跑基线全过。
- Seen 2×: #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6685228898 [client/test/] · #326 https://github.com/GigleAI/cavil-loop/pull/326 [client/test/ · client/test/support/]

### L119
- 规则：跑真实窗口测试前确认固定的驱动端口没被同机其他工作区占用；被占用时隔离端口运行，或把结果记为无效。
- 适用：client/test/tauri/ 在同一台机器上多个工作区并行跑 WebDriver 测试时。
- 为什么：端口冲突或会话串用会产生与被测代码无关的失败。
- 这样做是对的：在临时副本里只替换两个驱动端口后运行，断言与阈值不变，也不终止别的工作区的驱动。
- Seen 2×: #196 https://github.com/GigleAI/cavil-loop/pull/196#issuecomment-6696625013 [client/test/tauri/] · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8203187732 [client/test/]

### L166
- 规则：窗口测试断言角标等桌面请求结果时，等待该结果本身达到期望值，不以先发出的通知已到达代替。
- 适用：client/test/e2e/ 里同一次同步先后发出通知与角标请求、再做断言的用例。
- 为什么：通知与角标分两次发出，通知出现后立即读角标会读到上一次的值，整套回归偶发变红。
- 这样做是对的：改为轮询角标直到期望值，期望值不放宽、不加固定等待。
- Seen 2×: #254 https://github.com/GigleAI/cavil-loop/pull/254#issuecomment-6709360962 [client/test/e2e/] · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7035421515 [client/test/tauri/]

### L194
- 规则：客户端查询新增 GraphQL 字段时，回放录制数据的假 GitHub 测试要按请求实际选中的字段返回，或核对收到的查询。
- 适用：client/test/ 里用录制数据回放看板查询的测试。
- 为什么：假服务不看查询、照样返回录下的字段，查询漏要 PR 正文时测试仍绿。
- 这样做是对的：返工后查询没选 PR 正文时假回答里也不带正文，删掉该查询字段后看板来源测试变红。
- Seen 1×: #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6731542605 [client/test/]

### L231
- 规则：在同一工作区里，负对照基线与负对照执行器自测要串行运行，不能并行。
- 适用：client/test/ 下本机运行负对照基线和 mutation-runner 自测时。
- 为什么：两者并行时基线出现 8 条失败、串行复跑全过；共用后端构建目录的解释来自读代码，未做隔离实验。
- 这样做是对的：PR #326 复审停掉并行后在同一提交串行重跑基线全过，并保留首轮失败记录。
- Seen 1×: #326 https://github.com/GigleAI/cavil-loop/pull/326#issuecomment-6755209411 [client/test/]

### L265
- 规则：让某来源读失败后要验证恢复时，先手动刷新或把时钟拨过退避时间，不把紧接着的一轮自动同步当作下一次读取。
- 适用：client/test/ 下制造来源读失败、再断言恢复或新数据的控制层与界面用例。
- 为什么：刚失败的来源要等退避时间到了才自动重读，紧接着的一轮会跳过它，用例等不到新数据。
- 这样做是对的：PR #375 两处界面用例改为手动刷新，控制层用例改为把时钟拨过 1、2 分钟。
- Seen 1×: #375 https://github.com/GigleAI/cavil-loop/pull/375#issuecomment-6796589839 [client/test/e2e/ · client/test/unit/]

### L352
- 规则：在客户端假 GitHub 里模拟条目关闭或删除时，改服务端保存的仓库原始数据，不改接口返回的转换对象，改后读回确认再下复现结论
- 适用：client/test/ 下用假 GitHub 写回归或临时复现脚本时。
- 为什么：复审临时脚本改的是查询时新生成的对象，条目并未关闭，那次失败后来被判为无效证据。
- 这样做是对的：终审改为直接修改服务端仓库数据后复跑，公开更正首轮证据并废弃旧脚本。
- Seen 1×: #452 https://github.com/GigleAI/cavil-loop/pull/452#issuecomment-6838434860 [client/test/]

### L359
- 规则：负对照执行器自测里重编后台的用例报空输出时，记录负载与子进程耗时，在低负载下用原样代码和原样超时重跑后再定因。
- 适用：client/test/unit/mutation-runner.test.ts 在本机高负载下运行或复审复跑时。
- 为什么：该用例子进程有 120 秒上限，负载约 83 时输出为空、断言失败，负载约 35 时原样通过。
- 这样做是对的：先确认用例用自带条目清单、不读本次改动的条目，再于低负载原样重跑两文件得 19/19，并保留历史失败记录。
- Seen 3×: #479 https://github.com/GigleAI/cavil-loop/pull/479#issuecomment-6842875870 [client/test/] · #486 https://github.com/GigleAI/cavil-loop/pull/486#issuecomment-6844064238 [client/test/unit/] · #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6844592421 [client/test/unit/]

### L402
- 规则：改客户端后台的返回类型或错误类型时，搜出负对照清单里落在这些位置的替换文字（不只原文），按新类型改指向，并在临时副本里只编译改坏后的代码确认能过。
- 适用：client/src-tauri/ 改类型、且 client/test/mutation/ 有对应条目时。
- 为什么：原文仍在但替换文字还是旧类型时，改坏的副本编译不过，测试没跑起来，到每晚运行才报执行异常。
- 这样做是对的：#543 把三条替换文字改成当前错误类型，临时副本里旧写法编译失败、新写法 `cargo check -p cavil-core` 通过（只编译，是否变红待每晚运行）。
- Seen 1×: #544 https://github.com/GigleAI/cavil-loop/pull/544 [client/test/]

### L403
- 规则：给已有负对照覆盖的限制再加一道关卡时，同一提交把该条目改成多处编辑，让全部关卡一起失效，并推演哪一句断言会变红。
- 适用：client/src/ 里同一限制在按键处理、提交函数等多处把关，且 client/test/mutation/ 有对应条目时。
- 为什么：只拆一道时另一道照样拦住，条目改坏后不变红，证明不了测试能发现限制失效。
- 这样做是对的：#543 把确认框开着时的创建拦截改为一个条目里同时拆按键处理与创建函数两处（实际变红待每晚运行确认）。
- Seen 2×: #544 https://github.com/GigleAI/cavil-loop/pull/544 [client/test/] · #553 https://github.com/GigleAI/cavil-loop/issues/552#issuecomment-6905223472 [client/test/]

### L431
- 规则：用录制数据的界面测试让条目时间按测试里的现在平移后提供；依赖迭代起止日等不平移配置的用例，把窗口时钟（页面加载前装）、假 GitHub 时钟和数据一起放到录制时刻。
- 适用：client/test/ 下用固定日期录制数据、且结果受时间窗或迭代日期影响的界面测试。
- 为什么：固定录制超出客户端 14 天窗口后条目被剔除，迭代结束后拖放目标消失，界面基线随日历变红。
- 这样做是对的：假 GitHub 两份录制用同一整天偏移；依赖已结束迭代的详情排序用例改在录制时刻运行。
- Seen 2×: #573 https://github.com/GigleAI/cavil-loop/pull/573 [client/test/e2e/] · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7039016128 [client/test/tauri/]

### L533
- 规则：客户端单测等异步结果时用随用例时限结束的共用等待或 `expect.poll`，不另设固定超时或固定圈数
- 适用：client/ 下单测里等待后台或控制层达到某状态的用例。
- 为什么：`expect.poll` 默认 1 秒就放弃，各文件自写的等待带固定上限或转满不报错，机器一忙就误判。
- 这样做是对的：统一用 client/test/support/wait.ts，用例超时即停并写明在等什么；`expect.poll` 的时限在 vitest 配置里跟随用例。
- Seen 1×: #670 https://github.com/GigleAI/cavil-loop/pull/670 [client/test/]

### L534
- 规则：每晚负对照脚本只在主进程里经统一函数调用执行器，不用命令替换或子 shell 包裹，并为每次调用写明标准输出去向
- 适用：client/test/mutation/run.sh 新增或修改执行器调用时。
- 为什么：子 shell 里退出丢掉专用失败状态；统一重定向的设计曾漏掉下一步要读的改动清单。
- 这样做是对的：按调用点列表写明输出去向、读取方和两类失败处理，用真实脚本断言失败后后续步骤没有启动。
- Seen 1×: #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7071454375 [client/test/]

### L625
- 规则：模拟器测试在启动超时后会重启应用时，对假服务请求次数的断言要区分是哪一次启动发出的，第一次启动迟到完成不能算进第二次。
- 适用：client/test/ 下在模拟器上跑、启动无结果会再启动一次、又断言授权等请求次数的测试。
- 为什么：首次启动 90 秒内没写出结果但已完成登录，重启后授权次数成了 2 而变红；复审未在 Mac 上复现，不能证明是唯一根因。
- Seen 1×: #835 https://github.com/GigleAI/cavil-loop/pull/835#issuecomment-7468762985 [client/test/]

### L654
- 规则：给渲染层挂载、绘制时机安排单元测试前，先确认客户端单测环境有没有页面；没有就改用真实窗口界面测试。
- 适用：方案要验证 client/ 里组件插入页面、绘制前后的行为时。
- 为什么：客户端单测跑在无页面的 node 环境且未装 jsdom，方案列的时机单测实现时造不出来。
- 这样做是对的：改在真实页面里监听元素插入并立即发键，交付写明与方案不同的原因。
- Seen 1×: #879 https://github.com/GigleAI/cavil-loop/pull/879 [client/test/]
