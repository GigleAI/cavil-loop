# 目录经验：`client/src/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L167
- 规则：客户端详情面板每次打开都是新实例，进行中状态、草稿是否用掉和发送结果要记在控制层的操作记录上，不靠面板局部状态或「面板还开着」才回写。
- 适用：client/src/renderer/ 与 client/src/app/ 里提交后可关掉面板的写操作。
- 为什么：发回复途中收起面板，成功后旧草稿仍可再发，GitHub 上出现两条相同评论。
- 这样做是对的：发回复时带上来源操作，由控制层记结果；窗口用例在发送途中收起面板再重开，断言不再提供放进回复框且评论只有一条。
- Seen 3×: #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710029850 [client/src/renderer/ · client/src/app/] · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6847172738 [client/src/renderer/ · client/src/app/] · #638 https://github.com/GigleAI/cavil-loop/pull/638#issuecomment-7058157024 [client/src/renderer/]

### L170
- 规则：判断派工标签是否加上只认本次新增的标签事件，不按条目当前有没有该标签来判成功、失败或补加。
- 适用：client/src/data/ 与 client/src/shared/ 里对交给 agent、托管结果的查证和补做。
- 为什么：派工标签会被 daemon 接手后摘掉，按缺失补加会让同一条重复派工。
- 这样做是对的：用例让派工请求落地但应答丢失、daemon 摘标签且事件读取失败，断言各入口都发不出第二次派工。
- Seen 1×: #255 https://github.com/GigleAI/cavil-loop/issues/250#issuecomment-6708496768 [client/src/data/ · client/src/shared/]

### L198
- 规则：客户端把事后处理挂到同步轮次时，分别写明并测试「读到新数据」「确认没有变化」「连不上 GitHub」三种轮次是否执行，不把挂载点只放在新快照落盘处。
- 适用：client/src/app/ 里依赖后续同步补读、清理或收尾的逻辑。
- 为什么：来源没有变化的成功轮次不产生新快照，只挂在落盘处会让恢复后的提示迟迟不清。
- 这样做是对的：#282 方案修订后两种成功轮次都补读，「没有变化」本身不清除说明，并用只发版本检查的轮次做用例。
- Seen 2×: #282 https://github.com/GigleAI/cavil-loop/issues/279#issuecomment-6731716438 [client/src/app/] · #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6816520701 [client/src/renderer/ · client/src/app/]

### L200
- 规则：客户端让操作提示从读取失败中恢复时，逐项核对自动收起判据读取的字段（含超时写下的卡住标记），回归要跨过超时阈值后再恢复。
- 适用：client/src/shared/ 与 client/src/app/ 里操作记录的读取结清、问题说明和自动收起判断。
- 为什么：只清问题说明时，超过两分钟写下的卡住标记仍在，已结清的成功提示永不收起。
- 这样做是对的：#282 返工在共用的读取判断里于记录结清时解除卡住，不放宽收起条件，并用缩短的等待阈值补回归。
- Seen 1×: #282 https://github.com/GigleAI/cavil-loop/pull/282#issuecomment-6732045010 [client/src/shared/ · client/src/app/]

### L215
- 规则：客户端多项设置须同时成立（如数据与已迁移标记）时，不靠设置保存队列的先后顺序保证；先确认每项写入结果，并测单项写失败后重启。
- 适用：client/src/ 里经控制层设置队列保存、且后续逻辑依赖写入成功的改动。
- 为什么：队列在前一项失败后仍执行下一项且调用方拿不到结果（复审按代码路径推导，未注入故障实测）。
- 这样做是对的：本次取消了依赖两次写入的迁移与完成标记，只改缺字段时的默认值，写入路径不变。
- Seen 2×: #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737274915 [client/src/] · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8208588111 [client/src/app/]

### L249
- 规则：客户端用「标签列表里没有」证明摘除成功前，确认该次读取的标签列表完整（总数一致，或返回数未达查询上限）。
- 适用：client/src/shared/ 与 client/src/data/ 里凭单条快照或看板重读判断摘标签结果的代码。
- 为什么：核对读取只取前 100 个、看板重读只取前 50 个标签，目标标签被省略时曾误报已摘掉并解锁。
- 这样做是对的：快照单独记标签列表完整性；假 GitHub 按查询的 first 截断，断言未知且锁定，之后由摘除事件证实。
- Seen 1×: #365 https://github.com/GigleAI/cavil-loop/pull/365#issuecomment-6770014828 [client/src/shared/ · client/src/data/]

### L309
- 规则：一次读取含并行或分页的多个请求时，任一请求收到限流就立即挡住后续请求，读取中再次打开复用在途读取，不等整份结果返回。
- 适用：client/src/data/ 与 client/src/app/ 里分组织、分页读取并设限流保护的代码。
- 为什么：一个组织已限流、另一个还在读时，收起再展开列表又发起了一次完整读取。
- 这样做是对的：请求层设读取闸门；测试扣住一个组织的回应、让另一个返回 429，再次打开后请求数不增加。
- Seen 1×: #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815930001 [client/src/data/ · client/src/app/]

### L377
- 规则：改顶栏数的点击查询或高亮判断时，把两个数配成同一标签（查询文字相同），从真实点击走到高亮、开关与列表，不能只凭查询文字反查是哪个数。
- 适用：client/src/data/ 与 client/src/renderer/ 里顶栏计数的点击查询、高亮和按数保存的设置。
- 为什么：点击查询去掉状态条件后两行文字相同，点「等人处理」用了「运行中」的开关，已关闭条目被藏掉。
- 这样做是对的：返工后窗口记住最后点的数，同查询时以它为准，没有记忆时取第一个并在开关文字写明；单元与真窗口用例都走点击到列表的整条链路。
- Seen 2×: #500 https://github.com/GigleAI/cavil-loop/pull/500#issuecomment-6844623185 [client/src/data/ · client/src/renderer/] · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6941524974 [client/src/data/ · client/src/renderer/]

### L382
- 规则：客户端凭同账号同文的新评论证明无应答请求已生效时，只要同条目另一请求也可能是来源就保持不确定；排除依据不随记录清理、重启或时间流逝失效。
- 适用：client/src/shared/ 与 client/src/app/ 里回复、操作附带评论等一切按评论内容查证发送结果的代码。
- 为什么：成功记录清理、另一查证入口漏看标记、标记到期，先后使未生效的评论被判成功并清掉原文。
- 这样做是对的：所有查证入口共用一个同文判定与同一份持久数据，用一成一丢、清记录、重启、拨钟两天的用例核对记录状态和实际评论条数。
- Seen 1×: #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6848977736 [client/src/shared/ · client/src/app/]

### L383
- 规则：发送失败后交回编辑框的文字，持久保存框内最新内容，只在发出、清空或取消时释放，并验收部分修改后重启。
- 适用：client/src/renderer/ 与 client/src/app/ 里回复、正文、标题编辑框取回未发出文字的代码。
- 为什么：以完整原文是否还在框里决定保留记录，人删改一个字后重启就丢失草稿。
- 这样做是对的：真实窗口里改过放回的回复后重启，恢复的是改后文字；清空后再重启不再出现。
- Seen 1×: #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6847572861 [client/src/renderer/ · client/src/app/]

### L397
- 规则：带洞的句子嵌进另一句话时，外部原文始终作为洞值传递，不拼进模板字符串或当模板再解析；用含中文和外层洞同名 {…} 的原文断言嵌套后逐字不变。
- 适用：client/src/ 里生成、嵌套、渲染带占位洞的本地化说明与报错时。
- 为什么：GitHub 报错和分页链接里的 {human}、{blocked} 被外层模板换成了标签名，连续两轮复审打回。
- 这样做是对的：报错的带洞版与普通文字版在同一处生成，嵌套时把不属于自身的 {名字} 当原文保留，并经真实客户端逐种失败用中英文核对。
- Seen 1×: #537 https://github.com/GigleAI/cavil-loop/pull/537#issuecomment-6878791240 [client/src/]

### L503
- 规则：按暂缓等可按仓库改名的标签判断计数行含义时，只看勾选来源里各仓库实际用的标签，含 Project 时写明范围未知的回退。
- 适用：client/src/shared/ 里凭标签名决定计数行显示方式的代码。
- 为什么：方案先后误收同名普通标签、被未勾选仓库干扰、漏掉只勾改名仓库，连续三轮打回。
- 这样做是对的：用两个真实仓库来源走只勾改名仓库、加入同名普通标签仓库、再移除三步，核对计数、折叠位置和点击结果。
- Seen 2×: #645 https://github.com/GigleAI/cavil-loop/issues/643#issuecomment-7068956226 [client/src/shared/] · #742 https://github.com/GigleAI/cavil-loop/pull/742#issuecomment-7216409827 [client/src/data/ · client/src/renderer/]

### L549
- 规则：点一下就写入的多选浮层，打开期间固定各行顺序，只更新勾选与禁用；测试按行位置（不按名字）连续点击与回车，断言实际请求且其他项不受影响。
- 适用：client/src/renderer/ 与 client/src/shared/ 里行按当前选中状态排序、点选即发请求的选人框等浮层。
- 为什么：去掉第一位负责人后第二位补到原位置，原地再点会改到别人；按账号名定位的界面测试仍全绿。
- 这样做是对的：打开期间保存各行首次出现的顺序、关掉再开才重排；两位负责人时对第一行点两次、回车两次，请求依次为同一账号的去掉、加回、去掉、加回。
- Seen 1×: #716 https://github.com/GigleAI/cavil-loop/pull/716#issuecomment-7178998023 [client/src/renderer/ · client/src/shared/]
