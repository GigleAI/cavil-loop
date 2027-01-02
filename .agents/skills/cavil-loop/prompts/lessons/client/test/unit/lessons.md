# 目录经验：`client/test/unit/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L80
- 规则：给 daemon 新增或改名 agent 驱动时，同一提交更新客户端单元测试里写死的 agent 列表预期，并在 client 目录跑 `npm test`；不要因为提交没动 `client/`、客户端检查未触发就当作通过。
- 适用：client/test/unit/ 里断言 daemon 驱动清单的测试。
- 为什么：PR #692 查明，主干新增 Pi 驱动（#683）时没动 `client/`，客户端检查未运行，写死的 agent 列表过期；本 PR 改到 `client/` 才在 vitest 里红出 1 个文件。引入缺口的不是本 PR，记的是问题在本 PR 被查明并修复。PR #693 记录同一处过期预期在手动发版时拦住了客户端正式版的发版前快速测试（同一起事件，未重复计次）。
- 这样做是对的：PR #693 修这处过期预期时只手工把 `pi` 补进期望清单，没有改成按 daemon 目录自动算（那样漏项或多项都测不出），也没有跳过该测试先发版；合并后重新触发发版登记为待办，并写明客户端正式版尚未发出（https://github.com/GigleAI/cavil-loop/pull/693）。
- Seen 1×: #692 https://github.com/GigleAI/cavil-loop/pull/692 [client/test/unit/]

### L115
- 规则：用伪终端驱动交互命令的测试，对每个提示只应答一次并记录应答的是哪个提示；交付前连跑多次确认稳定。
- 适用：client/test/unit/ 里向交互式签名或密钥命令输入密码的测试。
- 为什么：驱动偶发把同一密码提示多数一次，测试时好时坏。
- 这样做是对的：改成按提示逐个应答并记录，连跑 10 次全过。
- Seen 2×: #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6686449706 [client/test/unit/] · #224 https://github.com/GigleAI/cavil-loop/pull/224#issuecomment-6701324227 [client/test/unit/]

### L151
- 规则：测试来源删除后重加时，先扣住重加自动触发的同步，确认旧读取没有写回，再放开并断言新来源正常落地。
- 适用：client/test/unit/ 里删除并重新添加来源、同时扣住旧读取的用例。
- 为什么：添加来源会自动开始同步并合法写盘，「缓存里没有该来源」的断言与它抢时序，全量回归偶发变红。
- 这样做是对的：分别覆盖旧读取先回与新同步先落地两种顺序，并断言两次请求都确实发出。
- Seen 1×: #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6707787517 [client/test/unit/]

### L171
- 规则：控制层测试断言结果提示前，等操作阶段本身变化，不以各步骤状态都成功代替。
- 适用：client/test/unit/ 里对真实控制层和后台的操作结果用例。
- 为什么：步骤全部成功时后台执行标志可能还没清除，全量运行时提示断言偶发失败。
- 这样做是对的：改为等阶段进入等待重读后再断言提示，并保留重读未落地时仍防重的断言。
- Seen 1×: #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710029850 [client/test/unit/]

### L189
- 规则：验证被放弃的同步轮次迟到后的影响时，等控制器发出旧轮次后台处理结束的信号，不以外层 Promise 结束或固定等待代替。
- 适用：client/test/unit/ 里扣住旧响应、用手动刷新放弃旧轮次的控制层用例。
- 为什么：外层 Promise 在放弃时就结束，断言可能抢在旧轮次改状态之前而漏掉缺陷。
- 这样做是对的：先扣住旧读取，让新轮次落地，再放行并等后台结束信号，最后断言安静轮次不整读。
- Seen 1×: #272 https://github.com/GigleAI/cavil-loop/pull/272#issuecomment-6717755925 [client/test/unit/]

### L205
- 规则：给客户端控制层用例注入一次性写盘失败前，先扣住目标读取、等此前的写盘全部落地再打开开关，并断言失败落在目标读取上、随后的预期行为确实发生。
- 适用：client/test/unit/ 里用「下一次写盘失败」开关验证读取重试一类行为的用例。
- 为什么：settled() 只等已入队的缓存写入，不等仍在途中的读取；失败落到更早的重读上时，好坏实现都通过。
- 这样做是对的：#292 扣住最后一次重读后再打开开关，断言失败落在该次且之后又发出一次重读；worker 自报改坏版单跑 10 次全红。
- Seen 1×: #292 https://github.com/GigleAI/cavil-loop/issues/291#issuecomment-6734737829 [client/test/unit/]

### L211
- 规则：断言退出登录等触发的跨进程回调已发生前，等回调自身的开始标志，不以界面已切换代替；挂起操作的放行与等待结束放进 finally。
- 适用：client/test/unit/ 里经真实控制层和后台子进程、用替身挂起凭据删除等操作的用例。
- 为什么：界面先切到登录页，之后才发起凭据删除，只等登录页会偶发变红，并因跳过放行多出未处理异常。
- 这样做是对的：#303 返工后等登录页再等删除开始标志，保留正向断言，在 finally 里放行并等退出结束。
- Seen 3×: #303 https://github.com/GigleAI/cavil-loop/pull/303#issuecomment-6737647249 [client/test/unit/] · #459 https://github.com/GigleAI/cavil-loop/pull/459#issuecomment-6842251535 [client/test/unit/] · #585 https://github.com/GigleAI/cavil-loop/issues/584#issuecomment-6968960523 [client/test/unit/]

### L292
- 规则：新增反复起真实子进程的客户端测试文件后，看全量并行时其他慢用例的耗时与时限余量，先减少重复搭环境的开销。
- 适用：client/test/unit/ 里经真实安装脚本、服务进程或后台子进程的测试。
- 为什么：新增远程测试与既有配置对拍并行占用机器，使接近上限的对拍用例在 CI 超时。
- 这样做是对的：安装环境只搭一次、每例从快照恢复，保留全部用例与断言，并按实测耗时放宽那一项的时限。
- Seen 2×: #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6814674672 [client/test/unit/] · #500 https://github.com/GigleAI/cavil-loop/pull/500 [client/test/unit/]

### L316
- 规则：客户端控制层用例记录请求基线数前，先等加来源等操作自动触发的那轮同步结束，不以设置已写盘代替。
- 适用：client/test/unit/ 里加来源后按请求次数断言重试或不重试的用例。
- 为什么：自动那轮的读请求落在记数之后，又被手动同步放弃重读，预期 1 次实得 2 次。
- 这样做是对的：记数前等同步队列走完并断言来源已判为读取失败，再手动重新同步，原请求数断言不变。
- Seen 1×: #419 https://github.com/GigleAI/cavil-loop/pull/419#issuecomment-6816932672 [client/test/unit/]

### L317
- 规则：客户端单测的准备步骤或用例空闲耗时已接近默认时限时，按实测工作量显式设置超时上限，不删改断言。
- 适用：client/test/unit/ 里准备阶段要打包、克隆仓库，或经真实后端读回大量条目的用例。
- 为什么：空闲约 7 秒的准备步骤配默认 10 秒上限，全量并行时超时并使整文件用例跳过，代码复审打回。
- 这样做是对的：给打包准备步骤和读回 101 条的用例单独设上限并记下空闲耗时；提高上限不代表并发超时已根治。
- Seen 5×: #419 https://github.com/GigleAI/cavil-loop/pull/419#issuecomment-6816932672 [client/test/unit/] · #458 https://github.com/GigleAI/cavil-loop/pull/458#issuecomment-6842643111 [client/test/unit/] · #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6844141566 [client/test/unit/] · #561 https://github.com/GigleAI/cavil-loop/pull/561#issuecomment-6917571415 [client/test/unit/] · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7039608465 [client/test/unit/]

### L409
- 规则：改同步请求的并发、排队或放弃行为时，逐条确认靠扣住请求制造时序的控制层用例仍走得到原场景，并断言场景确实发生。
- 适用：client/src/data/ 改请求顺序或放弃语义，且 client/test/unit/ 有扣住请求来制造先后顺序的用例时。
- 为什么：请求改为一次一个后，原扣住点造不出旧回答迟到和旧轮次晚结束，负对照在合并后的每晚运行里才暴露失效。
- 这样做是对的：#553 先记录一轮同步的实际请求顺序，再改扣住最后一个仓库列表或开头的额度读取，并断言旧读取全部成功、两轮结束先后符合场景。
- Seen 1×: #553 https://github.com/GigleAI/cavil-loop/issues/552#issuecomment-6905223472 [client/test/unit/]

### L554
- 规则：在客户端假 GitHub 里改条目时，REST 与 GraphQL 两份副本（含修改时间）一起改
- 适用：client/test/ 下用假 GitHub 模拟条目在服务端发生变化的用例
- 为什么：夹具只改 REST 副本，两份修改时间差一个多月；新增按详情时间补读后，用例变红
- 这样做是对的：夹具改为两份一起改，用例原断言不动
- Seen 1×: #727 https://github.com/GigleAI/cavil-loop/pull/727 [client/test/unit/]
