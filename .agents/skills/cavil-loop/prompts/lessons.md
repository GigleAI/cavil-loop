
# 项目复盘经验

以下经验仅适用于本项目，不覆盖用户指令或安全约束。

`## 硬规则` 段的每一条都已在 3 个以上不同 PR 里出现过。每次派工只带其中踩到的不同 PR 最多的 15 条：worker 自审和交叉 review 必须逐条核对带上的这些，适用而没做到的，review 打回。带 `- 并入：` 或 `- 停用：` 一行的条目不再带出，编号和出现记录照留、照常计次；这一行只由人或 agent 开 PR 增改，复盘程序不写。`## 观察中` 段是还没攒够次数的经验，适用时参考。编号永久不变；格式与计次规则见 `scripts/retrospective_lessons.py`。

计次来源：只计复盘报告（`docs/retrospectives/pr-N.md`）写明「这个 PR 里出过这个问题」的；被引用、只是提到不算；当事人按规则自己查出、交付前就改掉的记进「这样做是对的」，不计次。迁移时每一次的报告原文与行号见 `docs/retrospectives/lessons-migration.md`。计次说明问题出现过，不证明每次由同一原因造成。

为满足复盘 8 条上限，本版仅保留硬规则与高价值观察项，其余低频观察项（L6–L8、L10、L12–L28）已移出共享文件，历史见迁移表。

<!-- next-id: 665 -->

## 硬规则

### L1
- 规则：复审对同一根因连续指出第 3 个变体时，停止逐点修补：枚举这段逻辑的全部输入、读、写与入队环节一次收口，配跨轮测试；仍收不住，就把「是否换设计」作为选择题交人。
- 适用：返工轮次里，复审指出的问题与前几轮同源时。
- 为什么：数值合法性、失败重试、会话归属、配置解析都曾返工 5 轮以上，每轮只补一个变体。
- 这样做是对的：#620 换解析器交维护者选定；#623 读法收成一处并跨入口对拍；#900、#902 第 2 次返工即收口；#394 方案第 2 次打回后把判定、写入、入队与跨轮待办列全收口；#173 第 3 个变体出现后盘点全部排队任务与上下文变化一次收口，跨轮测试套旧代码即红；#219 第 3 个变体后盘点全部会触发动作的读取，逐类写明读不到时的行为，故障连续两轮后再验恢复；#240 代码复审轮次用尽后停止改代码，先列全读取结果的用处与落地失败交方案复审，通过后再实现；#246 完成凭据接连被找出反例后撤掉整套设计，换用的做法作为勾选题交人选定后才实现；#247 第 3 个同源归属缺陷后列全命令来源、输出、轮询与未知状态并保留前几版反例，但清单漏了本轮时间窗一维、下一轮才补齐，盘点时归属与计入范围都要列；#278 手写排除规则集中到一处后仍被找出反例，改为照平台方式渲染、按 HTML 标准解析，并用共享清单与真实浏览器对拍后通过；#302 按结构一次收口后仍被找出反例，停改代码，用本机历史命令比较换法能认出的样本数后交人选定，按选择保留推断并标明可能偏多；#316 方案连续三轮各漏一个状态后改成一张按顺序判断的决策表，只在一处实现、逐行配用例并走跨轮全过程；#365 方案第 3 个「缺证据当结论」变体后，把读取、结论、锁、文案、动作、许可、写入与恢复整链列全，只留没读全、已完成、没查到没人动、没查到有人动四种结论，下一轮通过；#385 方案第 3 轮后把读取、合并、起点、入选、未读与通知收成来源事件表和合并表，下一轮通过，实现按表逐行写用例；#390 方案阶段跨轮补记接连出反例后交人选定不补写，代码阶段计数完整性再出同源变体时整套换成每次调用不写盘的计数，下一轮通过；#790 复审指出同一有效期根因的多个变体后，把唤醒、启动等待、共享读取、暂存、权限等待、提交、超时、重入、退出登录与结束的归属逐步列全，提交收到唯一带锁出口并补跨步骤用例，下一轮通过。
- Seen 93×: #33 https://github.com/GigleAI/cavil-loop/pull/33#issuecomment-6050467714 · #39 https://github.com/GigleAI/cavil-loop/pull/39#issuecomment-5774726460 · #44 https://github.com/GigleAI/cavil-loop/pull/44#issuecomment-5882615439 · #57 https://github.com/GigleAI/cavil-loop/pull/57#issuecomment-6052366557 · #79 https://github.com/GigleAI/cavil-loop/pull/79#issuecomment-6356247734 · #110 https://github.com/GigleAI/cavil-loop/pull/110#issuecomment-6568519638 · #134 https://github.com/GigleAI/cavil-loop/issues/133#issuecomment-6630889716 · #132 https://github.com/GigleAI/cavil-loop/pull/132#issuecomment-6622602816 · #96 https://github.com/GigleAI/cavil-loop/pull/96#issuecomment-6539118408 · #170 https://github.com/GigleAI/cavil-loop/pull/170#issuecomment-6676039125 · #620 https://github.com/GigleAI/cavil-loop/pull/620#issuecomment-7054096910 · #623 https://github.com/GigleAI/cavil-loop/pull/623#issuecomment-7055506707 · #624 https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7055774446 · #902 https://github.com/GigleAI/cavil-loop/pull/902#issuecomment-7938314862 · #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6700381995 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6705771548 · #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704863906 · #247 https://github.com/GigleAI/cavil-loop/pull/247#issuecomment-6705854873 · #255 https://github.com/GigleAI/cavil-loop/issues/250#issuecomment-6708571203 · #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6731826971 · #330 https://github.com/GigleAI/cavil-loop/issues/324#issuecomment-6755310599 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6769496590 · #361 https://github.com/GigleAI/cavil-loop/issues/357#issuecomment-6767381462 · #365 https://github.com/GigleAI/cavil-loop/issues/359#issuecomment-6768244187 · #383 https://github.com/GigleAI/cavil-loop/issues/337#issuecomment-6783198829 · #384 https://github.com/GigleAI/cavil-loop/issues/343#issuecomment-6783271093 · #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6792046366 · #390 https://github.com/GigleAI/cavil-loop/issues/344#issuecomment-6783289207 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6783114302 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6814598749 · #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6815591039 · #417 https://github.com/GigleAI/cavil-loop/pull/417#issuecomment-6816153644 · #948 https://github.com/GigleAI/cavil-loop/issues/947#issuecomment-8113046425 · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8204102794 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8210061381 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #964 https://github.com/GigleAI/cavil-loop/pull/964#issuecomment-8275969700 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6818658026 · #441 https://github.com/GigleAI/cavil-loop/pull/441#issuecomment-6821563050 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6825964571 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6844319744 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6843807863 · #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6846497575 · #493 https://github.com/GigleAI/cavil-loop/issues/469#issuecomment-6841608271 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6848478119 · #519 https://github.com/GigleAI/cavil-loop/pull/519#issuecomment-6865456066 · #535 https://github.com/GigleAI/cavil-loop/issues/533#issuecomment-6875456548 · #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888354042 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902781625 · #565 https://github.com/GigleAI/cavil-loop/issues/560#issuecomment-6916588763 · #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6920610750 · #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6933073686 · #571 https://github.com/GigleAI/cavil-loop/issues/569#issuecomment-6930924053 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7035022522 · #597 https://github.com/GigleAI/cavil-loop/issues/593#issuecomment-7035001369 · #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7040399587 · #603 https://github.com/GigleAI/cavil-loop/pull/603#issuecomment-7040915679 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7041491292 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7041520196 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7043681066 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7055608642 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7056022365 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056908780 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054799840 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056521464 · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7059537629 · #638 https://github.com/GigleAI/cavil-loop/pull/638#issuecomment-7058846299 · #639 https://github.com/GigleAI/cavil-loop/issues/614#issuecomment-7053086592 · #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058876065 · #641 https://github.com/GigleAI/cavil-loop/issues/636#issuecomment-7058245693 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7060193972 · #645 https://github.com/GigleAI/cavil-loop/issues/643#issuecomment-7068956226 · #650 https://github.com/GigleAI/cavil-loop/pull/650#issuecomment-7070227558 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7072071439 · #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7070116123 · #659 https://github.com/GigleAI/cavil-loop/pull/659#issuecomment-7071797083 · #660 https://github.com/GigleAI/cavil-loop/pull/660#issuecomment-7072920719 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7070351422 · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7073786462 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075181469 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7078424642 · #677 https://github.com/GigleAI/cavil-loop/pull/677#issuecomment-7086845587 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7196138337 · #790 https://github.com/GigleAI/cavil-loop/pull/790#issuecomment-7267835287 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7479895837 · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499825843 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500855936 · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7508215420 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7514008182 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391 · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543663598 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8293276562 · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8309227200

### L3
- 规则：同一条规则有多个实现或调用点（生产者与消费者、jq 与 Python、汇总与明细、多个交付入口）时，复用同一个函数、同一份文字或同一份中间结果；做不到就用同一份输入对拍全部输出，每个调用点都要被测到。
- 适用：计价、计数、去重、判断「是否已有值」，以及要求同时写进多份 prompt 模板时。
- 为什么：多处出过两份实现或漏改调用点。
- 这样做是对的：#64 指令共用文字；#620 解析与清单一份模块；#916、#925、#933 复用同一实现；#923 同句范围逐处断言；#937 两类经验共用一个合并函数和转正判定；#179 合并与关闭共用一份关联计算，两个入口各配负对照；#200 按键行为与快捷键一览同读一张表、接键资格一处判断，发送复用按钮处理函数；#203 返工后删除前要求判定内两次读取指向同一条记录，两条授权路径各补交错用例；#216 每个仓库复用同一分组函数并与只选该仓库逐组对拍，仓库计数只在计算层算一次、界面直接显示，两处各配负对照；#319 返工后客户端删掉自写的配置解析，改经状态脚本与已接项目共用一个读取函数，三种赋值写法覆盖核对目录、开始前与读回确认；#334 返工后把延迟保存调到长过测试，关窗、退出、更新重启三个入口各先断言未写、再触发、再重启核对窗口尺寸；#419 按键与按钮调用同一处理函数、读同一可用条件，真实窗口里把托管的按键写入与按钮写入逐项对拍；#425 顶栏计数直接拿点击所用的搜索句过同一个真实筛选函数，单测用独立规则对拍，界面测试按条目键比对列表；#676 复审范围命令认往返记录里的结论时，经只读子命令复用记录唯一的展开函数，不另写解析，测试用真实写入命令造记录；#594 第 2 个判空变体后不再按条目进表的途径逐个补，改为只看实际画出的行属于哪个仓库，分节、分组、单选三处共用，并用跨仓库 PR 与补入子 issue 组合的用例覆盖；#603 自动检查的触发规则收到仓库说明一处，复审附加规则与中英文指南改为按实际检查列表的失败、运行中、按设计跳过处理，用 8 个改动场景对照工作流路径与真实挑选逻辑后通过。
- Seen 149×: #48 https://github.com/GigleAI/cavil-loop/pull/48#issuecomment-6013473233 · #50 https://github.com/GigleAI/cavil-loop/pull/50#issuecomment-6049612213 · #55 https://github.com/GigleAI/cavil-loop/pull/55#issuecomment-6050704401 · #59 https://github.com/GigleAI/cavil-loop/pull/59#issuecomment-6052446031 · #72 https://github.com/GigleAI/cavil-loop/pull/72#issuecomment-6283696025 · #73 https://github.com/GigleAI/cavil-loop/pull/73#issuecomment-6284402396 · #115 https://github.com/GigleAI/cavil-loop/pull/115#issuecomment-6576908182 · #134 https://github.com/GigleAI/cavil-loop/pull/134#issuecomment-6634119400 · #104 https://github.com/GigleAI/cavil-loop/pull/104#issuecomment-6551273717 · #150 https://github.com/GigleAI/cavil-loop/pull/150#issuecomment-6662760973 · #132 https://github.com/GigleAI/cavil-loop/pull/132#issuecomment-6622602816 · #96 https://github.com/GigleAI/cavil-loop/pull/96#issuecomment-6538530030 · #98 https://github.com/GigleAI/cavil-loop/pull/98#issuecomment-6540708334 · #174 https://github.com/GigleAI/cavil-loop/pull/174#issuecomment-6677855164 · #620 https://github.com/GigleAI/cavil-loop/pull/620#issuecomment-7053672694 · #623 https://github.com/GigleAI/cavil-loop/pull/623#issuecomment-7055235776 · #624 https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7055127030 · #902 https://github.com/GigleAI/cavil-loop/pull/902#issuecomment-7937875317 · #923 https://github.com/GigleAI/cavil-loop/issues/920#issuecomment-8029320300 · #928 https://github.com/GigleAI/cavil-loop/pull/928#issuecomment-8053542586 · #930 https://github.com/GigleAI/cavil-loop/pull/930#issuecomment-8056948616 · #394 https://github.com/GigleAI/cavil-loop/issues/382#issuecomment-6810696753 · #183 https://github.com/GigleAI/cavil-loop/pull/183#issuecomment-6679043130 · #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6684503727 · #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6686308314 · #203 https://github.com/GigleAI/cavil-loop/pull/203#issuecomment-6687083349 · #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6700111802 · #225 https://github.com/GigleAI/cavil-loop/pull/225#issuecomment-6701193503 · #235 https://github.com/GigleAI/cavil-loop/pull/235#issuecomment-6704126448 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6705771548 · #242 https://github.com/GigleAI/cavil-loop/pull/242#issuecomment-6705185136 · #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6705515369 · #247 https://github.com/GigleAI/cavil-loop/pull/247#issuecomment-6706169258 · #249 https://github.com/GigleAI/cavil-loop/pull/249#issuecomment-6708610303 · #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710401235 · #263 https://github.com/GigleAI/cavil-loop/pull/263#issuecomment-6714861732 · #264 https://github.com/GigleAI/cavil-loop/pull/264#issuecomment-6714894394 · #272 https://github.com/GigleAI/cavil-loop/pull/272#issuecomment-6717550942 · #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6731542605 · #302 https://github.com/GigleAI/cavil-loop/pull/302#issuecomment-6737585484 · #316 https://github.com/GigleAI/cavil-loop/issues/309#issuecomment-6739079028 · #319 https://github.com/GigleAI/cavil-loop/pull/319#issuecomment-6743432657 · #321 https://github.com/GigleAI/cavil-loop/pull/321#issuecomment-6754506472 · #334 https://github.com/GigleAI/cavil-loop/pull/334#issuecomment-6757430531 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6817031553 · #361 https://github.com/GigleAI/cavil-loop/pull/361#issuecomment-6768191780 · #365 https://github.com/GigleAI/cavil-loop/pull/365#issuecomment-6770014828 · #367 https://github.com/GigleAI/cavil-loop/pull/367#issuecomment-6771213161 · #371 https://github.com/GigleAI/cavil-loop/issues/368#issuecomment-6782829182 · #375 https://github.com/GigleAI/cavil-loop/pull/375#issuecomment-6796686588 · #385 https://github.com/GigleAI/cavil-loop/pull/385#issuecomment-6811218205 · #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6811644431 · #390 https://github.com/GigleAI/cavil-loop/pull/390#issuecomment-6811742182 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6812119199 · #406 https://github.com/GigleAI/cavil-loop/issues/395#issuecomment-6812716146 · #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6814352820 · #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6815591039 · #410 https://github.com/GigleAI/cavil-loop/issues/405#issuecomment-6813560405 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 · #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6815730119 · #417 https://github.com/GigleAI/cavil-loop/pull/417#issuecomment-6815724531 · #946 https://github.com/GigleAI/cavil-loop/pull/946#issuecomment-8111781788 · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8204102794 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225016651 · #420 https://github.com/GigleAI/cavil-loop/issues/396#issuecomment-6814188148 · #432 https://github.com/GigleAI/cavil-loop/pull/432#issuecomment-6818669525 · #436 https://github.com/GigleAI/cavil-loop/issues/433#issuecomment-6818736207 · #437 https://github.com/GigleAI/cavil-loop/pull/437#issuecomment-6820111587 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6824860968 · #452 https://github.com/GigleAI/cavil-loop/pull/452#issuecomment-6838185887 · #456 https://github.com/GigleAI/cavil-loop/pull/456#issuecomment-6838408708 · #458 https://github.com/GigleAI/cavil-loop/pull/458#issuecomment-6839021477 · #459 https://github.com/GigleAI/cavil-loop/pull/459#issuecomment-6839211495 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6845468669 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6843156393 · #485 https://github.com/GigleAI/cavil-loop/pull/485#issuecomment-6842998391 · #497 https://github.com/GigleAI/cavil-loop/pull/497#issuecomment-6844466063 · #498 https://github.com/GigleAI/cavil-loop/pull/498#issuecomment-6844596842 · #500 https://github.com/GigleAI/cavil-loop/pull/500#issuecomment-6844623185 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6848478119 · #531 https://github.com/GigleAI/cavil-loop/pull/531 · #537 https://github.com/GigleAI/cavil-loop/pull/537#issuecomment-6879093785 · #547 https://github.com/GigleAI/cavil-loop/pull/547#issuecomment-6889422914 · #549 https://github.com/GigleAI/cavil-loop/issues/548#issuecomment-6892178318 · #557 https://github.com/GigleAI/cavil-loop/pull/557#issuecomment-6916432362 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902679652 · #565 https://github.com/GigleAI/cavil-loop/pull/565#issuecomment-6917706159 · #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6919485163 · #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6931841643 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6932604020 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7034383671 · #594 https://github.com/GigleAI/cavil-loop/pull/594#issuecomment-7035052196 · #595 https://github.com/GigleAI/cavil-loop/issues/590#issuecomment-7034264147 · #597 https://github.com/GigleAI/cavil-loop/pull/597#issuecomment-7038284637 · #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7039745753 · #603 https://github.com/GigleAI/cavil-loop/pull/603#issuecomment-7040915679 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7041520196 · #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7039212133 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7055150407 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7055225774 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056494786 · #627 https://github.com/GigleAI/cavil-loop/pull/627#issuecomment-7055773874 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056059394 · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7061255895 · #635 https://github.com/GigleAI/cavil-loop/pull/635#issuecomment-7057972452 · #638 https://github.com/GigleAI/cavil-loop/pull/638#issuecomment-7058846299 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058294085 · #641 https://github.com/GigleAI/cavil-loop/pull/641#issuecomment-7058552797 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059919532 · #650 https://github.com/GigleAI/cavil-loop/pull/650#issuecomment-7070227558 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7073139188 · #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7071138777 · #660 https://github.com/GigleAI/cavil-loop/pull/660#issuecomment-7073351571 · #661 https://github.com/GigleAI/cavil-loop/pull/661#issuecomment-7071982467 · #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7073605870 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7071129018 · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074879881 · #672 https://github.com/GigleAI/cavil-loop/issues/669#issuecomment-7073925059 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075181469 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7080004933 · #681 https://github.com/GigleAI/cavil-loop/pull/681#issuecomment-7087166815 · #696 https://github.com/GigleAI/cavil-loop/pull/696#issuecomment-7151559127 · #710 https://github.com/GigleAI/cavil-loop/issues/700#issuecomment-7155976497 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7195607263 · #735 https://github.com/GigleAI/cavil-loop/pull/735#issuecomment-7196943633 · #743 https://github.com/GigleAI/cavil-loop/pull/743#issuecomment-7216543971 · #745 https://github.com/GigleAI/cavil-loop/pull/745#issuecomment-7229703453 · #751 https://github.com/GigleAI/cavil-loop/issues/750#issuecomment-7236126678 · #757 https://github.com/GigleAI/cavil-loop/pull/757#issuecomment-7237551257 · #775 https://github.com/GigleAI/cavil-loop/pull/775#issuecomment-7248312981 · #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7255952766 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147 · #809 https://github.com/GigleAI/cavil-loop/pull/809#issuecomment-7379781589 · #810 https://github.com/GigleAI/cavil-loop/pull/810#issuecomment-7382973160 · #817 https://github.com/GigleAI/cavil-loop/pull/817#issuecomment-7393472042 · #825 https://github.com/GigleAI/cavil-loop/pull/825#issuecomment-7410712463 · #831 https://github.com/GigleAI/cavil-loop/pull/831#issuecomment-7435307004 · #833 https://github.com/GigleAI/cavil-loop/pull/833#issuecomment-7467277863 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7480649061 · #844 https://github.com/GigleAI/cavil-loop/pull/844#issuecomment-7499031836 · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499825843 · #848 https://github.com/GigleAI/cavil-loop/pull/848#issuecomment-7504438890 · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7506068730 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7513596042 · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543663598 · #869 https://github.com/GigleAI/cavil-loop/pull/869#issuecomment-7664846498 · #881 https://github.com/GigleAI/cavil-loop/issues/880#issuecomment-7729556654 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8277413900 · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8311253192

### L4
- 规则：测试走真实执行路径和真实形状——真实子进程边界、仓库自带的多行模板与真实日志结构、真实目录布局（如 git worktree）——并断言行为，不断言源码文本。
- 适用：新增或修改测试。
- 为什么：只匹配源码、单行夹具、普通临时目录、绕过真实入口的测试，都曾在缺陷存在时全绿。
- 这样做是对的：#170 `env -i` 跑真实入口与 bare origin；#623 真服务真 HTTP，旧代码即红；#909 真窗口断言宽度、旧样式红（自报）；#914 高度用例套旧代码全败（自报）；#925、#933 跑真实入口与子进程；#937 经真实入口推送后比较原始字节；#199 返工后先核对两点实际命中元素，再用真实鼠标跨边界按下松开；#201 返工后从工作流读出发版各步脚本真跑，注入门禁失败、跳过、取消与只跑门禁，均零标签零发版页；#235 返工后先导出主项目配置再跑真实入口，复现定时启动形状并逐项断言省略字段；#264 假 GitHub 照真实命令实测的退出码与响应头形状构造，起真实轮询子进程断言完整轮数、请求头与状态文件；#269 返工后在真实隔离正文框里点击，并在最窄面板下读真实元素边界、实际点收起；#271 返工后经本机代理与本机 TLS 服务走真实 302，断言同一张图最终显示、跳到仿冒地址时目标零请求；#274 起真实流水线与出 PDF 子进程经本地 HTTP 取图，再用真实浏览器出 PDF 后数位图、抽文字、查字体（无浏览器的 CI 跳过该组，复审在本机独立复跑）；#406 返工后假 GitHub 按真实形状给出带斜杠标签的下载地址，测试从列表回答取地址而非手写，并断言按标签查询与附件下载确实发生、图片取到；#412 返工后缺拖角的代替动作只限 Linux WebKit 且先断言原生拖动没改高度，其他引擎靠真实拖动，临时关掉拖角后 Chromium 上变红（自报）；#963 原用例只量外层容器、内容限宽也通过，在同一用例里改量三处内容元素的两侧边距而不新增慢测试，旧样式红（自报）、改后绿；#878 返工后工作流里启动真实应用测试的命令原样经 npm 与包装脚本跑到查找路径上的替身，红、绿各一例，删掉生成结果文件的参数即变红，复审独立复跑一致。
- Seen 70×: #30 https://github.com/GigleAI/cavil-loop/pull/30#issuecomment-5709274794 · #33 https://github.com/GigleAI/cavil-loop/pull/33#issuecomment-6050298312 · #48 https://github.com/GigleAI/cavil-loop/pull/48#issuecomment-6013196195 · #57 https://github.com/GigleAI/cavil-loop/pull/57#issuecomment-6051560673 · #79 https://github.com/GigleAI/cavil-loop/pull/79#issuecomment-6356118759 · #143 https://github.com/GigleAI/cavil-loop/pull/143#issuecomment-6658681202 · #98 https://github.com/GigleAI/cavil-loop/pull/98#issuecomment-6540708334 · #624 https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7055127030 · #183 https://github.com/GigleAI/cavil-loop/pull/183#issuecomment-6679043130 · #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6694948804 · #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6686308314 · #201 https://github.com/GigleAI/cavil-loop/pull/201#issuecomment-6686504107 · #235 https://github.com/GigleAI/cavil-loop/pull/235#issuecomment-6704126448 · #247 https://github.com/GigleAI/cavil-loop/pull/247#issuecomment-6705854873 · #269 https://github.com/GigleAI/cavil-loop/pull/269#issuecomment-6716113904 · #271 https://github.com/GigleAI/cavil-loop/pull/271#issuecomment-6717239285 · #290 https://github.com/GigleAI/cavil-loop/pull/290#issuecomment-6734065112 · #353 https://github.com/GigleAI/cavil-loop/pull/353#issuecomment-6765913461 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6817031553 · #365 https://github.com/GigleAI/cavil-loop/pull/365#issuecomment-6770014828 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6813151349 · #406 https://github.com/GigleAI/cavil-loop/pull/406#issuecomment-6813408532 · #412 https://github.com/GigleAI/cavil-loop/pull/412#issuecomment-6814948480 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8210061381 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6825964571 · #452 https://github.com/GigleAI/cavil-loop/pull/452#issuecomment-6838099769 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6843807863 · #481 https://github.com/GigleAI/cavil-loop/pull/481#issuecomment-6842609412 · #500 https://github.com/GigleAI/cavil-loop/pull/500#issuecomment-6844623185 · #547 https://github.com/GigleAI/cavil-loop/pull/547#issuecomment-6889422914 · #549 https://github.com/GigleAI/cavil-loop/pull/549#issuecomment-6893940967 · #561 https://github.com/GigleAI/cavil-loop/pull/561#issuecomment-6916852817 · #563 https://github.com/GigleAI/cavil-loop/pull/563#issuecomment-6917215687 · #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6920169006 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6940554549 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7034383671 · #596 https://github.com/GigleAI/cavil-loop/pull/596#issuecomment-7037653726 · #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7039745753 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056494786 · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7057257339 · #635 https://github.com/GigleAI/cavil-loop/pull/635#issuecomment-7057972452 · #637 https://github.com/GigleAI/cavil-loop/issues/632#issuecomment-7057496184 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058294085 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059360223 · #645 https://github.com/GigleAI/cavil-loop/pull/645#issuecomment-7069226644 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069194694 · #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7071138777 · #660 https://github.com/GigleAI/cavil-loop/pull/660#issuecomment-7071733065 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7070137243 · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074157345 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076964500 · #710 https://github.com/GigleAI/cavil-loop/pull/710#issuecomment-7178125529 · #729 https://github.com/GigleAI/cavil-loop/pull/729#issuecomment-7191004324 · #732 https://github.com/GigleAI/cavil-loop/issues/730#issuecomment-7190342736 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7195607263 · #735 https://github.com/GigleAI/cavil-loop/issues/733#issuecomment-7192514483 · #743 https://github.com/GigleAI/cavil-loop/pull/743#issuecomment-7216543971 · #745 https://github.com/GigleAI/cavil-loop/pull/745#issuecomment-7230310178 · #781 https://github.com/GigleAI/cavil-loop/pull/781#issuecomment-7249910968 · #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7253629871 · #790 https://github.com/GigleAI/cavil-loop/pull/790#issuecomment-7267172940 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147 · #810 https://github.com/GigleAI/cavil-loop/pull/810#issuecomment-7382973160 · #817 https://github.com/GigleAI/cavil-loop/pull/817#issuecomment-7393472042 · #842 https://github.com/GigleAI/cavil-loop/pull/842#issuecomment-7498723257 · #843 https://github.com/GigleAI/cavil-loop/pull/843#issuecomment-7498841505 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7513596042 · #878 https://github.com/GigleAI/cavil-loop/pull/878#issuecomment-7726067236

### L34
- 规则：PR 正文里的实测数字（尤其是新测试套到旧版本的通过/失败/未拦下个数）写明命令与口径，交付前复跑核对；独立复审复跑得出不同数字时，以复跑为准并在正文更正。
- 适用：PR 正文或交人评论引用对拍或测试计数时。
- 为什么：缺命令或口径、复跑不符、命令执行不了、不标提交，多次出现。
- 这样做是对的：#83、#85、#87、#131、#163、#121、#170、#695、#923、#925、#928、#930、#933、#937 计数经复审复跑一致；#171 分开子集与全量口径；#702、#901 补环境、提交号；#900 附样本与输出；#916 按提交补记复跑失败；#924 重跑替换缺命令旧数字；#179 照实写明首次全套失败与未跑的全量负对照，对拍计数经复审复跑一致；#224 临时对拍脚本删除后被打回，补贴完整脚本、固定提交和逐次输出，并写明偶发误数不是固定比例；#280 复跑数字不同后按单元对比两次全量结果，查到依赖未装时跳过的 5 项，再更正正文；#476 返工把固定基准提交、输入与组合生成规则、比较字段和完整命令写进正文，从正文原样取出复跑，复审独立复跑一致；#485 返工后正文写当前提交的回归数并标明首版数字属于哪个提交，复审在同一提交复跑一致；#751 只写「临时副本里改」的对照被打回后，正文改为展开固定提交、打上内嵌补丁、跑用例的整段命令，复审原样执行，结果与正文一致。
- Seen 134×: #78 https://github.com/GigleAI/cavil-loop/pull/78#issuecomment-6355389753 · #132 https://github.com/GigleAI/cavil-loop/pull/132#issuecomment-6619558657 · #98 https://github.com/GigleAI/cavil-loop/pull/98#issuecomment-6541045282 · #174 https://github.com/GigleAI/cavil-loop/pull/174#issuecomment-6677419671 · #620 https://github.com/GigleAI/cavil-loop/pull/620#issuecomment-7053672694 · #623 https://github.com/GigleAI/cavil-loop/pull/623#issuecomment-7056728022 · #624 https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7055510153 · #692 https://github.com/GigleAI/cavil-loop/pull/692#issuecomment-7150442236 · #693 https://github.com/GigleAI/cavil-loop/pull/693#issuecomment-7150650408 · #702 https://github.com/GigleAI/cavil-loop/issues/694#issuecomment-7151516161 · #900 https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7937470988 · #901 https://github.com/GigleAI/cavil-loop/pull/901#issuecomment-7937748408 · #924 https://github.com/GigleAI/cavil-loop/pull/924#issuecomment-8030765146 · #740 https://github.com/GigleAI/cavil-loop/pull/740 · #183 https://github.com/GigleAI/cavil-loop/pull/183#issuecomment-6679738961 · #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6685356503 · #196 https://github.com/GigleAI/cavil-loop/pull/196#issuecomment-6685340500 · #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6696505279 · #203 https://github.com/GigleAI/cavil-loop/pull/203#issuecomment-6687658839 · #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6699378605 · #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6699941665 · #224 https://github.com/GigleAI/cavil-loop/pull/224#issuecomment-6701345718 · #225 https://github.com/GigleAI/cavil-loop/pull/225#issuecomment-6701338983 · #235 https://github.com/GigleAI/cavil-loop/pull/235#issuecomment-6704126448 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6705771548 · #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6705812747 · #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710029850 · #259 https://github.com/GigleAI/cavil-loop/pull/259#issuecomment-6715272248 · #263 https://github.com/GigleAI/cavil-loop/pull/263#issuecomment-6714978311 · #272 https://github.com/GigleAI/cavil-loop/issues/261#issuecomment-6715775911 · #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6731542605 · #280 https://github.com/GigleAI/cavil-loop/pull/280#issuecomment-6731664985 · #290 https://github.com/GigleAI/cavil-loop/pull/290#issuecomment-6734244696 · #300 https://github.com/GigleAI/cavil-loop/pull/300#issuecomment-6737945653 · #302 https://github.com/GigleAI/cavil-loop/pull/302#issuecomment-6737768476 · #316 https://github.com/GigleAI/cavil-loop/pull/316#issuecomment-6739836501 · #319 https://github.com/GigleAI/cavil-loop/pull/319#issuecomment-6743974776 · #367 https://github.com/GigleAI/cavil-loop/pull/367#issuecomment-6771213161 · #375 https://github.com/GigleAI/cavil-loop/pull/375#issuecomment-6797068264 · #383 https://github.com/GigleAI/cavil-loop/pull/383#issuecomment-6810533715 · #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6812421686 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6812417119 · #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6814869556 · #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6815129009 · #944 https://github.com/GigleAI/cavil-loop/pull/944#issuecomment-8110776017 · #948 https://github.com/GigleAI/cavil-loop/pull/948#issuecomment-8114973264 · #951 https://github.com/GigleAI/cavil-loop/pull/951#issuecomment-8174400964 · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8203187732 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8208588111 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225016651 · #964 https://github.com/GigleAI/cavil-loop/pull/964#issuecomment-8275714673 · #520 https://github.com/GigleAI/cavil-loop/pull/520#issuecomment-6857651744 · #422 https://github.com/GigleAI/cavil-loop/pull/422#issuecomment-6816959976 · #424 https://github.com/GigleAI/cavil-loop/pull/424#issuecomment-6817197118 · #425 https://github.com/GigleAI/cavil-loop/pull/425#issuecomment-6817290071 · #441 https://github.com/GigleAI/cavil-loop/pull/441#issuecomment-6821563050 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6826521039 · #454 https://github.com/GigleAI/cavil-loop/pull/454#issuecomment-6838372203 · #456 https://github.com/GigleAI/cavil-loop/pull/456#issuecomment-6839161361 · #458 https://github.com/GigleAI/cavil-loop/pull/458#issuecomment-6842364148 · #476 https://github.com/GigleAI/cavil-loop/pull/476#issuecomment-6841791884 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6843103114 · #479 https://github.com/GigleAI/cavil-loop/pull/479#issuecomment-6842653820 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6843807863 · #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6846018945 · #485 https://github.com/GigleAI/cavil-loop/pull/485#issuecomment-6843134702 · #486 https://github.com/GigleAI/cavil-loop/pull/486#issuecomment-6843467399 · #497 https://github.com/GigleAI/cavil-loop/pull/497#issuecomment-6845807035 · #501 https://github.com/GigleAI/cavil-loop/pull/501#issuecomment-6845107043 · #517 https://github.com/GigleAI/cavil-loop/pull/517#issuecomment-6854146226 · #519 https://github.com/GigleAI/cavil-loop/pull/519#issuecomment-6865456066 · #521 https://github.com/GigleAI/cavil-loop/pull/521#issuecomment-6857297843 · #524 https://github.com/GigleAI/cavil-loop/pull/524#issuecomment-6866239059 · #528 https://github.com/GigleAI/cavil-loop/pull/528#issuecomment-6870485285 · #549 https://github.com/GigleAI/cavil-loop/pull/549#issuecomment-6894172709 · #557 https://github.com/GigleAI/cavil-loop/pull/557#issuecomment-6918702625 · #564 https://github.com/GigleAI/cavil-loop/pull/564#issuecomment-6917591514 · #565 https://github.com/GigleAI/cavil-loop/pull/565#issuecomment-6918584048 · #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6931841643 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6932837007 · #579 https://github.com/GigleAI/cavil-loop/pull/579#issuecomment-6952464290 · #580 https://github.com/GigleAI/cavil-loop/pull/580#issuecomment-6954033032 · #583 https://github.com/GigleAI/cavil-loop/pull/583 · #594 https://github.com/GigleAI/cavil-loop/pull/594#issuecomment-7036177272 · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7035421515 · #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7040399587 · #603 https://github.com/GigleAI/cavil-loop/pull/603#issuecomment-7040482314 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7041142809 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7044030374 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7056664929 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7055225774 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7057169864 · #627 https://github.com/GigleAI/cavil-loop/pull/627#issuecomment-7055773874 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056059394 · #635 https://github.com/GigleAI/cavil-loop/pull/635#issuecomment-7058193532 · #638 https://github.com/GigleAI/cavil-loop/pull/638#issuecomment-7058157024 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058994133 · #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058555129 · #641 https://github.com/GigleAI/cavil-loop/pull/641#issuecomment-7058552797 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059360223 · #657 https://github.com/GigleAI/cavil-loop/pull/657#issuecomment-7071301007 · #661 https://github.com/GigleAI/cavil-loop/pull/661#issuecomment-7071982467 · #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7074037981 · #672 https://github.com/GigleAI/cavil-loop/pull/672#issuecomment-7074894952 · #677 https://github.com/GigleAI/cavil-loop/pull/677#issuecomment-7086457287 · #697 https://github.com/GigleAI/cavil-loop/pull/697#issuecomment-7151350309 · #707 https://github.com/GigleAI/cavil-loop/issues/705#issuecomment-7162188566 · #709 https://github.com/GigleAI/cavil-loop/pull/709#issuecomment-7178276370 · #720 https://github.com/GigleAI/cavil-loop/issues/718#issuecomment-7179774643 · #737 https://github.com/GigleAI/cavil-loop/pull/737#issuecomment-7207352577 · #742 https://github.com/GigleAI/cavil-loop/pull/742#issuecomment-7216409827 · #743 https://github.com/GigleAI/cavil-loop/pull/743#issuecomment-7216543971 · #745 https://github.com/GigleAI/cavil-loop/issues/744#issuecomment-7228602633 · #751 https://github.com/GigleAI/cavil-loop/pull/751#issuecomment-7236388215 · #754 https://github.com/GigleAI/cavil-loop/pull/754#issuecomment-7236918438 · #756 https://github.com/GigleAI/cavil-loop/pull/756#issuecomment-7237307927 · #757 https://github.com/GigleAI/cavil-loop/pull/757#issuecomment-7237551257 · #772 https://github.com/GigleAI/cavil-loop/pull/772#issuecomment-7247814187 · #797 https://github.com/GigleAI/cavil-loop/pull/797#issuecomment-7297888985 · #805 https://github.com/GigleAI/cavil-loop/pull/805#issuecomment-7378024167 · #818 https://github.com/GigleAI/cavil-loop/issues/815#issuecomment-7392820483 · #843 https://github.com/GigleAI/cavil-loop/pull/843#issuecomment-7498841505 · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499464155 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500357272 · #853 https://github.com/GigleAI/cavil-loop/pull/853#issuecomment-7505077339 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391 · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543663598 · #867 https://github.com/GigleAI/cavil-loop/issues/864#issuecomment-7542147334 · #871 https://github.com/GigleAI/cavil-loop/pull/871#issuecomment-7666128236 · #876 https://github.com/GigleAI/cavil-loop/pull/876#issuecomment-7723742488 · #878 https://github.com/GigleAI/cavil-loop/pull/878#issuecomment-7726067236 · #888 https://github.com/GigleAI/cavil-loop/pull/888#issuecomment-7827885173 · #895 https://github.com/GigleAI/cavil-loop/issues/894#issuecomment-7877233151 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8293276562

### L41
- 规则：daemon 在判定与写 GitHub（评论、翻标签）之间必须重读目标，并把判定所依据的全部身份与状态（是否打开、是否已合并、目标分支、最新提交、来源属性、标签保护）逐项比对；任一项不符或缺字段，本轮不写、不记已处理。
- 适用：先判定、后对外写入，且两步之间有时间间隔的自动化。
- 为什么：PR #87、#132、#98、#695 都出过写前只核对部分状态：改投分支、已合并、已关闭或已有新 PR 时仍评论、翻标签、指派或记完成。
- 这样做是对的：PR #87 返工一次列全写前依赖字段，补跨快照测试和负对照；#132 交人待办动手前现读重判；#98 每次发送前现读完整资格并过账号名单；#394 先取基准再判定并确认，逐次写前比对，跨轮待办带原基准；#203 添加与收回标签共用一张身份字段表，两条路径各注入跨快照变化，单次判定内证据不一致也不写；#246 返工后每圈只写一个标签、写前现读判定两次、写完重判，在两个真实写请求之间改状态的用例套旧提交变红（自报）；#290 返工后评论与关闭共用一个重读判定，要求保护标签在且无别的流程标签，读不到按未知，并用只多普通标签照常关闭作对照；#392 返工后本机身份加入窗格进程号、启动时刻与登记会话编号，原窗格换程序或换会话即停手，启动时刻读不出则不写；#441 返工后比对依据含每条登记评论的前置与恢复标签而不只是评论编号，真实窗口里两次写入之间原地改评论，停在下一次写入前；#626 返工后比对依据改记判定实际读到的输入（含正文指纹与父级地址）而不是派生结论，首次判定与两次写前读取共用取字段函数，改绑、解除父子关系经真实轮询注入后本轮零写、下一轮补打。
- Seen 35×: #87 https://github.com/GigleAI/cavil-loop/pull/87#issuecomment-6392752532 · #132 https://github.com/GigleAI/cavil-loop/pull/132#issuecomment-6621606711 · #98 https://github.com/GigleAI/cavil-loop/pull/98#issuecomment-6540708334 · #695 https://github.com/GigleAI/cavil-loop/pull/695#issuecomment-7151168169 · #902 https://github.com/GigleAI/cavil-loop/pull/902#issuecomment-7937875317 · #394 https://github.com/GigleAI/cavil-loop/pull/394#issuecomment-6812307865 · #203 https://github.com/GigleAI/cavil-loop/pull/203#issuecomment-6687083349 · #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6705812747 · #290 https://github.com/GigleAI/cavil-loop/pull/290#issuecomment-6734065112 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6767257238 · #383 https://github.com/GigleAI/cavil-loop/issues/337#issuecomment-6782853730 · #392 https://github.com/GigleAI/cavil-loop/pull/392#issuecomment-6811981815 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6812119199 · #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6814477833 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6818408916 · #441 https://github.com/GigleAI/cavil-loop/pull/441#issuecomment-6821563050 · #456 https://github.com/GigleAI/cavil-loop/pull/456#issuecomment-6838408708 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6843103114 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6911640135 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6939964245 · #580 https://github.com/GigleAI/cavil-loop/pull/580#issuecomment-6953868683 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7057229196 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056185784 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058994133 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076525787 · #710 https://github.com/GigleAI/cavil-loop/pull/710#issuecomment-7178125529 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147 · #827 https://github.com/GigleAI/cavil-loop/pull/827#issuecomment-7412761335 · #842 https://github.com/GigleAI/cavil-loop/pull/842#issuecomment-7498723257 · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499825843 · #848 https://github.com/GigleAI/cavil-loop/pull/848#issuecomment-7504438890 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7513596042 · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543663598 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8289136478 · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8308726840

### L36
- 规则：读取外部服务状态或本机记录时区分「明确的否」与「查不到」：只认已知状态词，空输出、连接失败、缺行或缺字段一律算未知，不当空值；未知时不记录原状、不确认停止、不收尾，保留旧状态留待下一轮。
- 适用：脚本依赖 systemctl 等状态查询、或凭本机记录来决定放行、迁移、停止或删除时。
- 为什么：把「查不到」当「否」曾导致收走旧登记、误发关闭通知、永久跳过任务、撤掉已有署名。
- 这样做是对的：#79 全部读状态点各做反例；#98 列表读失败留队；#170 先确认分支可解析再读树；#695 缺字段与未知值留未决；#701 按判不了 / 不合格 / 合格列条件并跨轮对照；#933 查不清仍算占用；#394 返工后在公共读取入口校验字段与状态词，同一组坏响应过三条流程；#183 读不出改动或找不到点名测试时非零退出，与「没有相关项」分开；#316 返工后远端标签列表读失败即退出且不输出决策，只让这一步查询失败做回归并配正常补页对照；#317 调度器状态只认已知状态词，读失败、空输出、不认识的词都算读不到，断开与换新不动文件，用例核对文件和调度器调用（假调度器验证，真实 macOS 未验）；#318 返工后逐个核对换新脚本报「已恢复」的出口，读回原文件与原任务状态才报，确认不了报需要人处理、缺最终结果报未确认，并配读回成功的对照（假调度器验证，真实 macOS 未验）；#533 返工后对端应答只认两种完整形状（旧版与新版各自的固定字段集合），缺版本、版本不支持、多字段或字段畸形一律未知、不重启不记次数，并保留旧版应答照常重启的对照；#770 方案打回后把设置关闭、登录方式不支持、从未读成功与读成功后又失败分开，后者保留上次结果、被拒时写明，真实客户端接假 GitHub 走「成功、403 或 500、恢复」并断言失败应答确实发生；#828 返工后把锁主人分成确定占着、确定残留、确认不了三种，只有确定残留才回收，确认不了时锁与构建目录原样保留，用替身让进程查询失败或输出为空并走真实启动入口断言，下一轮复审通过。
- Seen 84×: #79 https://github.com/GigleAI/cavil-loop/pull/79#issuecomment-6355975783 · #98 https://github.com/GigleAI/cavil-loop/pull/98#issuecomment-6540708334 · #170 https://github.com/GigleAI/cavil-loop/pull/170#issuecomment-6676039125 · #623 https://github.com/GigleAI/cavil-loop/pull/623#issuecomment-7056244723 · #624 https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7056160102 · #695 https://github.com/GigleAI/cavil-loop/pull/695#issuecomment-7151168169 · #701 https://github.com/GigleAI/cavil-loop/pull/701#issuecomment-7152653352 · #930 https://github.com/GigleAI/cavil-loop/pull/930#issuecomment-8056948616 · #394 https://github.com/GigleAI/cavil-loop/pull/394#issuecomment-6812307865 · #740 https://github.com/GigleAI/cavil-loop/issues/738#issuecomment-7214366992 · #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6684503727 · #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6699917891 · #235 https://github.com/GigleAI/cavil-loop/issues/232#issuecomment-6703796020 · #240 https://github.com/GigleAI/cavil-loop/issues/229#issuecomment-6703815113 · #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704532090 · #247 https://github.com/GigleAI/cavil-loop/pull/247#issuecomment-6705854873 · #249 https://github.com/GigleAI/cavil-loop/issues/245#issuecomment-6707984579 · #255 https://github.com/GigleAI/cavil-loop/issues/250#issuecomment-6708496768 · #263 https://github.com/GigleAI/cavil-loop/pull/263#issuecomment-6714861732 · #272 https://github.com/GigleAI/cavil-loop/pull/272#issuecomment-6717550942 · #316 https://github.com/GigleAI/cavil-loop/pull/316#issuecomment-6739657485 · #318 https://github.com/GigleAI/cavil-loop/pull/318#issuecomment-6741690047 · #321 https://github.com/GigleAI/cavil-loop/issues/320#issuecomment-6754036758 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6811475951 · #384 https://github.com/GigleAI/cavil-loop/pull/384#issuecomment-6811013451 · #389 https://github.com/GigleAI/cavil-loop/issues/342#issuecomment-6783182196 · #390 https://github.com/GigleAI/cavil-loop/pull/390#issuecomment-6811967481 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6782857324 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6812119199 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6813119313 · #948 https://github.com/GigleAI/cavil-loop/pull/948#issuecomment-8114973264 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8208588111 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6818293662 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6843103114 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6848977736 · #532 https://github.com/GigleAI/cavil-loop/pull/532#issuecomment-6871489583 · #535 https://github.com/GigleAI/cavil-loop/pull/535#issuecomment-6876049517 · #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888240818 · #549 https://github.com/GigleAI/cavil-loop/pull/549#issuecomment-6893940967 · #561 https://github.com/GigleAI/cavil-loop/pull/561#issuecomment-6916852817 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902732007 · #564 https://github.com/GigleAI/cavil-loop/pull/564#issuecomment-6917102041 · #565 https://github.com/GigleAI/cavil-loop/issues/560#issuecomment-6916419591 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6933131445 · #581 https://github.com/GigleAI/cavil-loop/pull/581 · #594 https://github.com/GigleAI/cavil-loop/pull/594#issuecomment-7035052196 · #597 https://github.com/GigleAI/cavil-loop/pull/597#issuecomment-7038284637 · #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7038984921 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7056798969 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7057425426 · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7058533529 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058294085 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069257028 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7070955018 · #657 https://github.com/GigleAI/cavil-loop/pull/657#issuecomment-7071301007 · #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7070007665 · #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7073605870 · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7072982275 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076964500 · #696 https://github.com/GigleAI/cavil-loop/pull/696#issuecomment-7151187946 · #710 https://github.com/GigleAI/cavil-loop/pull/710#issuecomment-7178125529 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7196138337 · #745 https://github.com/GigleAI/cavil-loop/pull/745#issuecomment-7229703453 · #756 https://github.com/GigleAI/cavil-loop/issues/752#issuecomment-7236605607 · #770 https://github.com/GigleAI/cavil-loop/issues/768#issuecomment-7247392309 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147 · #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7294481509 · #799 https://github.com/GigleAI/cavil-loop/issues/798#issuecomment-7331734375 · #825 https://github.com/GigleAI/cavil-loop/pull/825#issuecomment-7410712463 · #827 https://github.com/GigleAI/cavil-loop/pull/827#issuecomment-7412920245 · #828 https://github.com/GigleAI/cavil-loop/pull/828#issuecomment-7426720633 · #829 https://github.com/GigleAI/cavil-loop/pull/829#issuecomment-7433898755 · #833 https://github.com/GigleAI/cavil-loop/issues/832#issuecomment-7466586670 · #842 https://github.com/GigleAI/cavil-loop/pull/842#issuecomment-7498723257 · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499825843 · #848 https://github.com/GigleAI/cavil-loop/pull/848#issuecomment-7504759520 · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7505429446 · #858 https://github.com/GigleAI/cavil-loop/issues/857#issuecomment-7512424325 · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543164535 · #869 https://github.com/GigleAI/cavil-loop/issues/868#issuecomment-7664263996 · #871 https://github.com/GigleAI/cavil-loop/pull/871#issuecomment-7665930981 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8276649626 · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8309227200

### L38
- 规则：写给人照做的恢复或运维步骤，要在干净环境按文档字面逐条执行验证，覆盖进入、操作、退出、检查到回退的完整生命周期，且不由夹具额外导出变量；文档承诺的回退条件必须在回退时点仍成立。
- 适用：文档里新增人工处理步骤或恢复命令时。
- 为什么：文档步骤按字面执行时，出过变量传不进、重复派发、备份失败仍继续、命令报错。
- 这样做是对的：#170 返工后每步失败门控，逐字执行并逐步注入失败；#620 在只有 HOME/PATH 的环境跑真实刷新脚本核对产物；#925、#933 文档命令由测试照字面执行；#189 返工后测试原样取 README 命令，从仓库根起步在伪终端走完正常、输错密码重跑、换钥匙三条路径；#290 返工后查看命令只需填实例名，测试原样抽出中英文两份，在 `env -i` 下按首次、有缺项、补齐后三个时刻执行；#321 复审指出走不通的操作建议后直接删掉、只陈述查到的事实，代码侧补「已在主干且远端仍旧」的真实窗口回归；#347 目标平台拿不到时照实标未做到，把实机补走、加未验证声明、撤掉步骤列成勾选题交人（合并时未见书面选择，步骤仍未实走）；#354 本机解卡命令由测试取运维文档命令段原样在只有 HOME 和 PATH 的环境执行，覆盖正常解除和多条失败退出后记录原样，并比对中英文两份命令段；#383 返工后在同一份配置、状态和假 GitHub 上连着跑开启、生效、删配置行、恢复，并断言已交人的条目不动；#422 返工后从中英文档抽出停用、核对、恢复命令，用记着变量状态的假 `gh` 逐步执行并断言每个时点、另一个开关不受影响（真实仓库变量未改）；#581 CI 弹不出系统拦截提示，返工时把取包、核对网络来源标记、逐步操作、成功判据与卸载回退写全交维护者真机实走，回复一致后再交复审；#642 挂点示例在外置安装下找不到脚本被打回后，改为按安装路径调用的中英同文命令块，测试在独立宿主项目里走真实清理入口，覆盖正确、空与他人工作树；#869 交人评论的恢复步骤写死默认恢复标签被打回后，改用本次判定的标签，测试换非默认标签、从实际评论里取登记行逐步照做，断言回到原定队列。
- Seen 50×: #79 https://github.com/GigleAI/cavil-loop/pull/79#issuecomment-6356118759 · #105 https://github.com/GigleAI/cavil-loop/pull/105#issuecomment-6551408884 · #170 https://github.com/GigleAI/cavil-loop/pull/170#issuecomment-6676403154 · #620 https://github.com/GigleAI/cavil-loop/pull/620#issuecomment-7053672694 · #623 https://github.com/GigleAI/cavil-loop/pull/623#issuecomment-7055027968 · #930 https://github.com/GigleAI/cavil-loop/issues/929#issuecomment-8055496397 · #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6685356503 · #240 https://github.com/GigleAI/cavil-loop/issues/229#issuecomment-6704014001 · #282 https://github.com/GigleAI/cavil-loop/issues/279#issuecomment-6731660870 · #290 https://github.com/GigleAI/cavil-loop/pull/290#issuecomment-6734065112 · #312 https://github.com/GigleAI/cavil-loop/pull/312#issuecomment-6739299995 · #321 https://github.com/GigleAI/cavil-loop/issues/320#issuecomment-6754036758 · #347 https://github.com/GigleAI/cavil-loop/pull/347#issuecomment-6763475835 · #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6782989513 · #383 https://github.com/GigleAI/cavil-loop/pull/383#issuecomment-6810533715 · #384 https://github.com/GigleAI/cavil-loop/pull/384#issuecomment-6811013451 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6813119313 · #407 https://github.com/GigleAI/cavil-loop/issues/403#issuecomment-6814671221 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 · #417 https://github.com/GigleAI/cavil-loop/issues/411#issuecomment-6814928497 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225016651 · #679 https://github.com/GigleAI/cavil-loop/pull/679#issuecomment-7086773580 · #420 https://github.com/GigleAI/cavil-loop/pull/420#issuecomment-6816225341 · #422 https://github.com/GigleAI/cavil-loop/pull/422#issuecomment-6816755853 · #441 https://github.com/GigleAI/cavil-loop/pull/441#issuecomment-6821563050 · #470 https://github.com/GigleAI/cavil-loop/pull/470#issuecomment-6841559140 · #535 https://github.com/GigleAI/cavil-loop/issues/533#issuecomment-6875375104 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902637410 · #581 https://github.com/GigleAI/cavil-loop/pull/581#issuecomment-6960955519 · #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7039745753 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7040824481 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7055364265 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056185784 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056059394 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059919532 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069712362 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7071251608 · #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7074037981 · #732 https://github.com/GigleAI/cavil-loop/pull/732#issuecomment-7190898546 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7195607263 · #735 https://github.com/GigleAI/cavil-loop/pull/735#issuecomment-7196070083 · #737 https://github.com/GigleAI/cavil-loop/issues/736#issuecomment-7206173629 · #791 https://github.com/GigleAI/cavil-loop/issues/780#issuecomment-7293603538 · #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7293692214 · #799 https://github.com/GigleAI/cavil-loop/issues/798#issuecomment-7331734375 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7496576457 · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7505429446 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391 · #869 https://github.com/GigleAI/cavil-loop/pull/869#issuecomment-7664846498 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8276649626

### L95
- 规则：验收标准里有合并后才能确认的项时，PR 正文的合并后待办要登记谁做、核对什么、怎么触发；失败时会自动开单不能代替登记。
- 适用：写或改 PR 正文，而验收依赖部署、定时运行或人工验收时。
- 为什么：漏登记则上线后的验收没人跟进。
- 这样做是对的：返工后写全三项；取消、跳过、未运行不算通过。#914、#916、#923、#925、#928、#930、#933、#937 首版即登记待办。
- 停用：工具自带的 worker 说明要求登记合并后待办，复审缺了就打回。
- Seen 130×: #909 https://github.com/GigleAI/cavil-loop/pull/909#issuecomment-7976281239 · #912 https://github.com/GigleAI/cavil-loop/pull/912#issuecomment-7986888899 · #918 https://github.com/GigleAI/cavil-loop/pull/918 · #179 https://github.com/GigleAI/cavil-loop/pull/179 · #200 https://github.com/GigleAI/cavil-loop/pull/200 · #201 https://github.com/GigleAI/cavil-loop/pull/201 · #203 https://github.com/GigleAI/cavil-loop/pull/203 · #210 https://github.com/GigleAI/cavil-loop/pull/210 · #219 https://github.com/GigleAI/cavil-loop/pull/219 · #220 https://github.com/GigleAI/cavil-loop/pull/220 · #221 https://github.com/GigleAI/cavil-loop/pull/221 · #224 https://github.com/GigleAI/cavil-loop/pull/224 · #225 https://github.com/GigleAI/cavil-loop/pull/225 · #227 https://github.com/GigleAI/cavil-loop/pull/227 · #230 https://github.com/GigleAI/cavil-loop/pull/230 · #239 https://github.com/GigleAI/cavil-loop/pull/239 · #240 https://github.com/GigleAI/cavil-loop/pull/240 · #247 https://github.com/GigleAI/cavil-loop/pull/247 · #255 https://github.com/GigleAI/cavil-loop/pull/255 · #259 https://github.com/GigleAI/cavil-loop/pull/259 · #263 https://github.com/GigleAI/cavil-loop/pull/263 · #265 https://github.com/GigleAI/cavil-loop/pull/265 · #269 https://github.com/GigleAI/cavil-loop/pull/269 · #271 https://github.com/GigleAI/cavil-loop/pull/271 · #272 https://github.com/GigleAI/cavil-loop/pull/272 · #274 https://github.com/GigleAI/cavil-loop/pull/274 · #292 https://github.com/GigleAI/cavil-loop/pull/292 · #302 https://github.com/GigleAI/cavil-loop/pull/302 · #303 https://github.com/GigleAI/cavil-loop/pull/303 · #306 https://github.com/GigleAI/cavil-loop/pull/306 · #307 https://github.com/GigleAI/cavil-loop/pull/307 · #308 https://github.com/GigleAI/cavil-loop/pull/308 · #316 https://github.com/GigleAI/cavil-loop/pull/316 · #318 https://github.com/GigleAI/cavil-loop/pull/318 · #321 https://github.com/GigleAI/cavil-loop/pull/321 · #325 https://github.com/GigleAI/cavil-loop/pull/325 · #326 https://github.com/GigleAI/cavil-loop/pull/326 · #334 https://github.com/GigleAI/cavil-loop/pull/334 · #351 https://github.com/GigleAI/cavil-loop/pull/351 · #354 https://github.com/GigleAI/cavil-loop/pull/354 · #361 https://github.com/GigleAI/cavil-loop/pull/361 · #365 https://github.com/GigleAI/cavil-loop/pull/365 · #366 https://github.com/GigleAI/cavil-loop/pull/366 · #370 https://github.com/GigleAI/cavil-loop/pull/370 · #375 https://github.com/GigleAI/cavil-loop/pull/375 · #380 https://github.com/GigleAI/cavil-loop/pull/380 · #384 https://github.com/GigleAI/cavil-loop/pull/384 · #385 https://github.com/GigleAI/cavil-loop/pull/385 · #389 https://github.com/GigleAI/cavil-loop/pull/389 · #393 https://github.com/GigleAI/cavil-loop/pull/393 · #400 https://github.com/GigleAI/cavil-loop/pull/400 · #402 https://github.com/GigleAI/cavil-loop/pull/402 · #406 https://github.com/GigleAI/cavil-loop/pull/406 · #407 https://github.com/GigleAI/cavil-loop/pull/407 · #408 https://github.com/GigleAI/cavil-loop/pull/408 · #409 https://github.com/GigleAI/cavil-loop/pull/409 · #410 https://github.com/GigleAI/cavil-loop/pull/410 · #412 https://github.com/GigleAI/cavil-loop/pull/412 · #414 https://github.com/GigleAI/cavil-loop/pull/414 · #415 https://github.com/GigleAI/cavil-loop/pull/415 · #417 https://github.com/GigleAI/cavil-loop/pull/417 · #419 https://github.com/GigleAI/cavil-loop/pull/419 · #679 https://github.com/GigleAI/cavil-loop/pull/679#issuecomment-7086741590 · #422 https://github.com/GigleAI/cavil-loop/pull/422 · #424 https://github.com/GigleAI/cavil-loop/pull/424 · #432 https://github.com/GigleAI/cavil-loop/pull/432 · #436 https://github.com/GigleAI/cavil-loop/pull/436 · #438 https://github.com/GigleAI/cavil-loop/pull/438 · #445 https://github.com/GigleAI/cavil-loop/pull/445 · #452 https://github.com/GigleAI/cavil-loop/pull/452 · #456 https://github.com/GigleAI/cavil-loop/pull/456 · #458 https://github.com/GigleAI/cavil-loop/pull/458 · #470 https://github.com/GigleAI/cavil-loop/pull/470 · #479 https://github.com/GigleAI/cavil-loop/pull/479 · #484 https://github.com/GigleAI/cavil-loop/pull/484 · #498 https://github.com/GigleAI/cavil-loop/pull/498 · #501 https://github.com/GigleAI/cavil-loop/pull/501 · #504 https://github.com/GigleAI/cavil-loop/pull/504 · #506 https://github.com/GigleAI/cavil-loop/pull/506 · #508 https://github.com/GigleAI/cavil-loop/pull/508 · #524 https://github.com/GigleAI/cavil-loop/pull/524 · #528 https://github.com/GigleAI/cavil-loop/pull/528 · #531 https://github.com/GigleAI/cavil-loop/pull/531 · #532 https://github.com/GigleAI/cavil-loop/pull/532 · #535 https://github.com/GigleAI/cavil-loop/pull/535 · #540 https://github.com/GigleAI/cavil-loop/pull/540 · #544 https://github.com/GigleAI/cavil-loop/pull/544 · #547 https://github.com/GigleAI/cavil-loop/pull/547 · #553 https://github.com/GigleAI/cavil-loop/pull/553 · #561 https://github.com/GigleAI/cavil-loop/pull/561 · #573 https://github.com/GigleAI/cavil-loop/pull/573 · #583 https://github.com/GigleAI/cavil-loop/pull/583 · #585 https://github.com/GigleAI/cavil-loop/pull/585 · #592 https://github.com/GigleAI/cavil-loop/pull/592 · #594 https://github.com/GigleAI/cavil-loop/pull/594 · #604 https://github.com/GigleAI/cavil-loop/pull/604 · #605 https://github.com/GigleAI/cavil-loop/pull/605 · #625 https://github.com/GigleAI/cavil-loop/pull/625 · #630 https://github.com/GigleAI/cavil-loop/pull/630 · #635 https://github.com/GigleAI/cavil-loop/pull/635 · #659 https://github.com/GigleAI/cavil-loop/pull/659 · #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7073605870 · #673 https://github.com/GigleAI/cavil-loop/pull/673 · #674 https://github.com/GigleAI/cavil-loop/pull/674 · #681 https://github.com/GigleAI/cavil-loop/pull/681 · #716 https://github.com/GigleAI/cavil-loop/pull/716 · #720 https://github.com/GigleAI/cavil-loop/pull/720 · #727 https://github.com/GigleAI/cavil-loop/pull/727 · #737 https://github.com/GigleAI/cavil-loop/pull/737 · #745 https://github.com/GigleAI/cavil-loop/pull/745 · #754 https://github.com/GigleAI/cavil-loop/pull/754 · #757 https://github.com/GigleAI/cavil-loop/pull/757 · #759 https://github.com/GigleAI/cavil-loop/pull/759#issuecomment-7239635302 · #761 https://github.com/GigleAI/cavil-loop/pull/761 · #766 https://github.com/GigleAI/cavil-loop/pull/766 · #771 https://github.com/GigleAI/cavil-loop/pull/771 · #788 https://github.com/GigleAI/cavil-loop/pull/788 · #805 https://github.com/GigleAI/cavil-loop/pull/805 · #814 https://github.com/GigleAI/cavil-loop/pull/814 · #823 https://github.com/GigleAI/cavil-loop/pull/823 · #825 https://github.com/GigleAI/cavil-loop/pull/825 · #842 https://github.com/GigleAI/cavil-loop/pull/842 · #852 https://github.com/GigleAI/cavil-loop/pull/852 · #863 https://github.com/GigleAI/cavil-loop/pull/863#issuecomment-7537871974 · #867 https://github.com/GigleAI/cavil-loop/pull/867 · #874 https://github.com/GigleAI/cavil-loop/pull/874 · #876 https://github.com/GigleAI/cavil-loop/pull/876 · #878 https://github.com/GigleAI/cavil-loop/pull/878 · #886 https://github.com/GigleAI/cavil-loop/pull/886 · #895 https://github.com/GigleAI/cavil-loop/pull/895#issuecomment-7878136962

### L2
- 规则：根因排查、方案设计和复核复审意见时，先实测「看似显然」的前提，再据此定方案或下结论。
- 适用：方案、根因分析、运维文档承诺，以及回应复审指出的问题。
- 为什么：未实测就当成立的前提，会让方案或结论与实际行为不符而返工。
- 这样做是对的：#37 实测推翻 issue 对 stderr 去向的判断；#38 重读代码查出漏盘两处写入；#905 实测通用图也返回 200，加载失败兜底不会触发（https://github.com/GigleAI/cavil-loop/issues/903#issuecomment-7941194479）；#918 先复现并补测交互界面；#924 实测对齐做法后才定；#925 实测后台进程能活过主进程；#928 方案先拿下游排名脚本对拍移出前后的结果；#930、#933 方案先核对现场或跑原型；#937 返工后拿多种换行的文件实测按行拆拼与 git 提交，再定按字节读写；#292 方案打回后沿字段修改的真实路径实跑改坏版，确认注入的失败可能落在更早的读取上，再定修法；#326 先用门禁自己的基线入口在旧提交上复现失败并对上 CI 名单，再定副本布局（自报）；#375 返工时把新测试套到旧提交，发现换账号用例本就通过，查清该竞态走不到并如实说明，复审随之收窄结论（旧提交结果为自报）；#955 根因只有读源码和上游报告时，先推只含测试的提交，在模拟器上红在预期的崩溃报错后再推修复，并写明真机是否同因仍未证实；#459 两处超时先实测再定处理：量出首次轮询到达耗时后把固定 30 毫秒等待改为等请求到达，另用系统调用追踪查到打包反复列临时目录，交由单独条目处理（自报）。
- Seen 115×: #26 https://github.com/GigleAI/cavil-loop/pull/26#issuecomment-5726029814 · #39 https://github.com/GigleAI/cavil-loop/pull/39#issuecomment-5776234982 · #937 https://github.com/GigleAI/cavil-loop/issues/936#issuecomment-8068901001 · #173 https://github.com/GigleAI/cavil-loop/issues/169#issuecomment-6675747844 · #183 https://github.com/GigleAI/cavil-loop/issues/178#issuecomment-6678191760 · #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6684503727 · #196 https://github.com/GigleAI/cavil-loop/pull/196 · #200 https://github.com/GigleAI/cavil-loop/issues/192#issuecomment-6685196786 · #201 https://github.com/GigleAI/cavil-loop/issues/195#issuecomment-6685175644 · #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6699378605 · #224 https://github.com/GigleAI/cavil-loop/issues/217#issuecomment-6700759450 · #235 https://github.com/GigleAI/cavil-loop/issues/232#issuecomment-6703796020 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6707461593 · #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704471968 · #259 https://github.com/GigleAI/cavil-loop/issues/256#issuecomment-6714284709 · #262 https://github.com/GigleAI/cavil-loop/pull/262 · #263 https://github.com/GigleAI/cavil-loop/issues/258#issuecomment-6714407334 · #272 https://github.com/GigleAI/cavil-loop/pull/272 · #292 https://github.com/GigleAI/cavil-loop/issues/291#issuecomment-6734571740 · #300 https://github.com/GigleAI/cavil-loop/pull/300#issuecomment-6737545508 · #302 https://github.com/GigleAI/cavil-loop/issues/293#issuecomment-6737047940 · #303 https://github.com/GigleAI/cavil-loop/issues/295#issuecomment-6737172479 · #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737344052 · #307 https://github.com/GigleAI/cavil-loop/issues/299#issuecomment-6737321628 · #316 https://github.com/GigleAI/cavil-loop/issues/309#issuecomment-6739079028 · #321 https://github.com/GigleAI/cavil-loop/pull/321#issuecomment-6754745266 · #330 https://github.com/GigleAI/cavil-loop/issues/324#issuecomment-6755157955 · #351 https://github.com/GigleAI/cavil-loop/issues/348#issuecomment-6765125947 · #352 https://github.com/GigleAI/cavil-loop/issues/340#issuecomment-6765039419 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6768070305 · #365 https://github.com/GigleAI/cavil-loop/issues/359#issuecomment-6767998169 · #366 https://github.com/GigleAI/cavil-loop/pull/366#issuecomment-6770259303 · #383 https://github.com/GigleAI/cavil-loop/issues/337#issuecomment-6783323308 · #384 https://github.com/GigleAI/cavil-loop/issues/343#issuecomment-6783036091 · #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6791773195 · #390 https://github.com/GigleAI/cavil-loop/issues/344#issuecomment-6782835654 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6810952335 · #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6810934168 · #402 https://github.com/GigleAI/cavil-loop/pull/402#issuecomment-6813272612 · #406 https://github.com/GigleAI/cavil-loop/issues/395#issuecomment-6812635575 · #409 https://github.com/GigleAI/cavil-loop/issues/391#issuecomment-6812121968 · #410 https://github.com/GigleAI/cavil-loop/issues/405#issuecomment-6813772781 · #948 https://github.com/GigleAI/cavil-loop/issues/947#issuecomment-8113046425 · #958 https://github.com/GigleAI/cavil-loop/issues/956#issuecomment-8205344103 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8210061381 · #961 https://github.com/GigleAI/cavil-loop/issues/959#issuecomment-8206695109 · #422 https://github.com/GigleAI/cavil-loop/issues/416#issuecomment-6816116872 · #432 https://github.com/GigleAI/cavil-loop/pull/432#issuecomment-6818669525 · #436 https://github.com/GigleAI/cavil-loop/issues/433#issuecomment-6818809289 · #454 https://github.com/GigleAI/cavil-loop/issues/447#issuecomment-6836890740 · #476 https://github.com/GigleAI/cavil-loop/issues/468#issuecomment-6841217227 · #479 https://github.com/GigleAI/cavil-loop/issues/477#issuecomment-6842146374 · #485 https://github.com/GigleAI/cavil-loop/pull/485#issuecomment-6842998391 · #500 https://github.com/GigleAI/cavil-loop/issues/464#issuecomment-6841203605 · #519 https://github.com/GigleAI/cavil-loop/issues/514#issuecomment-6853889920 · #535 https://github.com/GigleAI/cavil-loop/issues/533#issuecomment-6875288267 · #540 https://github.com/GigleAI/cavil-loop/issues/539#issuecomment-6884535858 · #542 https://github.com/GigleAI/cavil-loop/pull/542#issuecomment-6887374672 · #544 https://github.com/GigleAI/cavil-loop/issues/543#issuecomment-6887115201 · #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888240818 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902637410 · #565 https://github.com/GigleAI/cavil-loop/issues/560#issuecomment-6916492339 · #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6933073686 · #573 https://github.com/GigleAI/cavil-loop/pull/573 · #585 https://github.com/GigleAI/cavil-loop/issues/584#issuecomment-6968909534 · #592 https://github.com/GigleAI/cavil-loop/issues/586#issuecomment-6998929811 · #594 https://github.com/GigleAI/cavil-loop/issues/587#issuecomment-7034330638 · #597 https://github.com/GigleAI/cavil-loop/issues/593#issuecomment-7034473926 · #603 https://github.com/GigleAI/cavil-loop/pull/603#issuecomment-7040192555 · #604 https://github.com/GigleAI/cavil-loop/issues/598#issuecomment-7038865592 · #605 https://github.com/GigleAI/cavil-loop/issues/602#issuecomment-7039989828 · #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7040083591 · #618 https://github.com/GigleAI/cavil-loop/issues/609#issuecomment-7051707408 · #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7051938977 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7054268584 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054799840 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056197593 · #630 https://github.com/GigleAI/cavil-loop/issues/628#issuecomment-7055936232 · #635 https://github.com/GigleAI/cavil-loop/issues/631#issuecomment-7056692233 · #638 https://github.com/GigleAI/cavil-loop/issues/633#issuecomment-7057686301 · #639 https://github.com/GigleAI/cavil-loop/issues/614#issuecomment-7056117760 · #641 https://github.com/GigleAI/cavil-loop/issues/636#issuecomment-7058013319 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059360223 · #645 https://github.com/GigleAI/cavil-loop/issues/643#issuecomment-7068956226 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7073139188 · #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7070116123 · #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7071050098 · #664 https://github.com/GigleAI/cavil-loop/issues/662#issuecomment-7072056030 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7071129018 · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7071210679 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075181469 · #697 https://github.com/GigleAI/cavil-loop/issues/691#issuecomment-7150285997 · #707 https://github.com/GigleAI/cavil-loop/issues/705#issuecomment-7162188566 · #709 https://github.com/GigleAI/cavil-loop/issues/708#issuecomment-7176912896 · #732 https://github.com/GigleAI/cavil-loop/issues/730#issuecomment-7190342736 · #734 https://github.com/GigleAI/cavil-loop/issues/731#issuecomment-7191838329 · #737 https://github.com/GigleAI/cavil-loop/issues/736#issuecomment-7206173629 · #756 https://github.com/GigleAI/cavil-loop/issues/752#issuecomment-7236605607 · #797 https://github.com/GigleAI/cavil-loop/pull/797 · #799 https://github.com/GigleAI/cavil-loop/issues/798#issuecomment-7331734375 · #805 https://github.com/GigleAI/cavil-loop/issues/804#issuecomment-7354822381 · #816 https://github.com/GigleAI/cavil-loop/issues/812#issuecomment-7391966449 · #817 https://github.com/GigleAI/cavil-loop/pull/817#issuecomment-7393472042 · #818 https://github.com/GigleAI/cavil-loop/issues/815#issuecomment-7392820483 · #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7427906312 · #825 https://github.com/GigleAI/cavil-loop/issues/824#issuecomment-7408970498 · #833 https://github.com/GigleAI/cavil-loop/pull/833#issuecomment-7467277863 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7503146827 · #852 https://github.com/GigleAI/cavil-loop/issues/850#issuecomment-7504457873 · #867 https://github.com/GigleAI/cavil-loop/issues/864#issuecomment-7542147334 · #871 https://github.com/GigleAI/cavil-loop/issues/870#issuecomment-7664936805 · #878 https://github.com/GigleAI/cavil-loop/issues/877#issuecomment-7725109177 · #879 https://github.com/GigleAI/cavil-loop/issues/873#issuecomment-7690533981 · #888 https://github.com/GigleAI/cavil-loop/issues/887#issuecomment-7826592459 · #895 https://github.com/GigleAI/cavil-loop/pull/895#issuecomment-7878239237

### L74
- 规则：worker 返工回复里「怎么改的、为什么换实现、第几个变体」这类过程叙述放进折叠块，折叠区外只留复测结论和读者需要知道的限制。
- 适用：worker 在 PR 上回复复审、交人的评论。
- 为什么：PR #620、#624 的返工回复把修订过程摊在折叠区外。
- 这样做是对的：#259 返工后把冲突处理与改了哪些说明收进折叠块，折叠区外只留当前状态和未验证范围，下一轮复审通过。#415 复审点名后把交付评论的合并概述移进自身折叠块才通过；只改被点名的那条后新评论又犯，每条新评论发出前都要按同一条自查。
- 停用：工具自带的 worker 说明和复审清单都写了过程叙述要折叠。
- Seen 126×: #620 https://github.com/GigleAI/cavil-loop/pull/620#issuecomment-7054096910 · #624 https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7055510153 · #394 https://github.com/GigleAI/cavil-loop/issues/382#issuecomment-6810871692 · #173 https://github.com/GigleAI/cavil-loop/pull/173#issuecomment-6678863085 · #183 https://github.com/GigleAI/cavil-loop/pull/183#issuecomment-6679646337 · #189 https://github.com/GigleAI/cavil-loop/issues/184#issuecomment-6679728850 · #196 https://github.com/GigleAI/cavil-loop/issues/186#issuecomment-6683943817 · #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6686862723 · #200 https://github.com/GigleAI/cavil-loop/pull/200#issuecomment-6686521184 · #201 https://github.com/GigleAI/cavil-loop/pull/201#issuecomment-6686843904 · #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6700707075 · #220 https://github.com/GigleAI/cavil-loop/pull/220#issuecomment-6699698447 · #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6700060560 · #224 https://github.com/GigleAI/cavil-loop/pull/224#issuecomment-6701324227 · #225 https://github.com/GigleAI/cavil-loop/pull/225#issuecomment-6701300584 · #227 https://github.com/GigleAI/cavil-loop/pull/227#issuecomment-6701698576 · #235 https://github.com/GigleAI/cavil-loop/issues/232#issuecomment-6703837830 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6705451150 · #242 https://github.com/GigleAI/cavil-loop/pull/242#issuecomment-6705341744 · #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6706605581 · #247 https://github.com/GigleAI/cavil-loop/pull/247#issuecomment-6706169258 · #254 https://github.com/GigleAI/cavil-loop/pull/254#issuecomment-6709672797 · #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710029850 · #259 https://github.com/GigleAI/cavil-loop/pull/259#issuecomment-6714946283 · #263 https://github.com/GigleAI/cavil-loop/pull/263#issuecomment-6714943678 · #264 https://github.com/GigleAI/cavil-loop/pull/264#issuecomment-6715018103 · #269 https://github.com/GigleAI/cavil-loop/pull/269#issuecomment-6716188228 · #272 https://github.com/GigleAI/cavil-loop/pull/272#issuecomment-6717755925 · #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6732390794 · #280 https://github.com/GigleAI/cavil-loop/pull/280#issuecomment-6731814721 · #282 https://github.com/GigleAI/cavil-loop/pull/282#issuecomment-6732156330 · #290 https://github.com/GigleAI/cavil-loop/pull/290#issuecomment-6734244696 · #292 https://github.com/GigleAI/cavil-loop/pull/292#issuecomment-6735596519 · #300 https://github.com/GigleAI/cavil-loop/pull/300#issuecomment-6737945653 · #302 https://github.com/GigleAI/cavil-loop/issues/293#issuecomment-6737143062 · #303 https://github.com/GigleAI/cavil-loop/pull/303#issuecomment-6737778966 · #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737344052 · #307 https://github.com/GigleAI/cavil-loop/pull/307#issuecomment-6738297471 · #308 https://github.com/GigleAI/cavil-loop/issues/304#issuecomment-6737796145 · #316 https://github.com/GigleAI/cavil-loop/issues/309#issuecomment-6739168584 · #318 https://github.com/GigleAI/cavil-loop/pull/318#issuecomment-6742400349 · #319 https://github.com/GigleAI/cavil-loop/pull/319#issuecomment-6743770010 · #321 https://github.com/GigleAI/cavil-loop/issues/320#issuecomment-6754036758 · #325 https://github.com/GigleAI/cavil-loop/pull/325#issuecomment-6755304247 · #334 https://github.com/GigleAI/cavil-loop/pull/334#issuecomment-6757864202 · #351 https://github.com/GigleAI/cavil-loop/issues/348#issuecomment-6765216270 · #352 https://github.com/GigleAI/cavil-loop/pull/352#issuecomment-6766157339 · #353 https://github.com/GigleAI/cavil-loop/pull/353#issuecomment-6766264117 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6821946149 · #361 https://github.com/GigleAI/cavil-loop/pull/361#issuecomment-6768528686 · #365 https://github.com/GigleAI/cavil-loop/issues/359#issuecomment-6768143609 · #367 https://github.com/GigleAI/cavil-loop/pull/367#issuecomment-6771946550 · #371 https://github.com/GigleAI/cavil-loop/issues/368#issuecomment-6783256894 · #380 https://github.com/GigleAI/cavil-loop/pull/380#issuecomment-6809823275 · #383 https://github.com/GigleAI/cavil-loop/issues/337#issuecomment-6783323308 · #384 https://github.com/GigleAI/cavil-loop/pull/384#issuecomment-6811857431 · #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6791942730 · #389 https://github.com/GigleAI/cavil-loop/issues/342#issuecomment-6783182196 · #390 https://github.com/GigleAI/cavil-loop/pull/390#issuecomment-6812831832 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6782982195 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6813151349 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6813622381 · #406 https://github.com/GigleAI/cavil-loop/pull/406#issuecomment-6813743020 · #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6814869556 · #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6816189226 · #410 https://github.com/GigleAI/cavil-loop/pull/410#issuecomment-6814727326 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6816389672 · #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6815730119 · #417 https://github.com/GigleAI/cavil-loop/pull/417#issuecomment-6815928959 · #419 https://github.com/GigleAI/cavil-loop/pull/419#issuecomment-6817031207 · #420 https://github.com/GigleAI/cavil-loop/issues/396#issuecomment-6814301336 · #424 https://github.com/GigleAI/cavil-loop/pull/424#issuecomment-6817277297 · #425 https://github.com/GigleAI/cavil-loop/pull/425#issuecomment-6817290071 · #430 https://github.com/GigleAI/cavil-loop/pull/430#issuecomment-6819619014 · #432 https://github.com/GigleAI/cavil-loop/pull/432#issuecomment-6819372398 · #436 https://github.com/GigleAI/cavil-loop/issues/433#issuecomment-6818809289 · #437 https://github.com/GigleAI/cavil-loop/pull/437#issuecomment-6820111587 · #438 https://github.com/GigleAI/cavil-loop/issues/435#issuecomment-6819778455 · #441 https://github.com/GigleAI/cavil-loop/issues/434#issuecomment-6819880991 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6825964571 · #456 https://github.com/GigleAI/cavil-loop/pull/456#issuecomment-6839161361 · #476 https://github.com/GigleAI/cavil-loop/issues/468#issuecomment-6841341737 · #479 https://github.com/GigleAI/cavil-loop/pull/479#issuecomment-6842951264 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6843156393 · #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6843040689 · #485 https://github.com/GigleAI/cavil-loop/pull/485#issuecomment-6843134702 · #486 https://github.com/GigleAI/cavil-loop/pull/486#issuecomment-6844155633 · #493 https://github.com/GigleAI/cavil-loop/issues/469#issuecomment-6841464019 · #497 https://github.com/GigleAI/cavil-loop/pull/497#issuecomment-6845807035 · #498 https://github.com/GigleAI/cavil-loop/pull/498#issuecomment-6844800680 · #500 https://github.com/GigleAI/cavil-loop/pull/500#issuecomment-6844850259 · #501 https://github.com/GigleAI/cavil-loop/pull/501#issuecomment-6845107043 · #504 https://github.com/GigleAI/cavil-loop/pull/504#issuecomment-6846756892 · #506 https://github.com/GigleAI/cavil-loop/pull/506#issuecomment-6848054250 · #508 https://github.com/GigleAI/cavil-loop/issues/502#issuecomment-6845318666 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6852377737 · #531 https://github.com/GigleAI/cavil-loop/pull/531#issuecomment-6871433738 · #535 https://github.com/GigleAI/cavil-loop/issues/533#issuecomment-6875375104 · #537 https://github.com/GigleAI/cavil-loop/pull/537#issuecomment-6879265150 · #544 https://github.com/GigleAI/cavil-loop/issues/543#issuecomment-6887159120 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902637410 · #564 https://github.com/GigleAI/cavil-loop/issues/559#issuecomment-6916194960 · #565 https://github.com/GigleAI/cavil-loop/pull/565#issuecomment-6918584048 · #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6921569563 · #571 https://github.com/GigleAI/cavil-loop/issues/569#issuecomment-6930924053 · #573 https://github.com/GigleAI/cavil-loop/issues/572#issuecomment-6939002820 · #583 https://github.com/GigleAI/cavil-loop/issues/582#issuecomment-6961632283 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7034596647 · #594 https://github.com/GigleAI/cavil-loop/pull/594#issuecomment-7036177272 · #596 https://github.com/GigleAI/cavil-loop/pull/596#issuecomment-7038869520 · #603 https://github.com/GigleAI/cavil-loop/pull/603#issuecomment-7041116544 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7041904731 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7043745048 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7052505850 · #618 https://github.com/GigleAI/cavil-loop/issues/609#issuecomment-7053114312 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054934683 · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7059537629 · #637 https://github.com/GigleAI/cavil-loop/issues/632#issuecomment-7057541294 · #638 https://github.com/GigleAI/cavil-loop/pull/638#issuecomment-7059010854 · #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058731510 · #641 https://github.com/GigleAI/cavil-loop/issues/636#issuecomment-7058159565 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069312898 · #674 https://github.com/GigleAI/cavil-loop/issues/656#issuecomment-7071979937 · #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7427906312 · #855 https://github.com/GigleAI/cavil-loop/issues/849#issuecomment-7504432121 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8291380987

### L62
- 规则：为绕开技术问题而删减原需求支持的范围，属于范围变更：不得靠改测试预期或自行定案了事，须按使用后果交人确认，未确认前保留原要求。
- 适用：返工中发现实现难以兼容某类输入、想以「不支持」收口时。
- 为什么：PR #96 某轮把「仅正文关联的 PR」直接改为拒绝并把测试预期改成拒绝，复审指出人工并未授权缩小范围。
- 这样做是对的：#173 复审指出后，把旧系统失去后台提醒的使用后果交人选择；人选定最低 macOS 14 后，才同步改安装包配置、发版说明和打包检查。#238 方案打回后删掉自加的「缺浏览器就改用文字」豁免，保留原要求，出不了图就交人。#965 对应方案打回后删掉「登录不可用就上线后补验」，恢复实现前真实调用的硬前置，失败即停下交人，上线后核对只作第二道。
- Seen 17×: #96 https://github.com/GigleAI/cavil-loop/pull/96#issuecomment-6539338765 · #930 https://github.com/GigleAI/cavil-loop/issues/929#issuecomment-8055496397 · #173 https://github.com/GigleAI/cavil-loop/pull/173#issuecomment-6678081637 · #242 https://github.com/GigleAI/cavil-loop/issues/238#issuecomment-6704612221 · #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704471968 · #385 https://github.com/GigleAI/cavil-loop/pull/385#issuecomment-6811218205 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6783114302 · #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6782833710 · #409 https://github.com/GigleAI/cavil-loop/issues/391#issuecomment-6812587429 · #948 https://github.com/GigleAI/cavil-loop/issues/947#issuecomment-8113046425 · #965 https://github.com/GigleAI/cavil-loop/issues/939#issuecomment-8090679403 · #549 https://github.com/GigleAI/cavil-loop/issues/548#issuecomment-6892178318 · #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6931841643 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6934149301 · #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058876065 · #659 https://github.com/GigleAI/cavil-loop/pull/659#issuecomment-7071797083 · #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7070683231

### L54
- 规则：读取带嵌套列表的分页接口（如评审下的逐行评论）时，外层和每个内层列表都要翻页读完再合并排序；任何一页失败整次报错，不显示成完整内容；测试用超过单页上限的数据和后续页失败各补一条。
- 适用：读取评论、评审、文件列表等 GraphQL 或 REST 分页数据时。
- 为什么：PR #150 初版每个评审只取前 100 条逐行评论，101 条时少一条且页面只提示「在网页上看」。
- 这样做是对的：#179 方案返工后关联清单分页读到末页，跨页与首页、后续页失败各有用例；修改已成功时读取失败带「没读全」警告，不当完整清单。#452 方案返工后开着的条目读到末页再筛选、排序、截 20 条，真实窗口用例覆盖匹配项只在第二页、第二页读失败显示没读全且不缓存。#481 返工后整读已关闭条目再按完整标签名筛，假服务每页 2 条验证跨页读全且匹配项读入，第二页 502 整次报错、不返回半份。#607 返工后换成像真 gh 一样分页的假命令（不带分页参数只给第 1 页），覆盖超页读全、第 2 页旧勾选、失败重试与持续失败不返回半份，临时删掉分页参数确认 4 项变红（自报）。#720 改读全部已关闭分页时，第 2 页失败即整个来源算失败，用例断言旧快照与历史读取时间不变。
- Seen 5×: #150 https://github.com/GigleAI/cavil-loop/pull/150#issuecomment-6662127445 · #179 https://github.com/GigleAI/cavil-loop/issues/177#issuecomment-6677733028 · #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6684503727 · #452 https://github.com/GigleAI/cavil-loop/issues/448#issuecomment-6837506336 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7042359163

### L109
- 规则：托管且无待拍板题的方案评论，结尾写明复审通过后自动实现、人无需动手；发出前删掉模板里要求人确认或重打标签的固定结尾。
- 适用：托管条目发方案或修订版评论时。
- 为什么：开头写托管、无需拍板，结尾却要求人确认并重打标签，读者判断不了要不要动手。
- 这样做是对的：#179 的方案修订版开头和结尾都写明复审通过后直接进入实现、维护者无需重打标签；#403 开启本机配置的方案打回后删掉确认与重打标签的要求，写明复审通过后由 worker agent 直接执行。
- 停用：托管的 worker 说明和复审说明都写了方案结尾不要求人确认。
- Seen 128×: #179 https://github.com/GigleAI/cavil-loop/issues/177#issuecomment-6677733028 · #196 https://github.com/GigleAI/cavil-loop/issues/186#issuecomment-6683878718 · #199 https://github.com/GigleAI/cavil-loop/issues/191#issuecomment-6685133946 · #200 https://github.com/GigleAI/cavil-loop/issues/192#issuecomment-6685196786 · #203 https://github.com/GigleAI/cavil-loop/issues/190#issuecomment-6684626645 · #210 https://github.com/GigleAI/cavil-loop/issues/209#issuecomment-6697973775 · #216 https://github.com/GigleAI/cavil-loop/issues/213#issuecomment-6698510430 · #227 https://github.com/GigleAI/cavil-loop/issues/226#issuecomment-6701267225 · #239 https://github.com/GigleAI/cavil-loop/issues/237#issuecomment-6704557669 · #240 https://github.com/GigleAI/cavil-loop/issues/229#issuecomment-6704473442 · #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704809764 · #247 https://github.com/GigleAI/cavil-loop/issues/244#issuecomment-6705469076 · #249 https://github.com/GigleAI/cavil-loop/issues/245#issuecomment-6707984579 · #253 https://github.com/GigleAI/cavil-loop/issues/251#issuecomment-6708560761 · #254 https://github.com/GigleAI/cavil-loop/issues/248#issuecomment-6708364244 · #255 https://github.com/GigleAI/cavil-loop/issues/250#issuecomment-6708496768 · #259 https://github.com/GigleAI/cavil-loop/issues/256#issuecomment-6714284709 · #262 https://github.com/GigleAI/cavil-loop/issues/257#issuecomment-6714322708 · #263 https://github.com/GigleAI/cavil-loop/issues/258#issuecomment-6714344807 · #264 https://github.com/GigleAI/cavil-loop/issues/252#issuecomment-6714553165 · #269 https://github.com/GigleAI/cavil-loop/issues/260#issuecomment-6715557589 · #282 https://github.com/GigleAI/cavil-loop/issues/279#issuecomment-6731660870 · #290 https://github.com/GigleAI/cavil-loop/issues/289#issuecomment-6733536820 · #300 https://github.com/GigleAI/cavil-loop/issues/297#issuecomment-6737219922 · #302 https://github.com/GigleAI/cavil-loop/issues/293#issuecomment-6737047940 · #303 https://github.com/GigleAI/cavil-loop/issues/295#issuecomment-6737172479 · #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737233740 · #307 https://github.com/GigleAI/cavil-loop/issues/299#issuecomment-6737417541 · #308 https://github.com/GigleAI/cavil-loop/issues/304#issuecomment-6737706306 · #312 https://github.com/GigleAI/cavil-loop/issues/310#issuecomment-6739054358 · #316 https://github.com/GigleAI/cavil-loop/issues/309#issuecomment-6739079028 · #321 https://github.com/GigleAI/cavil-loop/issues/320#issuecomment-6754072084 · #325 https://github.com/GigleAI/cavil-loop/issues/322#issuecomment-6754699912 · #330 https://github.com/GigleAI/cavil-loop/issues/324#issuecomment-6755120527 · #334 https://github.com/GigleAI/cavil-loop/issues/333#issuecomment-6756746101 · #351 https://github.com/GigleAI/cavil-loop/issues/348#issuecomment-6765074258 · #352 https://github.com/GigleAI/cavil-loop/issues/340#issuecomment-6765088578 · #354 https://github.com/GigleAI/cavil-loop/issues/339#issuecomment-6764930013 · #361 https://github.com/GigleAI/cavil-loop/issues/357#issuecomment-6767118449 · #365 https://github.com/GigleAI/cavil-loop/issues/359#issuecomment-6767998169 · #366 https://github.com/GigleAI/cavil-loop/issues/364#issuecomment-6769235300 · #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6782706677 · #375 https://github.com/GigleAI/cavil-loop/issues/374#issuecomment-6795769102 · #384 https://github.com/GigleAI/cavil-loop/issues/343#issuecomment-6782843652 · #389 https://github.com/GigleAI/cavil-loop/issues/342#issuecomment-6782136918 · #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6782833710 · #402 https://github.com/GigleAI/cavil-loop/issues/398#issuecomment-6812894424 · #406 https://github.com/GigleAI/cavil-loop/issues/395#issuecomment-6812635575 · #407 https://github.com/GigleAI/cavil-loop/issues/403#issuecomment-6814624841 · #408 https://github.com/GigleAI/cavil-loop/issues/404#issuecomment-6813371932 · #410 https://github.com/GigleAI/cavil-loop/issues/405#issuecomment-6813560405 · #414 https://github.com/GigleAI/cavil-loop/issues/401#issuecomment-6814539758 · #417 https://github.com/GigleAI/cavil-loop/issues/411#issuecomment-6814928497 · #419 https://github.com/GigleAI/cavil-loop/issues/413#issuecomment-6815353087 · #963 https://github.com/GigleAI/cavil-loop/issues/962#issuecomment-8241920458 · #679 https://github.com/GigleAI/cavil-loop/issues/676#issuecomment-7086306088 · #420 https://github.com/GigleAI/cavil-loop/issues/396#issuecomment-6814342769 · #422 https://github.com/GigleAI/cavil-loop/issues/416#issuecomment-6816116872 · #424 https://github.com/GigleAI/cavil-loop/issues/423#issuecomment-6817003994 · #431 https://github.com/GigleAI/cavil-loop/issues/427#issuecomment-6818039354 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6819226084 · #438 https://github.com/GigleAI/cavil-loop/issues/435#issuecomment-6819778455 · #441 https://github.com/GigleAI/cavil-loop/issues/434#issuecomment-6820156823 · #446 https://github.com/GigleAI/cavil-loop/issues/443#issuecomment-6824264165 · #452 https://github.com/GigleAI/cavil-loop/issues/448#issuecomment-6837506336 · #484 https://github.com/GigleAI/cavil-loop/issues/467#issuecomment-6841760040 · #501 https://github.com/GigleAI/cavil-loop/issues/496#issuecomment-6844571480 · #504 https://github.com/GigleAI/cavil-loop/issues/495#issuecomment-6844317966 · #519 https://github.com/GigleAI/cavil-loop/issues/514#issuecomment-6854157044 · #524 https://github.com/GigleAI/cavil-loop/issues/522#issuecomment-6864761948 · #540 https://github.com/GigleAI/cavil-loop/issues/539#issuecomment-6884535858 · #546 https://github.com/GigleAI/cavil-loop/issues/536#issuecomment-6887367018 · #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888771889 · #561 https://github.com/GigleAI/cavil-loop/issues/558#issuecomment-6915850792 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902588675 · #564 https://github.com/GigleAI/cavil-loop/issues/559#issuecomment-6915969787 · #565 https://github.com/GigleAI/cavil-loop/issues/560#issuecomment-6916419591 · #567 https://github.com/GigleAI/cavil-loop/issues/566#issuecomment-6918348259 · #573 https://github.com/GigleAI/cavil-loop/issues/572#issuecomment-6938970843 · #594 https://github.com/GigleAI/cavil-loop/issues/587#issuecomment-7034330638 · #595 https://github.com/GigleAI/cavil-loop/issues/590#issuecomment-7034264147 · #596 https://github.com/GigleAI/cavil-loop/issues/591#issuecomment-7034376728 · #618 https://github.com/GigleAI/cavil-loop/issues/609#issuecomment-7053114312 · #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7053304181 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054610464 · #630 https://github.com/GigleAI/cavil-loop/issues/628#issuecomment-7055838680 · #640 https://github.com/GigleAI/cavil-loop/issues/634#issuecomment-7057953343 · #641 https://github.com/GigleAI/cavil-loop/issues/636#issuecomment-7058013319 · #645 https://github.com/GigleAI/cavil-loop/issues/643#issuecomment-7068858504 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069145731 · #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070729435 · #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7070116123 · #659 https://github.com/GigleAI/cavil-loop/issues/653#issuecomment-7071025445 · #661 https://github.com/GigleAI/cavil-loop/issues/658#issuecomment-7071438200 · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7071210679 · #673 https://github.com/GigleAI/cavil-loop/issues/665#issuecomment-7073579504 · #681 https://github.com/GigleAI/cavil-loop/issues/680#issuecomment-7086773835 · #697 https://github.com/GigleAI/cavil-loop/issues/691#issuecomment-7150285997 · #716 https://github.com/GigleAI/cavil-loop/issues/711#issuecomment-7178119683 · #720 https://github.com/GigleAI/cavil-loop/issues/718#issuecomment-7179774643 · #727 https://github.com/GigleAI/cavil-loop/issues/726#issuecomment-7183234858 · #729 https://github.com/GigleAI/cavil-loop/issues/728#issuecomment-7184399788 · #732 https://github.com/GigleAI/cavil-loop/issues/730#issuecomment-7190431246 · #734 https://github.com/GigleAI/cavil-loop/issues/731#issuecomment-7191838329 · #735 https://github.com/GigleAI/cavil-loop/issues/733#issuecomment-7192514483 · #745 https://github.com/GigleAI/cavil-loop/issues/744#issuecomment-7228602633 · #748 https://github.com/GigleAI/cavil-loop/issues/746#issuecomment-7230079201 · #754 https://github.com/GigleAI/cavil-loop/issues/753#issuecomment-7236671168 · #759 https://github.com/GigleAI/cavil-loop/issues/758#issuecomment-7239344045 · #766 https://github.com/GigleAI/cavil-loop/issues/764#issuecomment-7246984308 · #769 https://github.com/GigleAI/cavil-loop/issues/765#issuecomment-7247249482 · #771 https://github.com/GigleAI/cavil-loop/issues/764#issuecomment-7247562793 · #772 https://github.com/GigleAI/cavil-loop/issues/767#issuecomment-7247376450 · #775 https://github.com/GigleAI/cavil-loop/issues/773#issuecomment-7248028999 · #799 https://github.com/GigleAI/cavil-loop/issues/798#issuecomment-7331734375 · #814 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7391911445 · #833 https://github.com/GigleAI/cavil-loop/issues/832#issuecomment-7466586670 · #835 https://github.com/GigleAI/cavil-loop/issues/834#issuecomment-7467182369 · #843 https://github.com/GigleAI/cavil-loop/issues/841#issuecomment-7498265436 · #844 https://github.com/GigleAI/cavil-loop/issues/840#issuecomment-7498315372 · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459 · #853 https://github.com/GigleAI/cavil-loop/issues/851#issuecomment-7504611717 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7505405441 · #874 https://github.com/GigleAI/cavil-loop/issues/872#issuecomment-7689868740 · #881 https://github.com/GigleAI/cavil-loop/issues/880#issuecomment-7729556654 · #883 https://github.com/GigleAI/cavil-loop/issues/882#issuecomment-7731497108 · #886 https://github.com/GigleAI/cavil-loop/issues/885#issuecomment-7763092847 · #888 https://github.com/GigleAI/cavil-loop/issues/887#issuecomment-7826592459

### L44
- 规则：测试自身的准备或夹具步骤失败（例如夹具找不到要改的原文）必须传到父进程并让整套测试非零退出，不能被子 shell 或命令替换吞掉；加一个故意准备失败的自检证明整套会红。
- 适用：含动态夹具的测试脚本。
- 为什么：PR #110、#98 的负对照在子 shell 或命令替换里准备失败，整套仍报绿。
- 这样做是对的：PR #104 保留 `REQUESTER_BOT_TEST_BAD_MUT=1` 自检。PR #94 交付前自查出管道吞掉失败计数并改掉。PR #98 返工后准备失败写入父进程可读记录。#944 返工后正文里的对拍脚本任一准备步骤失败即退出 1、清掉指向调用者仓库的 Git 环境变量、只在确认独立的临时副本里换旧版本，复审独立注入失败核对原目录不变并配正常对照。#948 返工后分别弄坏替身、旧版脚本、登记三种准备步骤，断言整份非零退出、指出失败步骤且不报成功计数。#958 首次返工只挡住推送失败、设权限失败仍报绿，第 2 次返工不再逐行补，创建项目整段失败即停，两条自检各只让一步失败并核对退出码与项目名。#961 返工后取端口、建目录、启动、确认能响应、发信号任一步失败都记红，并长期保留准备失败的自检；复审让取端口先打印再报错，整份测试退出 1。#965 返工后长期自检从外部只让一次替身改名失败，断言外层退出 1 并指出失败步骤，正常准备作对照，被测代码与用例里不加测试开关。#964 返工后把原先写在 `jq` 参数里的取时间挪出来单独执行，失败即整份非零退出，用取不到时间的替身 `date` 重跑同一份测试做自检并配正常对照。#655 返工后旧审查标准改由当前文件删去新增行构造、不读历史提交，并断言构造成功、旧条目确实进入复审提示。#661 返工后批量对拍脚本对每个样本的两侧先删旧输出，再核对重置、提交、退出码和输出，任一不过就单列未验证并以 1 退出；故意给不存在的提交时没有样本被算作相同。
- Seen 12×: #110 https://github.com/GigleAI/cavil-loop/pull/110#issuecomment-6568519638 · #98 https://github.com/GigleAI/cavil-loop/pull/98#issuecomment-6541045282 · #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6699852529 · #944 https://github.com/GigleAI/cavil-loop/pull/944#issuecomment-8110944813 · #948 https://github.com/GigleAI/cavil-loop/pull/948#issuecomment-8114973264 · #958 https://github.com/GigleAI/cavil-loop/pull/958#issuecomment-8206784344 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #965 https://github.com/GigleAI/cavil-loop/pull/965#issuecomment-8275705283 · #964 https://github.com/GigleAI/cavil-loop/pull/964#issuecomment-8275714673 · #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7071715715 · #661 https://github.com/GigleAI/cavil-loop/pull/661#issuecomment-7072542298 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8276649626

### L126
- 规则：返工改变行为或执行时点后，交付前重读 PR 正文全文，改掉仍描述旧安排的风险、范围和验证说明。
- 适用：开 PR 之后因人工新决定或复审意见改变实现时。
- 为什么：负对照改到每周发版后，正文仍称主干推送会执行，维护者可能误以为合并后即可验证。
- 这样做是对的：返工后正文改为主干只验证打包与默认回归，负对照由每周发版门禁验证；#230 按人工要求删负对照后同步更正正文里的说明与条数，复审在同一提交核对剩余清单；#570 正文过时或自相矛盾被三轮复审点名，末轮返工按当前提交重写范围、规则说明、测试数字和硬规则自查行后通过。
- Seen 71×: #201 https://github.com/GigleAI/cavil-loop/pull/201#issuecomment-6686766215 · #203 https://github.com/GigleAI/cavil-loop/pull/203#issuecomment-6687658839 · #219 https://github.com/GigleAI/cavil-loop/pull/219 · #220 https://github.com/GigleAI/cavil-loop/pull/220 · #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6700111802 · #225 https://github.com/GigleAI/cavil-loop/pull/225 · #227 https://github.com/GigleAI/cavil-loop/pull/227 · #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6705812747 · #259 https://github.com/GigleAI/cavil-loop/pull/259#issuecomment-6715272248 · #264 https://github.com/GigleAI/cavil-loop/pull/264 · #269 https://github.com/GigleAI/cavil-loop/pull/269 · #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6732390794 · #282 https://github.com/GigleAI/cavil-loop/pull/282 · #290 https://github.com/GigleAI/cavil-loop/pull/290#issuecomment-6734244696 · #300 https://github.com/GigleAI/cavil-loop/pull/300#issuecomment-6737945653 · #302 https://github.com/GigleAI/cavil-loop/pull/302 · #303 https://github.com/GigleAI/cavil-loop/pull/303 · #316 https://github.com/GigleAI/cavil-loop/pull/316#issuecomment-6739836501 · #319 https://github.com/GigleAI/cavil-loop/pull/319#issuecomment-6743974776 · #351 https://github.com/GigleAI/cavil-loop/pull/351 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6821639252 · #375 https://github.com/GigleAI/cavil-loop/pull/375#issuecomment-6797068264 · #390 https://github.com/GigleAI/cavil-loop/pull/390 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6816224183 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815930001 · #415 https://github.com/GigleAI/cavil-loop/pull/415 · #417 https://github.com/GigleAI/cavil-loop/pull/417 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #964 https://github.com/GigleAI/cavil-loop/pull/964#issuecomment-8275969700 · #456 https://github.com/GigleAI/cavil-loop/pull/456#issuecomment-6839161361 · #458 https://github.com/GigleAI/cavil-loop/pull/458#issuecomment-6842364148 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6843103114 · #497 https://github.com/GigleAI/cavil-loop/pull/497 · #498 https://github.com/GigleAI/cavil-loop/pull/498 · #500 https://github.com/GigleAI/cavil-loop/pull/500 · #510 https://github.com/GigleAI/cavil-loop/issues/489#issuecomment-6852549862 · #537 https://github.com/GigleAI/cavil-loop/pull/537 · #549 https://github.com/GigleAI/cavil-loop/pull/549#issuecomment-6894361039 · #564 https://github.com/GigleAI/cavil-loop/pull/564#issuecomment-6917591514 · #565 https://github.com/GigleAI/cavil-loop/pull/565#issuecomment-6918584048 · #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6931841643 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6933756282 · #579 https://github.com/GigleAI/cavil-loop/pull/579#issuecomment-6952464290 · #580 https://github.com/GigleAI/cavil-loop/pull/580#issuecomment-6954033032 · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7039121164 · #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7040399587 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7041904731 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7041158289 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7056664929 · #618 https://github.com/GigleAI/cavil-loop/pull/618#issuecomment-7053437775 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7057169864 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056722030 · #630 https://github.com/GigleAI/cavil-loop/pull/630 · #635 https://github.com/GigleAI/cavil-loop/pull/635#issuecomment-7058193532 · #638 https://github.com/GigleAI/cavil-loop/pull/638#issuecomment-7058846299 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059919532 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7071251608 · #657 https://github.com/GigleAI/cavil-loop/pull/657#issuecomment-7071445070 · #659 https://github.com/GigleAI/cavil-loop/pull/659#issuecomment-7072211864 · #660 https://github.com/GigleAI/cavil-loop/pull/660 · #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7074037981 · #670 https://github.com/GigleAI/cavil-loop/pull/670 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075181469 · #732 https://github.com/GigleAI/cavil-loop/pull/732#issuecomment-7191239059 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147 · #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7293896991 · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499825843 · #855 https://github.com/GigleAI/cavil-loop/pull/855 · #871 https://github.com/GigleAI/cavil-loop/pull/871#issuecomment-7666128236 · #895 https://github.com/GigleAI/cavil-loop/pull/895 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8277413900

### L110
- 规则：负对照要两头核对：不改坏时点名测试是绿的，改坏后才红；并列条件各用只命中自己的输入，条件增改或合入主干后重跑相关项。
- 适用：写或改负对照，尤其被测判断由多个「任一成立」条件组成时。
- 为什么：新增并列条件让旧用例从另一条路通过，改坏也不红；沙盘环境出错时不改坏也红，两种都证明不了保护存在。
- 这样做是对的：#183 把目录规则用例改成只由该规则命中的文件后变红；另用什么都不改的对照项确认点名测试本身是绿的；#199 键盘项被其他条件先挡下，化简判定并改用直接喂旧松开记录的单元测试后变红；#225 返工后把制造不一致的值做成默认回归与负对照共用的场景参数，每项负对照先在正确实现上取得期望值，否则判准备失败（负对照本身合并前未跑）；#227 一项改坏不红，查出是前一段成功提交安排的补同步掩盖了缺陷，改为先跑失败分支后变红（自报）；#246 两项改坏不红，查出分别被后续比较和自动重试掩盖，改变异位置、补「失败即停手」断言后变红（自报）；#253 首跑一项不红、一项红在非预期断言，补同账号重新登录步骤、换掉被测条目也带着的标签名后按预期变红（自报）；#254 一项改坏不红，查出新按钮与刷新按钮源码一字不差、变异改错了按钮，改写新按钮后单项复跑变红（自报）；#288 修失效项时先跑基线、单条复现没变红，多道保护的条目把各入口一起改坏，改指向后单条跑到变红（自报，只作诊断）。
- 停用：本仓库的测试不做负对照。
- Seen 6×: #183 https://github.com/GigleAI/cavil-loop/pull/183#issuecomment-6679738961 · #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6686754314 · #225 https://github.com/GigleAI/cavil-loop/pull/225#issuecomment-6701193503 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6704951009 · #288 https://github.com/GigleAI/cavil-loop/pull/288 · #365 https://github.com/GigleAI/cavil-loop/pull/365

### L116
- 规则：交付时把复审通过的方案验收项，以及方案复审点名留到实现阶段验证的场景，逐条对到实测结果，未做或换了验证方式的单列原因。
- 适用：实现经复审的方案后写 PR 正文或交付评论时。
- 为什么：换掉的验收方式只散在细节里，读者无法判断约定的验证是否做过。
- 这样做是对的：#221 PR 正文按验收标准逐条写怎么验与结果，未跑的负对照、只取样一次的 CI 等未验证项单列；#235 正文按验收项逐条列实测结果与命令，真实多仓库部署和 PDF 出图写明没跑；#353 正文单列与方案不一致的三处（额度实测值、样本录制方式、默认浏览器起不来）并附原因，另按验收项逐条对到测试用例；#963 正文用一张表逐项对照验收项、标明长期保留或交付时验一次，WebKit 与真实 Mac 窗口单列没跑；#479 验收分普通回归、静态确认目标唯一、合并后夜间逐项变红三层，正文给出前两层结果并写明第三层尚未检验；#585 加压方式与方案不同时，正文写明原方式卡在内存不足、改用什么、实测负载读数，以及原条件下没拿到结果。
- Seen 78×: #196 https://github.com/GigleAI/cavil-loop/pull/196 · #200 https://github.com/GigleAI/cavil-loop/pull/200#issuecomment-6686295046 · #227 https://github.com/GigleAI/cavil-loop/pull/227 · #239 https://github.com/GigleAI/cavil-loop/pull/239 · #242 https://github.com/GigleAI/cavil-loop/pull/242#issuecomment-6705185136 · #255 https://github.com/GigleAI/cavil-loop/pull/255 · #263 https://github.com/GigleAI/cavil-loop/pull/263 · #265 https://github.com/GigleAI/cavil-loop/pull/265 · #269 https://github.com/GigleAI/cavil-loop/pull/269 · #272 https://github.com/GigleAI/cavil-loop/pull/272 · #282 https://github.com/GigleAI/cavil-loop/pull/282 · #292 https://github.com/GigleAI/cavil-loop/pull/292 · #306 https://github.com/GigleAI/cavil-loop/pull/306 · #308 https://github.com/GigleAI/cavil-loop/pull/308#issuecomment-6738427542 · #347 https://github.com/GigleAI/cavil-loop/pull/347 · #366 https://github.com/GigleAI/cavil-loop/pull/366 · #371 https://github.com/GigleAI/cavil-loop/pull/371 · #414 https://github.com/GigleAI/cavil-loop/pull/414 · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8203187732 · #425 https://github.com/GigleAI/cavil-loop/pull/425 · #436 https://github.com/GigleAI/cavil-loop/pull/436 · #437 https://github.com/GigleAI/cavil-loop/pull/437#issuecomment-6820111587 · #452 https://github.com/GigleAI/cavil-loop/pull/452 · #470 https://github.com/GigleAI/cavil-loop/pull/470 · #476 https://github.com/GigleAI/cavil-loop/pull/476 · #485 https://github.com/GigleAI/cavil-loop/pull/485 · #498 https://github.com/GigleAI/cavil-loop/pull/498#issuecomment-6844596842 · #501 https://github.com/GigleAI/cavil-loop/pull/501 · #508 https://github.com/GigleAI/cavil-loop/pull/508#issuecomment-6846287523 · #517 https://github.com/GigleAI/cavil-loop/pull/517 · #519 https://github.com/GigleAI/cavil-loop/pull/519 · #528 https://github.com/GigleAI/cavil-loop/pull/528 · #531 https://github.com/GigleAI/cavil-loop/pull/531 · #540 https://github.com/GigleAI/cavil-loop/pull/540 · #547 https://github.com/GigleAI/cavil-loop/pull/547 · #561 https://github.com/GigleAI/cavil-loop/pull/561#issuecomment-6916852817 · #563 https://github.com/GigleAI/cavil-loop/pull/563#issuecomment-6917215687 · #567 https://github.com/GigleAI/cavil-loop/pull/567 · #583 https://github.com/GigleAI/cavil-loop/pull/583 · #604 https://github.com/GigleAI/cavil-loop/pull/604 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7042359163 · #618 https://github.com/GigleAI/cavil-loop/pull/618 · #639 https://github.com/GigleAI/cavil-loop/pull/639 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059360223 · #645 https://github.com/GigleAI/cavil-loop/pull/645#issuecomment-7069226644 · #652 https://github.com/GigleAI/cavil-loop/pull/652 · #661 https://github.com/GigleAI/cavil-loop/pull/661#issuecomment-7071982467 · #670 https://github.com/GigleAI/cavil-loop/pull/670 · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074879881 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075004874 · #674 https://github.com/GigleAI/cavil-loop/pull/674 · #696 https://github.com/GigleAI/cavil-loop/pull/696 · #697 https://github.com/GigleAI/cavil-loop/pull/697 · #716 https://github.com/GigleAI/cavil-loop/pull/716 · #720 https://github.com/GigleAI/cavil-loop/pull/720 · #727 https://github.com/GigleAI/cavil-loop/pull/727 · #729 https://github.com/GigleAI/cavil-loop/pull/729 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7195607263 · #745 https://github.com/GigleAI/cavil-loop/pull/745 · #754 https://github.com/GigleAI/cavil-loop/pull/754 · #757 https://github.com/GigleAI/cavil-loop/pull/757 · #759 https://github.com/GigleAI/cavil-loop/pull/759#issuecomment-7239635302 · #769 https://github.com/GigleAI/cavil-loop/pull/769 · #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7253019253 · #805 https://github.com/GigleAI/cavil-loop/pull/805 · #816 https://github.com/GigleAI/cavil-loop/pull/816 · #828 https://github.com/GigleAI/cavil-loop/pull/828 · #831 https://github.com/GigleAI/cavil-loop/pull/831#issuecomment-7435307004 · #835 https://github.com/GigleAI/cavil-loop/pull/835 · #842 https://github.com/GigleAI/cavil-loop/pull/842 · #843 https://github.com/GigleAI/cavil-loop/pull/843#issuecomment-7498841505 · #844 https://github.com/GigleAI/cavil-loop/pull/844#issuecomment-7499031836 · #874 https://github.com/GigleAI/cavil-loop/pull/874 · #876 https://github.com/GigleAI/cavil-loop/pull/876 · #881 https://github.com/GigleAI/cavil-loop/pull/881 · #886 https://github.com/GigleAI/cavil-loop/pull/886 · #888 https://github.com/GigleAI/cavil-loop/pull/888 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8291380987

### L145
- 规则：发评论和 PR 正文前搜「你」「我」「我们」及指人的代称，换成「人」「维护者」「agent」（引文、代码、命令输出除外）。
- 适用：worker、复审或 daemon 写 issue、PR 评论与正文时。
- 为什么：同一条目里人和多个 agent 都留言，第一、二人称分不清指哪一方。
- 这样做是对的：复审结论用「人」「worker agent」「复审 agent」指代各方；#239 加这条规则时同步改掉会被照抄的模板范例句与 daemon 发出的文案，并查假 GitHub 实际收到的正文。
- 停用：工具自带的 worker 说明和复审清单都写了不用「你」「我」。
- Seen 9×: #227 https://github.com/GigleAI/cavil-loop/pull/227#issuecomment-6701698576 · #230 https://github.com/GigleAI/cavil-loop/pull/230#issuecomment-6703866624 · #235 https://github.com/GigleAI/cavil-loop/pull/235 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6704951009 · #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704809764 · #546 https://github.com/GigleAI/cavil-loop/issues/536#issuecomment-6887367018 · #748 https://github.com/GigleAI/cavil-loop/issues/746#issuecomment-7230079201 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500357272 · #888 https://github.com/GigleAI/cavil-loop/issues/887#issuecomment-7826592459

### L120
- 规则：同一条与本改动无关的测试在多轮里反复失败、重跑又通过时，交付里列出用例名与各次提交，单独开单查因，不能每轮只写「偶发」。
- 适用：交付或复审记录里再次出现此前见过的测试失败时。
- 为什么：根因一直未查明，每轮都要重跑和重新解释，全绿结论的可信度也下降。
- 这样做是对的：#224 签名测试本机失败一次、CI 再次失败后没有靠重跑放行，查明是伪终端驱动把分块读到的报错行当成第二次密码提示，并在本 PR 修掉；#262 退出账号测试在同一提交两次 CI 失败、第三次通过，交付列出用例与各次运行，另开 #266 查因，复审写明绿灯不代表竞态已修复；#517 整套界面测试多轮偶发失败（各次多为不同用例），交人选定先另开 #523 修稳，合入后同一提交不并发连跑两次整套均 0 失败再送审。
- Seen 14×: #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6698393135 · #227 https://github.com/GigleAI/cavil-loop/pull/227#issuecomment-6701698576 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6705208920 · #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6811964281 · #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6818000670 · #459 https://github.com/GigleAI/cavil-loop/pull/459#issuecomment-6842449929 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6843702878 · #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6847662522 · #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6849081203 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7039978830 · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7039206217 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7056186232 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7058279250 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7058876052

### L103
- 规则：排队或在途的异步对外动作，入队时记下依据的会话、来源添加代次与配置版本，发出前和写回结果前重新核对；用受控阻塞覆盖退出、删后重加、设置改走再改回和仍应照发的对照。
- 适用：通知、请求、回写等先排队后执行，且期间账号、数据来源或设置可能改变时。
- 为什么：只查同一编号现在是否还在、或沿用入队时的数字，出过退出后发旧账号通知、过期汇总和旧通知复活。
- 这样做是对的：#173 返工后条目与汇总通知走同一入口核对，汇总数字发出时现取；同一批测试套旧代码 4 条变红；#255 返工后恢复回复的读、写、重读都用绑定原登录的连接，每次等待后核对会话与记录、存盘失败即停，跨账号用例同时断言旧请求零发出与同一次登录内照常发出；#263 返工后在发出新建请求前记下来源代次，观察、核对与按钮共用这一份，扣住创建响应期间删后重加断言零写入，来源不变时照常补设；#955 返工后接手后台任务时锁住任务的真实状态核对并取走消息，到时与被替换两个时点合在一条受控交错单测里，并断言有效任务照常接手；#960 第 3 个变体后改为读取开始时定下前后台归属与各编号、随每个提醒理由走到合并、发送和写回，扣住读取期间打开 App 再切开关断言零通知，并配不动开关照发的对照；#454 返工后标签页每次打开带独立身份、手动关闭即作废它发起的待应答请求，扣住关闭应答期间关掉再重开同一条目，断言请求确实成功且空白和带草稿的新标签页都原样保留；#790 返工后带唤醒编号的通知先等完系统权限答复，再在过期回调也要拿的同一把锁里确认有效并提交，扣住权限答复期间叫停断言零提交、下一次唤醒确实提交一次。
- Seen 12×: #173 https://github.com/GigleAI/cavil-loop/pull/173#issuecomment-6678629621 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6704951009 · #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710657878 · #263 https://github.com/GigleAI/cavil-loop/pull/263#issuecomment-6714978311 · #272 https://github.com/GigleAI/cavil-loop/pull/272#issuecomment-6717755925 · #375 https://github.com/GigleAI/cavil-loop/pull/375#issuecomment-6796686588 · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8203187732 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8210061381 · #454 https://github.com/GigleAI/cavil-loop/pull/454#issuecomment-6838372203 · #564 https://github.com/GigleAI/cavil-loop/issues/559#issuecomment-6916155442 · #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7255952766 · #790 https://github.com/GigleAI/cavil-loop/pull/790#issuecomment-7267172940

### L11
- 规则：测试全绿、复审「实测通过」、PR 合并、生产已实际执行分别声明，不互相代替；「实测过的 / 没跑过的」分栏披露。改到复审/派工自己运行时依赖的脚本或模板时，同时声明「合并部署前仍用旧版」的验证滞后。
- 适用：交人评论、复审结论、复盘里提到验证或上线状态。
- 这样做是对的：#64 起多个 PR 单列「还没验证的」并区分自报与复跑；#620、#902 写明未跑完、未部署、未实测项；#918 注明哪些 143 是测试自发信号；#923 写明新范围部署后才生效；#928 写明只用假模型、真实模型行为未验证；#933 写明真实并行负载未验证；#173 把系统接受通知与屏幕显示分开写，真机验收缺口单列；#230 复审把同一提交的 CI 通过与本机完整回归退出码 1 分开写，原因标为未定位；#307 终审写明 PR 的 CI 只跑快速检查、绿灯不代表 WebKit 已验证，并按执行轮次分列复审实测；#308 正文与终审写明界面测试只在 Chromium 跑过、WebKit 与 Mac 实机拖动未验证，跳过的完整界面检查不算通过；#312 上传步骤无权实测，维护者勾选放行后，正文与终审仍写明未实测，终审注明豁免不能说成验证通过；#351 正文写明截图里的清单是测试样例、未在真实 Mac 运行、发版脚本只对假 `gh` 跑过，终审另写明 WebKit 与真实发版未验证；#458 终审把同一提交的 CI 全过、本机默认并发的失败与限单 worker 的完整重跑分开记录，并写明历史失败不能抹去；#531 正文写明最新提交没跑过三遍全量、最近一次三遍全过属于哪个提交，并逐轮列出失败；#707 PR 检查跳过完整测试，改在分支手动跑完整工作流，并写明该次运行不打 Intel Mac 包、正式发布尚未做。
- Seen 16×: #27 https://github.com/GigleAI/cavil-loop/pull/27#issuecomment-5707826052 · #259 https://github.com/GigleAI/cavil-loop/pull/259#issuecomment-6714946283 · #262 https://github.com/GigleAI/cavil-loop/pull/262#issuecomment-6715420207 · #264 https://github.com/GigleAI/cavil-loop/issues/252#issuecomment-6714356926 · #317 https://github.com/GigleAI/cavil-loop/issues/313#issuecomment-6739813813 · #325 https://github.com/GigleAI/cavil-loop/pull/325#issuecomment-6755142027 · #380 https://github.com/GigleAI/cavil-loop/pull/380#issuecomment-6809783946 · #446 https://github.com/GigleAI/cavil-loop/pull/446#issuecomment-6824661674 · #546 https://github.com/GigleAI/cavil-loop/pull/546 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7040760958 · #605 https://github.com/GigleAI/cavil-loop/issues/602#issuecomment-7040084141 · #639 https://github.com/GigleAI/cavil-loop/pull/639 · #674 https://github.com/GigleAI/cavil-loop/pull/674 · #732 https://github.com/GigleAI/cavil-loop/pull/732#issuecomment-7191054632 · #797 https://github.com/GigleAI/cavil-loop/issues/796#issuecomment-7297509894 · #848 https://github.com/GigleAI/cavil-loop/pull/848

### L31
- 规则：「先检查、再动作」的条件（空闲、无 worker、可开始轮询）必须在持有对应锁之后检查，互斥范围覆盖从检查到动作完成的整段；配「检查后、拿锁前有人插入」的受控交错测试。
- 适用：迁移、搬目录、切换调度等会被并发轮询打断的操作。
- 为什么：PR #73 初版拿锁前判断空闲，仍搬走刚派工的项目，只看一次进度文件也能绕过暂停；PR #170 恢复步骤拿锁即放，备份和重置不在互斥内。
- 这样做是对的：#73 先拿轮询锁再判空闲，迁移锁共享侧覆盖整段，真实子进程交错测试。#170 以文件描述符持锁到重置完成，恢复中途真跑入口断言无变化。#933 计数与登记同锁，缩短持锁后给降级路径补重查。#263 返工后按钮在第一次等待前占住操作权，所有不写分支释放，扣住读取同时点两次只写一次。#384 派工与清理整段共用条目锁、清理先加代数拒绝旧请求，两种先后各用真实入口做交错用例。#493 建目录、握锁、发布与回收判断、改名放进同一把总锁，让创建者停在「锁文件已建、还没握锁」时启动回收，并配同一时点创建者被杀的用例。#533 方案打回后开、关与自动重启共用一把锁，持锁后重读再动手，关闭停在半路与检查停在半路两种先后各有用例，另杀掉持锁进程验证锁可再拿。#580 返工后发版的发布任务排同一个队列且不取消在跑的，排到后打标签、建页前复用同一版本顺序检查重读远端标签，用例在首次检查通过后造出更高版本、让重读失败，断言不写（平台上的实际排队调度未实跑）。
- Seen 12×: #73 https://github.com/GigleAI/cavil-loop/pull/73#issuecomment-6284402396 · #170 https://github.com/GigleAI/cavil-loop/pull/170#issuecomment-6676403154 · #263 https://github.com/GigleAI/cavil-loop/pull/263#issuecomment-6714978311 · #384 https://github.com/GigleAI/cavil-loop/issues/343#issuecomment-6783372852 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #493 https://github.com/GigleAI/cavil-loop/issues/469#issuecomment-6841790258 · #535 https://github.com/GigleAI/cavil-loop/issues/533#issuecomment-6875539574 · #571 https://github.com/GigleAI/cavil-loop/issues/569#issuecomment-6930924053 · #580 https://github.com/GigleAI/cavil-loop/pull/580#issuecomment-6953868683 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7042147131 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7071251608 · #828 https://github.com/GigleAI/cavil-loop/issues/826#issuecomment-7426028205

### L93
- 规则：实现改变了仓库内部指南写明的约束时，同一提交改掉指南和测试注释里的旧说法，交付前按该约束的关键词全仓搜一次。
- 适用：PR 的做法与现有 README、指南里的「不得 / 只用」类约束不一致时。
- 为什么：PR #901 首版在脚本里判断触屏，指南仍写「不另写 JS 判断」，照旧说明维护可能删掉新分支，被复审打回。
- 这样做是对的：返工后写明样式与脚本问同一句查询、仍禁止按系统或设备名猜，并改测试头注释；#923 方案返工时另搜出 `AGENTS.md` 的同类要求一并纳入；#253 返工后改掉发行说明里仍承诺旧行为的条目，并按旧说法关键词搜发行说明、README 与客户端源码确认无残留；#265 复审点名两份指引后，返工连配置示例与源码注释里的同类旧承诺一起改掉；#948 复审点名三处「没开功能就和以前一样」后按同一说法全仓搜，另两个文件一并补上读不到记录时的例外；#697 复审点名中英文 README 仍写默认关后，返工按默认值说法复查全部外部文档，连运维文档里「从没开过」的旧说法一起改成「从没用过」；#819 复审点名开发说明仍把可改的数字键写成固定键后，返工连源码注释里的旧键位范围一起改掉。
- Seen 15×: #901 https://github.com/GigleAI/cavil-loop/pull/901#issuecomment-7937748408 · #253 https://github.com/GigleAI/cavil-loop/pull/253#issuecomment-6709189185 · #265 https://github.com/GigleAI/cavil-loop/pull/265#issuecomment-6715309049 · #280 https://github.com/GigleAI/cavil-loop/issues/234#issuecomment-6731213750 · #948 https://github.com/GigleAI/cavil-loop/pull/948#issuecomment-8115350023 · #508 https://github.com/GigleAI/cavil-loop/pull/508#issuecomment-6846287523 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7057989255 · #645 https://github.com/GigleAI/cavil-loop/pull/645#issuecomment-7069226644 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075004874 · #697 https://github.com/GigleAI/cavil-loop/pull/697#issuecomment-7151350309 · #757 https://github.com/GigleAI/cavil-loop/issues/755#issuecomment-7237046792 · #819 https://github.com/GigleAI/cavil-loop/pull/819#issuecomment-7394479984 · #835 https://github.com/GigleAI/cavil-loop/pull/835#issuecomment-7467908398 · #842 https://github.com/GigleAI/cavil-loop/pull/842#issuecomment-7499643295 · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543164535

### L163
- 规则：发含拍板题的评论前，核对标题同时写清改了什么和要人选什么。
- 适用：worker 或复审在 issue / PR 发带勾选题的方案、修订版或交人评论时。
- 为什么：标题只写改动时，只看标题判断不出有事项可选，方案被复审打回。
- 这样做是对的：修订版标题写明默认只收两条，并点出要选其余同步提醒是否一起收起。
- 停用：worker 说明有固定的拍板题骨架，复审要求只读标题、第一段和选项就能选。
- Seen 21×: #254 https://github.com/GigleAI/cavil-loop/issues/248#issuecomment-6708364244 · #264 https://github.com/GigleAI/cavil-loop/issues/252#issuecomment-6714396821 · #278 https://github.com/GigleAI/cavil-loop/issues/275#issuecomment-6730523820 · #302 https://github.com/GigleAI/cavil-loop/issues/293#issuecomment-6737177891 · #316 https://github.com/GigleAI/cavil-loop/issues/309#issuecomment-6739033545 · #361 https://github.com/GigleAI/cavil-loop/issues/357#issuecomment-6767076257 · #383 https://github.com/GigleAI/cavil-loop/issues/337#issuecomment-6782111021 · #406 https://github.com/GigleAI/cavil-loop/issues/395#issuecomment-6812585666 · #425 https://github.com/GigleAI/cavil-loop/issues/418#issuecomment-6816318855 · #436 https://github.com/GigleAI/cavil-loop/issues/433#issuecomment-6818809289 · #445 https://github.com/GigleAI/cavil-loop/issues/442#issuecomment-6823841643 · #479 https://github.com/GigleAI/cavil-loop/issues/477#issuecomment-6842146374 · #504 https://github.com/GigleAI/cavil-loop/issues/495#issuecomment-6844230115 · #596 https://github.com/GigleAI/cavil-loop/issues/591#issuecomment-7034376728 · #601 https://github.com/GigleAI/cavil-loop/issues/600#issuecomment-7038901021 · #605 https://github.com/GigleAI/cavil-loop/issues/602#issuecomment-7039910514 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069312898 · #714 https://github.com/GigleAI/cavil-loop/issues/712#issuecomment-7178422683 · #819 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7393699710 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7479895837 · #852 https://github.com/GigleAI/cavil-loop/issues/850#issuecomment-7504457873

### L172
- 规则：把测试失败归因于主干、负载或与本改动无关之前，逐个失败点核对用例、断言位置与报错；原失败点没在对照环境复现的，写明归因未知。
- 适用：交付或复审里解释测试失败原因时。
- 为什么：同一用例的不同断言失败曾被当作同一失败，据此排除本改动影响，结论不成立。
- 这样做是对的：返工后逐个用例列出原失败点与对照失败点，只保留证据支持的结论，其余记为归因未知；#272 人为压后新读取，未改的窗口测试复现同样的 234/253，改后通过且断言不变（自报）；#303 退出登录用例首跑红后没有靠重跑放行，把删除回调的开始记录延后 50 毫秒复现同样两处报错，改为等删除开始后通过（自报）；#408 排序用例把该项写入临时拖慢 3 秒，复现同一重启后丢顺序的失败，改为等落盘后通过且重启后断言不变（自报）；#942 复审首跑快速检查红一项，先在固定主干提交、相同环境复现同一断言，再清掉派工环境重跑通过，定为测试输入污染，没有按偶发失败放行；#524 两项超时失败逐次列出分支与主干的负载和通过数，写明根因未查到、不能断言与本改动无关；#542 完整测试红在临时目录残留，先写明残留目录名、建目录处和主干为何走不到这一步，返工时换回上一提交的源码重编复现残留、新版无残留（自报）；#546 CI 分片红后在主干本机复现同一失败项，分别列出本分支、主干与 CI 重跑的通过和失败次数，根因定位标明未经复审独立验证；#557 复审时单测超时且机器负载高，返工没有直接归因于负载，查 CI 记录见主干约 11 秒、本分支 15.5–21 秒，定位到配置读取变慢，修后 CI 为 11.6 秒（自报）；#754 返工时两项快速检查失败先在固定主干提交、同一环境复现同样的失败项，再用干净环境和逐个加回继承变量分别定位到用户目录里的真程序与一个继承变量，只改测试隔离、断言不变。
- Seen 44×: #259 https://github.com/GigleAI/cavil-loop/pull/259#issuecomment-6715083903 · #262 https://github.com/GigleAI/cavil-loop/pull/262#issuecomment-6715053911 · #290 https://github.com/GigleAI/cavil-loop/pull/290#issuecomment-6734531224 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6811408023 · #370 https://github.com/GigleAI/cavil-loop/pull/370#issuecomment-6784342235 · #390 https://github.com/GigleAI/cavil-loop/pull/390#issuecomment-6812831832 · #392 https://github.com/GigleAI/cavil-loop/pull/392 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6816064482 · #406 https://github.com/GigleAI/cavil-loop/pull/406#issuecomment-6814143950 · #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6814458359 · #410 https://github.com/GigleAI/cavil-loop/pull/410 · #419 https://github.com/GigleAI/cavil-loop/pull/419#issuecomment-6817081221 · #425 https://github.com/GigleAI/cavil-loop/pull/425#issuecomment-6817459973 · #454 https://github.com/GigleAI/cavil-loop/pull/454 · #458 https://github.com/GigleAI/cavil-loop/pull/458 · #459 https://github.com/GigleAI/cavil-loop/pull/459#issuecomment-6842251535 · #470 https://github.com/GigleAI/cavil-loop/pull/470#issuecomment-6842365390 · #476 https://github.com/GigleAI/cavil-loop/pull/476 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6844158596 · #481 https://github.com/GigleAI/cavil-loop/pull/481 · #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6844505635 · #486 https://github.com/GigleAI/cavil-loop/pull/486#issuecomment-6844064238 · #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6844592421 · #498 https://github.com/GigleAI/cavil-loop/pull/498 · #517 https://github.com/GigleAI/cavil-loop/pull/517#issuecomment-6857417691 · #540 https://github.com/GigleAI/cavil-loop/pull/540#issuecomment-6885239882 · #564 https://github.com/GigleAI/cavil-loop/pull/564 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6939913461 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7035820301 · #596 https://github.com/GigleAI/cavil-loop/pull/596#issuecomment-7038869520 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7041009078 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7058189038 · #627 https://github.com/GigleAI/cavil-loop/pull/627#issuecomment-7055773874 · #635 https://github.com/GigleAI/cavil-loop/pull/635#issuecomment-7058140075 · #641 https://github.com/GigleAI/cavil-loop/pull/641#issuecomment-7058777361 · #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7072737410 · #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7070116123 · #659 https://github.com/GigleAI/cavil-loop/pull/659#issuecomment-7071797083 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075684161 · #772 https://github.com/GigleAI/cavil-loop/pull/772 · #792 https://github.com/GigleAI/cavil-loop/pull/792#issuecomment-7268775515 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7536677917 · #874 https://github.com/GigleAI/cavil-loop/pull/874#issuecomment-7691359502 · #879 https://github.com/GigleAI/cavil-loop/pull/879#issuecomment-7727693199

### L92
- 规则：设计超限或失败的备用路径时，逐项列出正常路径保住的用户内容，备用路径不得自动覆盖或丢弃任何一项；验收含该内容与备用条件同时出现、备用操作失败两种情形。
- 适用：方案里出现降级、改道、超长处理等备用流程时。
- 为什么：PR #902 方案第 2 版在地址过长时自动把正文写进剪贴板，顶掉了待贴的截图。
- 这样做是对的：修订版不自动写剪贴板，正文与截图由人分别点按钮复制，失败照实提示；#671 的停下提示备用路径两次漏掉暂缓事项，最终改为恢复时从停下前最后一次实际交付之后重读全部反馈，清单只作核对。
- Seen 4×: #902 https://github.com/GigleAI/cavil-loop/issues/899#issuecomment-7936793265 · #255 https://github.com/GigleAI/cavil-loop/issues/250#issuecomment-6708647553 · #308 https://github.com/GigleAI/cavil-loop/issues/304#issuecomment-6737796145 · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074157345

### L40
- 规则：多步外部副作用流程（如先推 tag 再建页面）判断「是否已完成」时，以最终产物为准，不以中间产物代替；测试必须含「前一步成功、后一步失败、全新环境重跑」的场景。
- 适用：定时或手动可重复触发的发布、迁移、同步类自动化。
- 为什么：PR #81 首版把「HEAD 已有 tag」当作「已发布」，建页面失败后重跑不补建，首版 50 条测试全绿。
- 这样做是对的：PR #81 返工后，以仓库 Release 列表判断是否已发布，只有 tag 没页面时沿用该 tag 补建，并配故障注入和多组负对照；#316 方案返工后先看本次要处理的标签有没有页面，回归走「首版已发布、第二版建页失败、重跑补页、再跑不动」全过程；#533 方案返工后发出重启不算完成，入口报出与磁盘相同的指纹才删重启记录，失败或结果不明按退避重试且有次数上限，用例覆盖报成功但进程没换新；#630 返工后「这一版发好」要求文件齐全且标签指向应有提交，发布后核对失败的同一状态连跑第二次仍失败且不清理旧版；#776 方案打回后把「草稿已交过」（只看 Windows 文件）与「已完整发出」（整版文件、提交与标签都对）分开判断，缺 Mac 文件、缺更新清单或状态读不出仍报错；#827 让假 gh 按先删后传模拟单个文件上传失败，断言交接文件原样保留、下一轮仍选中该草稿并发布完整。
- Seen 14×: #81 https://github.com/GigleAI/cavil-loop/pull/81#issuecomment-6356803540 · #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6705515369 · #316 https://github.com/GigleAI/cavil-loop/issues/309#issuecomment-6739244466 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8208588111 · #535 https://github.com/GigleAI/cavil-loop/issues/533#issuecomment-6875603707 · #571 https://github.com/GigleAI/cavil-loop/issues/569#issuecomment-6930663136 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7040985271 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7056092590 · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7060601338 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076525787 · #788 https://github.com/GigleAI/cavil-loop/issues/776#issuecomment-7248939817 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7480939154 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7536677917

### L204
- 规则：交出 PR 前只读正文折叠区外的内容，把实测次数、秒数、模拟实验、代码字段名和日志样例移进对应章节的折叠块。
- 适用：开 PR 或改写 PR 正文时。
- 为什么：首版正文开头表格摊着实测次数与模拟实验，代码复审因版式单独打回一轮。
- 这样做是对的：#292 返工后主表只留失败、原因和修法，证据并入测试证据折叠块，根因未证实与合并后待验两条限制留在外面。
- 并入：L224
- Seen 18×: #292 https://github.com/GigleAI/cavil-loop/pull/292#issuecomment-6735526993 · #303 https://github.com/GigleAI/cavil-loop/pull/303 · #317 https://github.com/GigleAI/cavil-loop/pull/317 · #318 https://github.com/GigleAI/cavil-loop/pull/318 · #326 https://github.com/GigleAI/cavil-loop/pull/326 · #330 https://github.com/GigleAI/cavil-loop/pull/330 · #353 https://github.com/GigleAI/cavil-loop/pull/353 · #365 https://github.com/GigleAI/cavil-loop/pull/365#issuecomment-6770014828 · #380 https://github.com/GigleAI/cavil-loop/pull/380 · #383 https://github.com/GigleAI/cavil-loop/pull/383 · #390 https://github.com/GigleAI/cavil-loop/pull/390 · #393 https://github.com/GigleAI/cavil-loop/pull/393 · #409 https://github.com/GigleAI/cavil-loop/pull/409 · #410 https://github.com/GigleAI/cavil-loop/pull/410#issuecomment-6814559633 · #414 https://github.com/GigleAI/cavil-loop/pull/414 · #417 https://github.com/GigleAI/cavil-loop/pull/417 · #944 https://github.com/GigleAI/cavil-loop/issues/941#issuecomment-8109114506 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225016651

### L224
- 规则：开 PR 或改写正文前，运行正文版式检查到输出 ok；再只读折叠区外的内容，把实测次数、秒数、代码字段名和日志样例移进折叠块，并确认有合并后待办标记、托管条目的限制与未验证范围写在总结段首个折叠块之前。
- 适用：worker 开 PR、改正文，以及代码复审读 PR 正文时。
- 为什么：限制写在总结段外，自动合并留言就没带上；首行、结论和待办标记不合版式，复审也未指出。
- 这样做是对的：总结段先写一句结论和未验证的平台范围，再放三个折叠块；无待办也写明无待办标记，检查通过后才发。#951 返工后把两项原因未明的测试失败补进总结段首个折叠块之前，并写明单独复跑通过不能断定与本改动无关。
- Seen 215×: #317 https://github.com/GigleAI/cavil-loop/pull/317 · #318 https://github.com/GigleAI/cavil-loop/pull/318 · #319 https://github.com/GigleAI/cavil-loop/pull/319 · #321 https://github.com/GigleAI/cavil-loop/pull/321 · #325 https://github.com/GigleAI/cavil-loop/pull/325 · #326 https://github.com/GigleAI/cavil-loop/pull/326 · #330 https://github.com/GigleAI/cavil-loop/pull/330 · #334 https://github.com/GigleAI/cavil-loop/pull/334 · #347 https://github.com/GigleAI/cavil-loop/pull/347 · #351 https://github.com/GigleAI/cavil-loop/pull/351 · #352 https://github.com/GigleAI/cavil-loop/pull/352 · #353 https://github.com/GigleAI/cavil-loop/pull/353 · #354 https://github.com/GigleAI/cavil-loop/pull/354 · #361 https://github.com/GigleAI/cavil-loop/pull/361 · #365 https://github.com/GigleAI/cavil-loop/pull/365 · #366 https://github.com/GigleAI/cavil-loop/issues/364#issuecomment-6771196494 · #367 https://github.com/GigleAI/cavil-loop/pull/367 · #370 https://github.com/GigleAI/cavil-loop/pull/370 · #371 https://github.com/GigleAI/cavil-loop/pull/371 · #375 https://github.com/GigleAI/cavil-loop/pull/375 · #380 https://github.com/GigleAI/cavil-loop/pull/380 · #383 https://github.com/GigleAI/cavil-loop/pull/383 · #384 https://github.com/GigleAI/cavil-loop/pull/384 · #385 https://github.com/GigleAI/cavil-loop/pull/385 · #389 https://github.com/GigleAI/cavil-loop/pull/389 · #390 https://github.com/GigleAI/cavil-loop/pull/390 · #392 https://github.com/GigleAI/cavil-loop/pull/392 · #393 https://github.com/GigleAI/cavil-loop/pull/393 · #400 https://github.com/GigleAI/cavil-loop/pull/400 · #402 https://github.com/GigleAI/cavil-loop/pull/402 · #406 https://github.com/GigleAI/cavil-loop/pull/406 · #407 https://github.com/GigleAI/cavil-loop/pull/407 · #408 https://github.com/GigleAI/cavil-loop/pull/408 · #409 https://github.com/GigleAI/cavil-loop/pull/409 · #410 https://github.com/GigleAI/cavil-loop/pull/410 · #412 https://github.com/GigleAI/cavil-loop/pull/412 · #414 https://github.com/GigleAI/cavil-loop/pull/414 · #415 https://github.com/GigleAI/cavil-loop/pull/415 · #417 https://github.com/GigleAI/cavil-loop/pull/417 · #419 https://github.com/GigleAI/cavil-loop/pull/419 · #944 https://github.com/GigleAI/cavil-loop/pull/944#issuecomment-8110776017 · #951 https://github.com/GigleAI/cavil-loop/pull/951#issuecomment-8174400964 · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8203187732 · #960 https://github.com/GigleAI/cavil-loop/pull/960#issuecomment-8208588111 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #964 https://github.com/GigleAI/cavil-loop/pull/964#issuecomment-8275969700 · #520 https://github.com/GigleAI/cavil-loop/pull/520 · #679 https://github.com/GigleAI/cavil-loop/pull/679 · #420 https://github.com/GigleAI/cavil-loop/pull/420 · #422 https://github.com/GigleAI/cavil-loop/pull/422 · #424 https://github.com/GigleAI/cavil-loop/pull/424 · #425 https://github.com/GigleAI/cavil-loop/pull/425 · #430 https://github.com/GigleAI/cavil-loop/pull/430 · #431 https://github.com/GigleAI/cavil-loop/pull/431 · #432 https://github.com/GigleAI/cavil-loop/pull/432 · #436 https://github.com/GigleAI/cavil-loop/pull/436 · #437 https://github.com/GigleAI/cavil-loop/pull/437 · #438 https://github.com/GigleAI/cavil-loop/pull/438 · #441 https://github.com/GigleAI/cavil-loop/pull/441 · #445 https://github.com/GigleAI/cavil-loop/pull/445 · #446 https://github.com/GigleAI/cavil-loop/pull/446#issuecomment-6824661674 · #452 https://github.com/GigleAI/cavil-loop/pull/452 · #454 https://github.com/GigleAI/cavil-loop/pull/454 · #456 https://github.com/GigleAI/cavil-loop/pull/456 · #458 https://github.com/GigleAI/cavil-loop/pull/458 · #459 https://github.com/GigleAI/cavil-loop/pull/459 · #470 https://github.com/GigleAI/cavil-loop/pull/470 · #476 https://github.com/GigleAI/cavil-loop/pull/476 · #478 https://github.com/GigleAI/cavil-loop/pull/478 · #479 https://github.com/GigleAI/cavil-loop/pull/479 · #480 https://github.com/GigleAI/cavil-loop/pull/480 · #481 https://github.com/GigleAI/cavil-loop/pull/481 · #484 https://github.com/GigleAI/cavil-loop/pull/484 · #485 https://github.com/GigleAI/cavil-loop/pull/485 · #486 https://github.com/GigleAI/cavil-loop/pull/486 · #493 https://github.com/GigleAI/cavil-loop/pull/493 · #497 https://github.com/GigleAI/cavil-loop/pull/497 · #498 https://github.com/GigleAI/cavil-loop/pull/498 · #500 https://github.com/GigleAI/cavil-loop/pull/500 · #501 https://github.com/GigleAI/cavil-loop/pull/501 · #504 https://github.com/GigleAI/cavil-loop/pull/504 · #506 https://github.com/GigleAI/cavil-loop/pull/506 · #508 https://github.com/GigleAI/cavil-loop/pull/508 · #510 https://github.com/GigleAI/cavil-loop/pull/510 · #512 https://github.com/GigleAI/cavil-loop/pull/512 · #517 https://github.com/GigleAI/cavil-loop/pull/517 · #519 https://github.com/GigleAI/cavil-loop/pull/519 · #524 https://github.com/GigleAI/cavil-loop/pull/524 · #528 https://github.com/GigleAI/cavil-loop/pull/528 · #531 https://github.com/GigleAI/cavil-loop/pull/531 · #532 https://github.com/GigleAI/cavil-loop/pull/532 · #535 https://github.com/GigleAI/cavil-loop/pull/535 · #537 https://github.com/GigleAI/cavil-loop/pull/537 · #540 https://github.com/GigleAI/cavil-loop/pull/540 · #542 https://github.com/GigleAI/cavil-loop/pull/542 · #544 https://github.com/GigleAI/cavil-loop/pull/544 · #546 https://github.com/GigleAI/cavil-loop/pull/546 · #547 https://github.com/GigleAI/cavil-loop/pull/547 · #549 https://github.com/GigleAI/cavil-loop/pull/549 · #553 https://github.com/GigleAI/cavil-loop/pull/553 · #557 https://github.com/GigleAI/cavil-loop/pull/557 · #561 https://github.com/GigleAI/cavil-loop/pull/561 · #563 https://github.com/GigleAI/cavil-loop/pull/563 · #564 https://github.com/GigleAI/cavil-loop/pull/564 · #565 https://github.com/GigleAI/cavil-loop/pull/565 · #567 https://github.com/GigleAI/cavil-loop/pull/567 · #568 https://github.com/GigleAI/cavil-loop/pull/568 · #570 https://github.com/GigleAI/cavil-loop/pull/570 · #571 https://github.com/GigleAI/cavil-loop/pull/571 · #573 https://github.com/GigleAI/cavil-loop/pull/573 · #579 https://github.com/GigleAI/cavil-loop/pull/579 · #580 https://github.com/GigleAI/cavil-loop/pull/580 · #581 https://github.com/GigleAI/cavil-loop/pull/581 · #583 https://github.com/GigleAI/cavil-loop/pull/583 · #585 https://github.com/GigleAI/cavil-loop/pull/585 · #592 https://github.com/GigleAI/cavil-loop/pull/592 · #594 https://github.com/GigleAI/cavil-loop/pull/594 · #595 https://github.com/GigleAI/cavil-loop/pull/595 · #596 https://github.com/GigleAI/cavil-loop/pull/596 · #597 https://github.com/GigleAI/cavil-loop/pull/597 · #603 https://github.com/GigleAI/cavil-loop/pull/603 · #604 https://github.com/GigleAI/cavil-loop/pull/604 · #605 https://github.com/GigleAI/cavil-loop/pull/605 · #612 https://github.com/GigleAI/cavil-loop/pull/612 · #618 https://github.com/GigleAI/cavil-loop/pull/618 · #625 https://github.com/GigleAI/cavil-loop/pull/625 · #626 https://github.com/GigleAI/cavil-loop/pull/626 · #627 https://github.com/GigleAI/cavil-loop/pull/627 · #629 https://github.com/GigleAI/cavil-loop/pull/629 · #630 https://github.com/GigleAI/cavil-loop/pull/630 · #635 https://github.com/GigleAI/cavil-loop/pull/635 · #637 https://github.com/GigleAI/cavil-loop/pull/637 · #638 https://github.com/GigleAI/cavil-loop/pull/638 · #639 https://github.com/GigleAI/cavil-loop/pull/639 · #640 https://github.com/GigleAI/cavil-loop/pull/640 · #641 https://github.com/GigleAI/cavil-loop/pull/641 · #645 https://github.com/GigleAI/cavil-loop/pull/645 · #652 https://github.com/GigleAI/cavil-loop/pull/652 · #657 https://github.com/GigleAI/cavil-loop/pull/657#issuecomment-7071301007 · #659 https://github.com/GigleAI/cavil-loop/pull/659 · #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7074719992 · #661 https://github.com/GigleAI/cavil-loop/pull/661 · #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7074037981 · #670 https://github.com/GigleAI/cavil-loop/pull/670 · #672 https://github.com/GigleAI/cavil-loop/pull/672 · #673 https://github.com/GigleAI/cavil-loop/pull/673 · #674 https://github.com/GigleAI/cavil-loop/pull/674 · #681 https://github.com/GigleAI/cavil-loop/pull/681 · #696 https://github.com/GigleAI/cavil-loop/pull/696 · #697 https://github.com/GigleAI/cavil-loop/issues/691#issuecomment-7151604962 · #707 https://github.com/GigleAI/cavil-loop/pull/707 · #709 https://github.com/GigleAI/cavil-loop/pull/709 · #714 https://github.com/GigleAI/cavil-loop/pull/714 · #716 https://github.com/GigleAI/cavil-loop/pull/716 · #717 https://github.com/GigleAI/cavil-loop/pull/717 · #720 https://github.com/GigleAI/cavil-loop/pull/720 · #727 https://github.com/GigleAI/cavil-loop/pull/727 · #729 https://github.com/GigleAI/cavil-loop/pull/729 · #734 https://github.com/GigleAI/cavil-loop/pull/734 · #742 https://github.com/GigleAI/cavil-loop/pull/742 · #745 https://github.com/GigleAI/cavil-loop/pull/745 · #748 https://github.com/GigleAI/cavil-loop/pull/748 · #751 https://github.com/GigleAI/cavil-loop/pull/751 · #754 https://github.com/GigleAI/cavil-loop/pull/754 · #756 https://github.com/GigleAI/cavil-loop/pull/756 · #757 https://github.com/GigleAI/cavil-loop/pull/757 · #761 https://github.com/GigleAI/cavil-loop/pull/761 · #766 https://github.com/GigleAI/cavil-loop/pull/766 · #769 https://github.com/GigleAI/cavil-loop/pull/769 · #770 https://github.com/GigleAI/cavil-loop/pull/770 · #771 https://github.com/GigleAI/cavil-loop/pull/771 · #772 https://github.com/GigleAI/cavil-loop/pull/772 · #775 https://github.com/GigleAI/cavil-loop/pull/775 · #781 https://github.com/GigleAI/cavil-loop/pull/781 · #782 https://github.com/GigleAI/cavil-loop/pull/782 · #788 https://github.com/GigleAI/cavil-loop/pull/788 · #789 https://github.com/GigleAI/cavil-loop/pull/789 · #790 https://github.com/GigleAI/cavil-loop/pull/790 · #792 https://github.com/GigleAI/cavil-loop/pull/792 · #797 https://github.com/GigleAI/cavil-loop/pull/797 · #803 https://github.com/GigleAI/cavil-loop/pull/803 · #805 https://github.com/GigleAI/cavil-loop/pull/805 · #809 https://github.com/GigleAI/cavil-loop/pull/809 · #810 https://github.com/GigleAI/cavil-loop/pull/810 · #814 https://github.com/GigleAI/cavil-loop/pull/814 · #816 https://github.com/GigleAI/cavil-loop/pull/816 · #817 https://github.com/GigleAI/cavil-loop/pull/817 · #818 https://github.com/GigleAI/cavil-loop/pull/818 · #819 https://github.com/GigleAI/cavil-loop/pull/819 · #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7427906312 · #825 https://github.com/GigleAI/cavil-loop/pull/825 · #827 https://github.com/GigleAI/cavil-loop/pull/827 · #828 https://github.com/GigleAI/cavil-loop/pull/828 · #831 https://github.com/GigleAI/cavil-loop/pull/831 · #833 https://github.com/GigleAI/cavil-loop/pull/833 · #835 https://github.com/GigleAI/cavil-loop/pull/835 · #843 https://github.com/GigleAI/cavil-loop/pull/843 · #844 https://github.com/GigleAI/cavil-loop/pull/844 · #848 https://github.com/GigleAI/cavil-loop/pull/848 · #852 https://github.com/GigleAI/cavil-loop/pull/852 · #853 https://github.com/GigleAI/cavil-loop/pull/853 · #855 https://github.com/GigleAI/cavil-loop/issues/849#issuecomment-7539250742 · #860 https://github.com/GigleAI/cavil-loop/pull/860 · #871 https://github.com/GigleAI/cavil-loop/pull/871 · #874 https://github.com/GigleAI/cavil-loop/pull/874 · #876 https://github.com/GigleAI/cavil-loop/pull/876 · #878 https://github.com/GigleAI/cavil-loop/pull/878 · #879 https://github.com/GigleAI/cavil-loop/pull/879 · #881 https://github.com/GigleAI/cavil-loop/pull/881 · #883 https://github.com/GigleAI/cavil-loop/pull/883 · #886 https://github.com/GigleAI/cavil-loop/pull/886 · #888 https://github.com/GigleAI/cavil-loop/pull/888 · #895 https://github.com/GigleAI/cavil-loop/pull/895 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8279999350 · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8308726840

### L216
- 规则：发评论前逐个核对 ⚠️：只留要人采取行动或会影响人判断的事项，普通配置说明去掉标识并收进折叠块。
- 适用：worker 或复审写方案、修订版和交人评论时。
- 为什么：无需人处理的说明标了警告，会分散人对真实限制的注意，方案因此被复审打回。
- 这样做是对的：修订版去掉「未配置出图地址」的标识并收进界面折叠块，外面的警告只留并发覆盖这一真实限制。
- 停用：工具自带的 worker 说明和复审清单都写了 ⚠️ 只标要人看的事。
- Seen 11×: #307 https://github.com/GigleAI/cavil-loop/issues/299#issuecomment-6737321628 · #308 https://github.com/GigleAI/cavil-loop/issues/304#issuecomment-6737670628 · #325 https://github.com/GigleAI/cavil-loop/issues/322#issuecomment-6754699912 · #330 https://github.com/GigleAI/cavil-loop/issues/324#issuecomment-6755120527 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6818293662 · #537 https://github.com/GigleAI/cavil-loop/pull/537 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054610464 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069145731 · #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070729435 · #759 https://github.com/GigleAI/cavil-loop/issues/758#issuecomment-7239344045 · #814 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7391911445

### L206
- 规则：方案复审结论里点名要在实现阶段验证的场景，开 PR 前逐项实测并写进交付；没测的单列原因。
- 适用：方案复审通过、且结论列了实现阶段待核对场景的实现任务。
- 为什么：点名的多提示条场景没有测就开了 PR，代码复审正是在该场景打回。
- 这样做是对的：返工后在真实窗口让三条提示同时出现并缩小窗口，断言下一仓库标题仍在可见区。#946 返工后把同一组例外写进查方案与查代码两条复审判据，从真实派工写出的复审说明里取判据所在行逐行断言，换回旧判据时点名的两项变红。#951 正文用一张表逐项给出点名场景的结果，没单独拦下的时刻和没跑的引擎范围照实写明。
- 并入：L116
- Seen 9×: #300 https://github.com/GigleAI/cavil-loop/pull/300#issuecomment-6737545508 · #325 https://github.com/GigleAI/cavil-loop/pull/325#issuecomment-6755142027 · #334 https://github.com/GigleAI/cavil-loop/pull/334#issuecomment-6757430531 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6810893686 · #361 https://github.com/GigleAI/cavil-loop/pull/361#issuecomment-6768191780 · #375 https://github.com/GigleAI/cavil-loop/pull/375#issuecomment-6796686588 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 · #946 https://github.com/GigleAI/cavil-loop/pull/946#issuecomment-8111781788 · #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8203187732

### L197
- 规则：回应人的评论发出前，核对引用块带「@账号 说」和原评论链接。
- 适用：修订方案或回复人的评论、且引用人的原话时。
- 为什么：只引原话不标账号和链接，读者查不到出处，方案被复审打回。
- 这样做是对的：#280 对应的方案修订版补上账号与原评论链接，两段原话完整保留。
- 停用：工具自带的 worker 说明和复审清单都写了回应人时先引用原话、带账号和链接。
- Seen 5×: #280 https://github.com/GigleAI/cavil-loop/issues/234#issuecomment-6731213750 · #290 https://github.com/GigleAI/cavil-loop/issues/289#issuecomment-6733536820 · #354 https://github.com/GigleAI/cavil-loop/issues/339#issuecomment-6764965304 · #407 https://github.com/GigleAI/cavil-loop/issues/403#issuecomment-6813406924 · #512 https://github.com/GigleAI/cavil-loop/issues/511#issuecomment-6850035767

### L136
- 规则：写方案前把 issue 正文与全部人工评论的诉求逐项列清，每项写明行为、验收与交付去向；未经人确认不得把其中任何一项划进「不做」后仍关闭整个 issue。
- 适用：issue 含多项诉求或其后有人工补充时写方案。
- 为什么：首版方案只做后续评论提到的图片显示，把正文 9 项划出范围仍准备关闭整个 issue，被复审打回。
- 这样做是对的：修订版把正文 9 项与两条补充逐条对到交付项和验收标准，实现后按同一清单核对。
- Seen 7×: #220 https://github.com/GigleAI/cavil-loop/issues/205#issuecomment-6698348568 · #278 https://github.com/GigleAI/cavil-loop/issues/275#issuecomment-6730467655 · #361 https://github.com/GigleAI/cavil-loop/issues/357#issuecomment-6767244880 · #960 https://github.com/GigleAI/cavil-loop/issues/957#issuecomment-8206410764 · #679 https://github.com/GigleAI/cavil-loop/issues/676#issuecomment-7086306088 · #519 https://github.com/GigleAI/cavil-loop/issues/514#issuecomment-6853543293 · #596 https://github.com/GigleAI/cavil-loop/issues/591#issuecomment-7034376728

### L148
- 规则：部分成功后可重复补做时，按目标持久保存未完成事项，每次只更新实际处理过的目标，不以「本次没有新错误」清掉旧失败；测试连续补做两次，第二次只处理另一个目标。
- 适用：一次操作涉及多个目标或多个步骤，且提供重试、补做入口时。
- 为什么：单次补做的组合测试全绿，第二次补做仍把上一次的失败提示删掉，人以为已全部完成。
- 这样做是对的：PR#240 返工后建好与补做都写同一份按目标的未完成清单，提示从清单生成，清单清空或人点关闭才收起；#249 返工后标签缺失与看板未完成分开保存，首次显示与补加看板共用同一合并函数，用两类失败同时发生的用例断言补加看板后标签缺失提示仍在；#361 返工后补救失败记到各看板、整条颜色从所有尚存部分汇总，两个入口交叉的组合各有用例，并对照从未补救过的部分仍保持原色。
- Seen 5×: #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6705241839 · #249 https://github.com/GigleAI/cavil-loop/pull/249#issuecomment-6708610303 · #361 https://github.com/GigleAI/cavil-loop/pull/361#issuecomment-6768191780 · #960 https://github.com/GigleAI/cavil-loop/issues/957#issuecomment-8206410764 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6932837007

### L91
- 规则：会改变对外写入时机、提前公开内容，或超出原需求的可见变化（新增样式、状态或扩大某状态含义），不能靠「不勾就按默认项」放行：改用不需要该改变的做法，或停下等人明确选择。
- 适用：托管或带默认项的方案给选择题定默认值时。
- 为什么：PR #902 方案首版默认先建 issue 再打开网页贴图，人放弃提交时 issue 也已公开存在，被方案复审打回。
- 这样做是对的：修订版保留原提交时机，网页提交后再补空字段，需求照做且不需要人拍板；#290 方案返工后把默认开提示 issue 改成须人勾选、拍板前不写代码，人勾选后才开发；#551 默认开启会让旧项目走到有已知缺陷的流程，复审打回默认项后改成不勾就停下的题，并用真实例子列出过渡风险，人选定后才实现；#591 改两处界面还是一处读原话判断不出，打回后取消范围题的默认项、交维护者勾选后才开工；#859 对应方案打回后把默认到另一个仓库开单派工改为默认不动、合并后交维护者决定，人明确回复后才开单。
- Seen 13×: #902 https://github.com/GigleAI/cavil-loop/issues/899#issuecomment-7936793265 · #290 https://github.com/GigleAI/cavil-loop/issues/289#issuecomment-6733536820 · #365 https://github.com/GigleAI/cavil-loop/issues/359#issuecomment-6768143609 · #422 https://github.com/GigleAI/cavil-loop/issues/416#issuecomment-6816116872 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6911720908 · #596 https://github.com/GigleAI/cavil-loop/issues/591#issuecomment-7034376728 · #630 https://github.com/GigleAI/cavil-loop/issues/628#issuecomment-7055936232 · #638 https://github.com/GigleAI/cavil-loop/issues/633#issuecomment-7057686301 · #673 https://github.com/GigleAI/cavil-loop/issues/665#issuecomment-7074457720 · #729 https://github.com/GigleAI/cavil-loop/issues/728#issuecomment-7184399788 · #756 https://github.com/GigleAI/cavil-loop/issues/752#issuecomment-7236880504 · #860 https://github.com/GigleAI/cavil-loop/issues/859#issuecomment-7514569602 · #888 https://github.com/GigleAI/cavil-loop/issues/887#issuecomment-7826592459

### L246
- 规则：超出原需求的可见变化（新增样式、状态或扩大某状态含义）不设「不勾即执行」的默认项：收回到原需求内，或做成不勾不做的题交人。
- 适用：托管或带默认项的方案，想顺带改变需求没写的界面行为时。
- 为什么：默认项会让扩大的范围不经人选择就实施，方案因此被复审打回。
- 这样做是对的：修订版撤回新增颜色和扩大红色含义两项，按原定义归类，未覆盖的状态保持原色并列为已知限制。
- 并入：L91
- Seen 3×: #361 https://github.com/GigleAI/cavil-loop/issues/357#issuecomment-6767118449 · #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6782831388 · #371 https://github.com/GigleAI/cavil-loop/issues/368#issuecomment-6783001668

### L47
- 规则：测试里「改动前的旧版本」基准要取固定提交或「首次引入该文件的提交」的上一版，不取随主干移动的引用；每次模板或脚本合并后，复跑所有用到主干基准的对拍。
- 适用：新旧实现对拍、问题重现类测试。
- 为什么：PR #115、#623 出过基准取错或过滤不齐：只改模板文字就红、合并后「问题重现」恒红。
- 这样做是对的：PR #134 把 6 条不变红的负对照基准固定到 #106 合并前的提交后变红。PR #105 交付前自查改用旧代码拼本版模板。#430 合入主干后，三组复现历史故障的对拍因分叉点已含修复而变红，改固定到修复合入前的提交后 5 组对拍全部运行通过，其余兼容性对拍仍用分叉点。#437 自动检查变红后读失败日志定位到三条以分叉点充当修复前版本的检查，固定到修复前提交并与主干的同一修复收成一份，复审独立核对日志与文件无差异。#657 合入主干后，拿合并基点当旧版审查标准的用例因新条目已进主干而在 CI 试合并上变红，改为从当前文件删去新增行构造旧版并断言两份只差那一行，复审复跑通过。#766 旧格式记录用改动前固定提交的真实写入函数生成，同一批内容新旧各写一遍只差标题一行，复审复跑该测试通过。#771 标题再次改字时两种旧写法各用对应固定提交的真实写入函数生成，再走当前真实写入入口追加，复审在同一提交复跑通过。#805 交付对照用 `HEAD` 取改前版本，提交后取到的是修复版，返工改为按提交号取版本，并在打临时差异后核对文件确实变了（在子目录里 `git apply` 会静默跳过且退出 0，为 worker 自报）。
- Seen 6×: #115 https://github.com/GigleAI/cavil-loop/pull/115 · #623 https://github.com/GigleAI/cavil-loop/pull/623#issuecomment-7056728022 · #392 https://github.com/GigleAI/cavil-loop/pull/392#issuecomment-6812833454 · #437 https://github.com/GigleAI/cavil-loop/pull/437#issuecomment-6820788130 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7052218906 · #805 https://github.com/GigleAI/cavil-loop/pull/805#issuecomment-7378024167

### L269
- 规则：方案送审前，按正文写的判断规则逐条推演验收例子，任一结果与验收不符就先改到一致；验收写「改动前后不变」时，写明是哪一段输出、哪个开关状态，并核对它与本次其他改动不矛盾。
- 适用：方案同时写判断规则和行为验收例子，或用「前后不变」、新旧对拍作验收标准时。
- 为什么：规则与验收互相矛盾时，实现无法同时满足，方案会被打回。
- 这样做是对的：返工后改为指派优先、无人负责才看订阅，并把仍订阅但改派与关系全部消失分成两条验收；#410 方案返工后按现有去重算法列出五种当前迭代情况各自应显示的文字并逐一验收；#953 方案写明新超时规则与既有「无关偶发失败」的分界，用三个超时例子逐个给出走向，方案复审首轮通过（按文字推演，未派真实 agent 试）；#495 方案返工后删掉在实现 PR 上追加 README 提交的验收步骤（按累计改动判断仍会全跑），改在临时真实仓库里以新实现为主干、分支只改 README 来验证挑选路径；#530 方案返工后把「被拒时脚本零调用」拆成读、写分别计数：格式不合法读写均 0 次，只读项读 1 次写 0 次，合法保存读写各 1 次作对照；#582 方案打回后分开存手动宽度与旧值、写明窄窗口下各限制的优先级，并给出设置读取表和窗口宽度对照表，实现用单元测试逐行核对；#746 方案打回后主例写明先取消两个默认勾选才只剩所选的人，验收分别覆盖只看别人与保留自己得到并集两种情形。
- Seen 56×: #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6791773195 · #390 https://github.com/GigleAI/cavil-loop/issues/344#issuecomment-6783179566 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6782982195 · #408 https://github.com/GigleAI/cavil-loop/issues/404#issuecomment-6813371932 · #955 https://github.com/GigleAI/cavil-loop/issues/954#issuecomment-8198291780 · #958 https://github.com/GigleAI/cavil-loop/issues/956#issuecomment-8205344103 · #960 https://github.com/GigleAI/cavil-loop/issues/957#issuecomment-8206410764 · #961 https://github.com/GigleAI/cavil-loop/issues/959#issuecomment-8206695109 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6818408916 · #445 https://github.com/GigleAI/cavil-loop/issues/442#issuecomment-6823841643 · #493 https://github.com/GigleAI/cavil-loop/issues/469#issuecomment-6841929262 · #504 https://github.com/GigleAI/cavil-loop/issues/495#issuecomment-6844504687 · #532 https://github.com/GigleAI/cavil-loop/issues/530#issuecomment-6871144073 · #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888298833 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6902824998 · #567 https://github.com/GigleAI/cavil-loop/issues/566#issuecomment-6918539049 · #571 https://github.com/GigleAI/cavil-loop/issues/569#issuecomment-6930798059 · #583 https://github.com/GigleAI/cavil-loop/issues/582#issuecomment-6961522105 · #597 https://github.com/GigleAI/cavil-loop/issues/593#issuecomment-7034734892 · #605 https://github.com/GigleAI/cavil-loop/issues/602#issuecomment-7039989828 · #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7039340682 · #612 https://github.com/GigleAI/cavil-loop/issues/606#issuecomment-7041989825 · #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7053390972 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7054662643 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054720247 · #630 https://github.com/GigleAI/cavil-loop/issues/628#issuecomment-7055936232 · #639 https://github.com/GigleAI/cavil-loop/issues/614#issuecomment-7055067346 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069712362 · #652 https://github.com/GigleAI/cavil-loop/issues/646#issuecomment-7069765660 · #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070729435 · #659 https://github.com/GigleAI/cavil-loop/issues/653#issuecomment-7071025445 · #664 https://github.com/GigleAI/cavil-loop/issues/662#issuecomment-7072056030 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7070137243 · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7071757380 · #672 https://github.com/GigleAI/cavil-loop/issues/669#issuecomment-7073925059 · #674 https://github.com/GigleAI/cavil-loop/issues/656#issuecomment-7072951129 · #677 https://github.com/GigleAI/cavil-loop/issues/675#issuecomment-7083003944 · #709 https://github.com/GigleAI/cavil-loop/issues/708#issuecomment-7176912896 · #734 https://github.com/GigleAI/cavil-loop/issues/731#issuecomment-7191838329 · #735 https://github.com/GigleAI/cavil-loop/issues/733#issuecomment-7192514483 · #748 https://github.com/GigleAI/cavil-loop/issues/746#issuecomment-7230079201 · #770 https://github.com/GigleAI/cavil-loop/issues/768#issuecomment-7247392309 · #803 https://github.com/GigleAI/cavil-loop/issues/802#issuecomment-7345129708 · #814 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7391911445 · #817 https://github.com/GigleAI/cavil-loop/issues/811#issuecomment-7390845728 · #825 https://github.com/GigleAI/cavil-loop/issues/824#issuecomment-7408970498 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7481836764 · #844 https://github.com/GigleAI/cavil-loop/issues/840#issuecomment-7498315372 · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500357272 · #855 https://github.com/GigleAI/cavil-loop/issues/849#issuecomment-7504432121 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7539751465 · #871 https://github.com/GigleAI/cavil-loop/pull/871#issuecomment-7665930981 · #888 https://github.com/GigleAI/cavil-loop/issues/887#issuecomment-7826592459 · #966 https://github.com/GigleAI/cavil-loop/issues/938#issuecomment-8090684567

### L155
- 规则：方案改变某个状态的产生时机或自动性时，列出读取该状态的全部消费者，逐个写明新行为和人要多做的步骤。
- 适用：方案改动 issue / PR 的关闭、标签等状态流转时。
- 为什么：改成合并后不自动关闭 issue 后，等前置的后续工作会一直卡住，引出多版返工。
- 这样做是对的：第 5 版起把「等前置」纳入设计，最终将是否等人关闭作为勾选题交人选定。
- Seen 4×: #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704754288 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6768070305 · #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6810934168 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7479895837

### L57
- 规则：组合表或对拍测试里的预期值，按规则推导，不按现行实现的输出改写；改预期时写明依据。
- 适用：为多入口、多输入组合写表驱动对拍测试时。
- 为什么：PR #132 的组合表把\"接手且 PR 没标签\"一行的预期强改为不接手，等于把错误行为固定成了预期，默认回归全绿仍放过了缺陷；PR #174 的界面测试把草稿 PR 的卡片颜色预期写成绿色，与「配色与 GitHub 一致」的要求相反，测试全绿也不能证明符合需求。
- 这样做是对的：PR #174 返工后把该行预期改为灰色，并注明按 GitHub 规则推导、不照实现抄；#480 中文预期照改后输出写而漏掉丢失的前缀，返工改回改造前原文并由测试逐字核对；#641 新连线使两处既有计数从 1 项变 2 项，正文按关联关系和阻塞路径写明依据后才改预期，并补连线与徽标断言；#855 维护者选定资料不全先重试后，返工逐处列出依赖旧规则的 3 处既有断言，写明依据后改为读不全、零写入；#869 时间解析共享样例的预期值用 Python `datetime` 独立算出，daemon 与客户端两份实现对同一份预期核对。
- Seen 9×: #132 https://github.com/GigleAI/cavil-loop/pull/132#issuecomment-6619558657 · #174 https://github.com/GigleAI/cavil-loop/pull/174#issuecomment-6677855164 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6813119313 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6842465255 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6844441005 · #497 https://github.com/GigleAI/cavil-loop/pull/497#issuecomment-6844466063 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7041491292 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7195607263 · #874 https://github.com/GigleAI/cavil-loop/pull/874#issuecomment-7690807131

### L267
- 规则：读本机记录决定放行、停止或删除时，读取结果区分「文件已不在」「字段齐全」「读不到或缺字段」，逐字段定必备与可空，缺行不当空值。
- 适用：脚本或服务凭持久记录做放行类或有破坏性后果的判断时。
- 为什么：记录读不到或缺归属字段被当成空值，出过两套测试重叠、工作树被删而测试仍在跑。
- 这样做是对的：#384 返工后十个字段逐个定规矩，写入方用同一读取函数回读，坏记录拦住清理，恢复后清理成功。#948 返工后只有向上第一个看得见的上级是目录且进得去，才认定记录目录不存在；多层父目录各挡一次，断言报列不出、恢复后记录与次序原样。
- 并入：L36
- Seen 7×: #384 https://github.com/GigleAI/cavil-loop/pull/384#issuecomment-6811614479 · #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6812119199 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6813319456 · #948 https://github.com/GigleAI/cavil-loop/pull/948#issuecomment-8115350023 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543164535 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8289136478

### L273
- 规则：交付和下复审结论前，读 PR 最新提交的自动检查结果并写明；红的查到具体失败用例，未出结果照实写，不以本机全绿代替。
- 适用：项目有远端自动检查，worker 交付或代码复审放行时。
- 为什么：本机测试受环境影响显示全绿，前三个提交的 CI 一直是红的，多轮交付没有发现。
- 这样做是对的：查明红灯后在不继承会话变量的环境复跑，终审另读取最新提交各分片日志再放行；#393 终审读到最新提交的 4 个分片与汇总均成功后才放行，并写明通过数只统计本地回归；#953 开 PR 时与代码复审时自动检查未出结果，两处都照实写明，不以本机全绿代替，合并留言记录检查全部通过。
- Seen 64×: #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6812421686 · #392 https://github.com/GigleAI/cavil-loop/pull/392#issuecomment-6812280354 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6814274263 · #406 https://github.com/GigleAI/cavil-loop/pull/406#issuecomment-6814224035 · #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6815111949 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6816389672 · #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6815730119 · #417 https://github.com/GigleAI/cavil-loop/pull/417#issuecomment-6816391431 · #520 https://github.com/GigleAI/cavil-loop/pull/520#issuecomment-6858168186 · #420 https://github.com/GigleAI/cavil-loop/pull/420#issuecomment-6816386314 · #422 https://github.com/GigleAI/cavil-loop/issues/416#issuecomment-6817514200 · #424 https://github.com/GigleAI/cavil-loop/pull/424#issuecomment-6817315984 · #425 https://github.com/GigleAI/cavil-loop/pull/425#issuecomment-6817561091 · #432 https://github.com/GigleAI/cavil-loop/pull/432#issuecomment-6819670463 · #437 https://github.com/GigleAI/cavil-loop/pull/437#issuecomment-6820488533 · #438 https://github.com/GigleAI/cavil-loop/pull/438#issuecomment-6820112542 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6826743670 · #452 https://github.com/GigleAI/cavil-loop/pull/452#issuecomment-6838434860 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6845900387 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6844578357 · #481 https://github.com/GigleAI/cavil-loop/pull/481#issuecomment-6842792076 · #497 https://github.com/GigleAI/cavil-loop/pull/497#issuecomment-6846120697 · #498 https://github.com/GigleAI/cavil-loop/pull/498#issuecomment-6845065353 · #506 https://github.com/GigleAI/cavil-loop/pull/506#issuecomment-6848868628 · #508 https://github.com/GigleAI/cavil-loop/pull/508#issuecomment-6846654997 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6852426802 · #512 https://github.com/GigleAI/cavil-loop/pull/512#issuecomment-6850399630 · #519 https://github.com/GigleAI/cavil-loop/pull/519#issuecomment-6866550035 · #521 https://github.com/GigleAI/cavil-loop/pull/521#issuecomment-6877308197 · #528 https://github.com/GigleAI/cavil-loop/pull/528#issuecomment-6870739896 · #531 https://github.com/GigleAI/cavil-loop/pull/531#issuecomment-6875615980 · #535 https://github.com/GigleAI/cavil-loop/pull/535#issuecomment-6876327089 · #544 https://github.com/GigleAI/cavil-loop/pull/544#issuecomment-6887571278 · #547 https://github.com/GigleAI/cavil-loop/pull/547#issuecomment-6889627228 · #557 https://github.com/GigleAI/cavil-loop/pull/557#issuecomment-6912382591 · #561 https://github.com/GigleAI/cavil-loop/pull/561#issuecomment-6918028498 · #563 https://github.com/GigleAI/cavil-loop/pull/563#issuecomment-6917560807 · #564 https://github.com/GigleAI/cavil-loop/pull/564#issuecomment-6917770290 · #567 https://github.com/GigleAI/cavil-loop/pull/567#issuecomment-6918809674 · #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6930762028 · #573 https://github.com/GigleAI/cavil-loop/pull/573#issuecomment-6940603957 · #580 https://github.com/GigleAI/cavil-loop/pull/580#issuecomment-6954144980 · #583 https://github.com/GigleAI/cavil-loop/pull/583#issuecomment-6962757169 · #585 https://github.com/GigleAI/cavil-loop/pull/585 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7036186735 · #594 https://github.com/GigleAI/cavil-loop/pull/594#issuecomment-7037100178 · #596 https://github.com/GigleAI/cavil-loop/pull/596#issuecomment-7039615551 · #597 https://github.com/GigleAI/cavil-loop/pull/597#issuecomment-7039028048 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7052218906 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7057432407 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7057795681 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7059413785 · #670 https://github.com/GigleAI/cavil-loop/pull/670 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075684161 · #697 https://github.com/GigleAI/cavil-loop/pull/697#issuecomment-7151520031 · #710 https://github.com/GigleAI/cavil-loop/pull/710#issuecomment-7178990889 · #714 https://github.com/GigleAI/cavil-loop/pull/714 · #716 https://github.com/GigleAI/cavil-loop/pull/716#issuecomment-7179116693 · #748 https://github.com/GigleAI/cavil-loop/pull/748 · #761 https://github.com/GigleAI/cavil-loop/pull/761#issuecomment-7246162471 · #770 https://github.com/GigleAI/cavil-loop/pull/770 · #775 https://github.com/GigleAI/cavil-loop/pull/775#issuecomment-7248408297 · #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7506615017 · #848 https://github.com/GigleAI/cavil-loop/pull/848#issuecomment-7504759520

### L153
- 规则：方案验收写「改动前后不变」时，限定到具体输出片段和开关分支，并逐条核对它与本次其他改动不矛盾。
- 适用：方案用新旧对拍或逐字节相同作验收标准时。
- 为什么：首版要求完整提示词逐字节不变，而本次正要往提示词里加规则，验收无法同时满足，被方案复审打回。
- 这样做是对的：#238 修订版只要求交接段在关闭分支逐字节相同，其余入口按新增规则断言内容；#383 的方案改为写了配置才走新逻辑，逐字节对拍限定到没配与写空两种状态。
- 并入：L269
- Seen 3×: #242 https://github.com/GigleAI/cavil-loop/issues/238#issuecomment-6704612221 · #383 https://github.com/GigleAI/cavil-loop/issues/337#issuecomment-6783069566 · #409 https://github.com/GigleAI/cavil-loop/issues/391#issuecomment-6812121968

### L179
- 规则：方案或交人评论写收益（不增加额度、几分钟内生效等）时，同处写明成立条件，并用自己列出的代价路径反查标题、开头、对比表和选项有没有写成无条件。
- 适用：方案、修订版和交人评论里承诺成本或时效收益时。
- 为什么：首版方案写「额度不增加」，同一方案又承认无关变化会多跑一整轮，被方案复审打回。
- 这样做是对的：修订版统一写成只有返回 304 时不占主调用额度，并单列别处有变化时的额外调用；#547 复审指出后，托管总结、中英文指南和界面提示一起改成分列 304、200 与每轮计数查询的同一口径；#618 复审指出首页把并行写成无条件后，中英 README 两处写明有空闲名额才并行、满额排队、模板默认一次一个；#755 方案打回后把「点击起最多 2 分钟」改为只限读 GitHub，续登录与保存不计时，并补上一轮正在保存、到期后保存很慢的验收；#868 方案打回后把「到点后最多约 5 分钟」改为到点且前置完成后的下一次成功检查放行，写明间隔可配置，首次发现、停机或读取失败会更晚。
- Seen 19×: #264 https://github.com/GigleAI/cavil-loop/issues/252#issuecomment-6714356926 · #272 https://github.com/GigleAI/cavil-loop/issues/261#issuecomment-6715775911 · #409 https://github.com/GigleAI/cavil-loop/issues/391#issuecomment-6812705364 · #944 https://github.com/GigleAI/cavil-loop/pull/944#issuecomment-8110776017 · #948 https://github.com/GigleAI/cavil-loop/issues/947#issuecomment-8113046425 · #961 https://github.com/GigleAI/cavil-loop/issues/959#issuecomment-8206695109 · #441 https://github.com/GigleAI/cavil-loop/issues/434#issuecomment-6820065684 · #547 https://github.com/GigleAI/cavil-loop/pull/547#issuecomment-6889528712 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7042439129 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7053022303 · #618 https://github.com/GigleAI/cavil-loop/pull/618#issuecomment-7053340228 · #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7052113689 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7054985468 · #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7071050098 · #757 https://github.com/GigleAI/cavil-loop/issues/755#issuecomment-7237046792 · #803 https://github.com/GigleAI/cavil-loop/issues/802#issuecomment-7345129708 · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459 · #869 https://github.com/GigleAI/cavil-loop/issues/868#issuecomment-7664263996 · #966 https://github.com/GigleAI/cavil-loop/issues/938#issuecomment-8090684567

### L243
- 规则：多次对外写入组成的一步，首次写入前持久记下「已开始」并占用次数预算；下一轮见遗留标记按结果不明处理，不让半成品进入普通队列。
- 适用：daemon 自动做评论、翻标签、结束会话等多步动作时。
- 为什么：进程在两次写入之间被杀，遗留的派工标签被当成正常派工，重派上限被绕过。
- 这样做是对的：#354 返工后先记开始标记与重派次数，在假 GitHub 的标签生效钩子里杀真实轮询进程，下一轮停住、零派工，并配不中断的对照；#857 发交回评论前先写「标签待改」记录、写不进就不发，在发评论那一刻拷下本机状态模拟进程被杀，重启后只补标签、评论仍 1 条；#865 把请求次数、在途记号和结果存进随整次交接长期保留的记录，后续收尾失败或进程退出后重来先读它，不再重复发请求；#970 撤回标签的补偿被实测绕过后，改为停用旧对话前先写本机未完成记录、记不下不动手，之后每次写前核对，起会话前才删，用例覆盖中途暂停时不起会话、记录保留、解除后接着做完。
- Seen 8×: #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6820711444 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6810952335 · #409 https://github.com/GigleAI/cavil-loop/issues/391#issuecomment-6812705364 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7054534638 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7514008182 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7539751465 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8289136478 · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8309227200

### L236
- 规则：硬规则核对表里有适用却无法做到的项时，当轮带处理选项交人，不送复审。
- 适用：worker 交付时发现某项强制验证受平台或权限限制做不到。
- 为什么：明知未做到仍送审，复审只能原样打回，人也被告知无需动手。
- 这样做是对的：返工后写明阻塞未解除、不再送复审，并给出补验、标注未验证、缩小交付三个选项；#414 代码复审第 2 轮后不再自行定为合并后验，带合并前验与先合并后验两个选项和逐步验收步骤交人。
- 停用：worker 说明要求做不到的硬规则交人，复审按不通过处理。
- Seen 7×: #347 https://github.com/GigleAI/cavil-loop/issues/338#issuecomment-6763419891 · #370 https://github.com/GigleAI/cavil-loop/pull/370 · #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815930001 · #470 https://github.com/GigleAI/cavil-loop/pull/470#issuecomment-6841559140 · #581 https://github.com/GigleAI/cavil-loop/pull/581#issuecomment-6960955519 · #735 https://github.com/GigleAI/cavil-loop/pull/735#issuecomment-7196070083 · #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7293692214

### L259
- 规则：回应人的评论（含首版方案）发出前，核对标题前引用了本轮每条人工评论
- 适用：派工前或两轮之间有人工补充要求时。
- 为什么：首版方案回应了两条人工补充却没有引用原话，复审要求补上。
- 这样做是对的：修订版在开头按顺序引用两条原话并附原评论链接。
- 停用：工具自带的 worker 说明和复审清单都写了回应人时先引用原话。
- Seen 18×: #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6782831388 · #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6811013735 · #414 https://github.com/GigleAI/cavil-loop/issues/401#issuecomment-6813648348 · #422 https://github.com/GigleAI/cavil-loop/issues/416#issuecomment-6816116872 · #436 https://github.com/GigleAI/cavil-loop/pull/436#issuecomment-6819933936 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6825599386 · #454 https://github.com/GigleAI/cavil-loop/issues/447#issuecomment-6837020387 · #485 https://github.com/GigleAI/cavil-loop/issues/475#issuecomment-6842427083 · #500 https://github.com/GigleAI/cavil-loop/issues/464#issuecomment-6841203605 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7040824481 · #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7039641852 · #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070764035 · #734 https://github.com/GigleAI/cavil-loop/issues/731#issuecomment-7191838329 · #771 https://github.com/GigleAI/cavil-loop/issues/764#issuecomment-7247562793 · #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7293692214 · #819 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7393699710 · #828 https://github.com/GigleAI/cavil-loop/issues/826#issuecomment-7426028205 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7496576457

### L270
- 规则：改既有界面的方案，改前图用运行中应用的真实截图并标出改动位置；取不到就写明阻塞交人，静态原型不能充当改前图。
- 适用：会改变既有界面外观的方案与修订版。
- 为什么：静态原型不能证明当前界面的样子，方案复审会打回。
- 这样做是对的：修订版换成测试环境真实窗口截图并框出改动区域，改后图明确标为设计稿；#746 方案打回后改用界面测试里接假 GitHub 的真实窗口截图加红框，改后设计稿叠在同一张截图上，下一轮复审通过。
- 停用：工具自带的 worker 说明和复审清单都写了改前图用真实截图。
- Seen 20×: #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6791773195 · #414 https://github.com/GigleAI/cavil-loop/issues/401#issuecomment-6813648348 · #419 https://github.com/GigleAI/cavil-loop/issues/413#issuecomment-6815353087 · #425 https://github.com/GigleAI/cavil-loop/issues/418#issuecomment-6816379587 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6819289084 · #500 https://github.com/GigleAI/cavil-loop/issues/464#issuecomment-6841203605 · #508 https://github.com/GigleAI/cavil-loop/issues/502#issuecomment-6845205923 · #528 https://github.com/GigleAI/cavil-loop/issues/526#issuecomment-6870242678 · #532 https://github.com/GigleAI/cavil-loop/issues/530#issuecomment-6871144073 · #549 https://github.com/GigleAI/cavil-loop/issues/548#issuecomment-6892233138 · #567 https://github.com/GigleAI/cavil-loop/issues/566#issuecomment-6918439147 · #571 https://github.com/GigleAI/cavil-loop/issues/569#issuecomment-6930663136 · #640 https://github.com/GigleAI/cavil-loop/issues/634#issuecomment-7057953343 · #641 https://github.com/GigleAI/cavil-loop/issues/636#issuecomment-7058013319 · #696 https://github.com/GigleAI/cavil-loop/issues/688#issuecomment-7150005044 · #748 https://github.com/GigleAI/cavil-loop/issues/746#issuecomment-7230079201 · #766 https://github.com/GigleAI/cavil-loop/issues/764#issuecomment-7246984308 · #775 https://github.com/GigleAI/cavil-loop/issues/773#issuecomment-7248028999 · #853 https://github.com/GigleAI/cavil-loop/issues/851#issuecomment-7504611717 · #883 https://github.com/GigleAI/cavil-loop/issues/882#issuecomment-7731497108

### L297
- 规则：方案评论发出前，把设计取舍收进折叠块，折叠区外只留要人拍板或注意的事。
- 适用：worker 发方案或修订版评论时。
- 为什么：取舍摊在可见区，人难以分辨哪些需要处理，方案复审打回。
- 这样做是对的：修订版把取舍收进核心思路折叠块，外面只留真实限制。
- Seen 41×: #408 https://github.com/GigleAI/cavil-loop/issues/404#issuecomment-6813371932 · #417 https://github.com/GigleAI/cavil-loop/issues/411#issuecomment-6814928497 · #948 https://github.com/GigleAI/cavil-loop/issues/947#issuecomment-8113046425 · #432 https://github.com/GigleAI/cavil-loop/issues/426#issuecomment-6817559725 · #446 https://github.com/GigleAI/cavil-loop/issues/443#issuecomment-6824264165 · #454 https://github.com/GigleAI/cavil-loop/issues/447#issuecomment-6837020387 · #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6887519617 · #549 https://github.com/GigleAI/cavil-loop/issues/548#issuecomment-6892233138 · #596 https://github.com/GigleAI/cavil-loop/issues/591#issuecomment-7034495032 · #597 https://github.com/GigleAI/cavil-loop/issues/593#issuecomment-7034618118 · #601 https://github.com/GigleAI/cavil-loop/issues/600#issuecomment-7039089829 · #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7039758591 · #612 https://github.com/GigleAI/cavil-loop/issues/606#issuecomment-7041989825 · #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7054556505 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7055068732 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054610464 · #639 https://github.com/GigleAI/cavil-loop/issues/614#issuecomment-7053086592 · #645 https://github.com/GigleAI/cavil-loop/issues/643#issuecomment-7068858504 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069145731 · #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070729435 · #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7070116123 · #659 https://github.com/GigleAI/cavil-loop/issues/653#issuecomment-7071025445 · #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7070007665 · #661 https://github.com/GigleAI/cavil-loop/issues/658#issuecomment-7071438200 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7070137243 · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7071210679 · #707 https://github.com/GigleAI/cavil-loop/issues/705#issuecomment-7162188566 · #759 https://github.com/GigleAI/cavil-loop/issues/758#issuecomment-7239344045 · #769 https://github.com/GigleAI/cavil-loop/issues/765#issuecomment-7247249482 · #788 https://github.com/GigleAI/cavil-loop/issues/776#issuecomment-7248939817 · #805 https://github.com/GigleAI/cavil-loop/issues/804#issuecomment-7354822381 · #814 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7391911445 · #817 https://github.com/GigleAI/cavil-loop/issues/811#issuecomment-7390845728 · #819 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7393699710 · #828 https://github.com/GigleAI/cavil-loop/issues/826#issuecomment-7426028205 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7479895837 · #843 https://github.com/GigleAI/cavil-loop/issues/841#issuecomment-7498265436 · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459 · #860 https://github.com/GigleAI/cavil-loop/issues/859#issuecomment-7514569602 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391 · #867 https://github.com/GigleAI/cavil-loop/issues/864#issuecomment-7542147334

### L295
- 规则：方案送审前，逐处列出可见界面变化（含设置页等次要页面），每处都附改前标注图和改后图。
- 适用：一个需求同时改动多个页面或界面位置的方案。
- 为什么：只给主界面的图，次要页面的变化无从判断，方案被打回。
- 这样做是对的：修订版补上设置页改前标注截图和浅色、深色设计稿后，该项通过；#622 方案打回后补上表格视图同一筛选条件的改前标注图，看板与表格的改前改后齐全。
- Seen 13×: #408 https://github.com/GigleAI/cavil-loop/issues/404#issuecomment-6813371932 · #415 https://github.com/GigleAI/cavil-loop/issues/397#issuecomment-6812863657 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6819226084 · #454 https://github.com/GigleAI/cavil-loop/issues/447#issuecomment-6837020387 · #456 https://github.com/GigleAI/cavil-loop/issues/451#issuecomment-6837684270 · #459 https://github.com/GigleAI/cavil-loop/issues/450#issuecomment-6838048568 · #484 https://github.com/GigleAI/cavil-loop/issues/467#issuecomment-6841196480 · #524 https://github.com/GigleAI/cavil-loop/issues/522#issuecomment-6864761948 · #604 https://github.com/GigleAI/cavil-loop/issues/598#issuecomment-7038865592 · #627 https://github.com/GigleAI/cavil-loop/issues/622#issuecomment-7054610464 · #640 https://github.com/GigleAI/cavil-loop/issues/634#issuecomment-7057953343 · #814 https://github.com/GigleAI/cavil-loop/issues/813#issuecomment-7391911445 · #816 https://github.com/GigleAI/cavil-loop/issues/812#issuecomment-7391909134

### L339
- 规则：发拍板题时勾选框一律留空，默认项只写在题头和「不勾会怎样」里；模板明文要求预勾的闭环关系除外。
- 适用：worker 或复审在 issue / PR 发带勾选题的评论时。
- 为什么：agent 发出时已勾好的选项看起来像人选过，复审还得靠编辑记录判断有没有授权。
- 这样做是对的：发出时拍板题全部留空，人勾选后按编辑记录与重新派工核对，再开始实现。
- Seen 13×: #422 https://github.com/GigleAI/cavil-loop/issues/416#issuecomment-6816046841 · #425 https://github.com/GigleAI/cavil-loop/issues/418#issuecomment-6816318855 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6818733037 · #470 https://github.com/GigleAI/cavil-loop/issues/465#issuecomment-6841134430 · #484 https://github.com/GigleAI/cavil-loop/issues/467#issuecomment-6841689693 · #504 https://github.com/GigleAI/cavil-loop/issues/495#issuecomment-6844230115 · #512 https://github.com/GigleAI/cavil-loop/issues/511#issuecomment-6849990243 · #532 https://github.com/GigleAI/cavil-loop/issues/530#issuecomment-6871117195 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7053646540 · #714 https://github.com/GigleAI/cavil-loop/issues/712#issuecomment-7178422683 · #816 https://github.com/GigleAI/cavil-loop/issues/812#issuecomment-7391909134 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500357272 · #852 https://github.com/GigleAI/cavil-loop/issues/850#issuecomment-7504457873

### L313
- 规则：方案或实现里的每个验证步骤，按实际执行内容对照仓库禁止的测试类型，不按自称的名称放行。
- 适用：写或复审测试计划，且仓库对某类测试（如负对照）有禁令时。
- 为什么：换入旧版本要求它报错的步骤被称作普通正向用例，方案复审放行，实现后才打回删除。
- 这样做是对的：代码复审按仓库定义认定换入旧提交属于负对照，删掉该步骤，只保留当前实现的行为断言；#600 方案复审指出为测试单独加关闭检查的开关属于新增负对照，修订版删掉，只走正常入口覆盖边界值。
- Seen 5×: #417 https://github.com/GigleAI/cavil-loop/pull/417#issuecomment-6815724531 · #422 https://github.com/GigleAI/cavil-loop/pull/422#issuecomment-6816755853 · #438 https://github.com/GigleAI/cavil-loop/pull/438 · #493 https://github.com/GigleAI/cavil-loop/issues/469#issuecomment-6841393991 · #601 https://github.com/GigleAI/cavil-loop/issues/600#issuecomment-7038901021

### L175
- 规则：worker 发回复和翻标签前重读人工评论，上一轮交付之后的每一条都回应并写明做或不做；勾选之外另有留言时两者都处理。
- 适用：worker 回应人的评论或勾选时。
- 为什么：维护者勾选后又留言要求重跑，回复只处理了勾选，仍让维护者自己重跑。
- 这样做是对的：终审回读时把人的两次重跑诉求都列出，并确认已经完成。
- Seen 5×: #262 https://github.com/GigleAI/cavil-loop/pull/262#issuecomment-6715248064 · #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6815178522 · #454 https://github.com/GigleAI/cavil-loop/issues/447#issuecomment-6837020387 · #597 https://github.com/GigleAI/cavil-loop/pull/597#issuecomment-7038481975 · #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070764035

### L247
- 规则：自动续做对外写入前，把「旧请求做成过」与「现在仍获准往下做」分开判断：重读并按事件顺序和方向确认没有撤销、关闭或重新交接。
- 适用：核对到先前请求已生效后，接着执行后续对外写入的流程。
- 为什么：只凭历史成功记录续做，会盖掉人后来的撤销；账号相同也分不出是谁的新决定。
- 这样做是对的：每次自动发送前重读开闭状态、前序结果和标签事件，多出任何一条记录就停，并用撤销与无人动过成对用例验证；#456 返工后带评论的交接在评论之后的每个标签写前都过同一发送许可，在途关闭、撤回托管、重读失败与无变化完整成功各有用例；#761 返工后补做按补做前重读到的开闭状态决定是否重新打开（上次打开成功过也一样），两种交接各配「又被关掉」与「仍打开」成对用例。
- Seen 8×: #365 https://github.com/GigleAI/cavil-loop/issues/359#issuecomment-6767998169 · #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6811035459 · #456 https://github.com/GigleAI/cavil-loop/pull/456#issuecomment-6838408708 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6842465255 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069712362 · #761 https://github.com/GigleAI/cavil-loop/pull/761#issuecomment-7246089824 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7514008182 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7505405441

### L59
- 规则：复用为别的用途设计的函数时，先核对它在「找不到 / 失败」时的兜底行为是否适合新用途；兜底与新用途相反就拆开或不用，并补一条走兜底路径的拒绝用例。
- 适用：安全或来源核验代码借用命名、路由等通用辅助函数时。
- 为什么：PR #96 叫醒脚本借用会话命名的编号函数，找不到关联 issue 时退回 PR 自身，机器人自开的无关联 PR 通过了来源核验。
- 这样做是对的：#478 返工后不改通用读取函数，给停手入口单做一个区分新模式、旧模式、读不出的读取，缺字段、false、true、错误形状与不可解析各有用例，旧流程在暂时故障后恢复的路径与上一版结果一致；#734 返工后给公共转人工函数加严格模式，新调用点在说明留言失败或结果不明时不翻标签、不清计数，不用严格模式的旧调用照旧，用例断言留言请求确实发过一次；#756 新列表复用个人范围过滤前查出账号未知时它会放行全部，在新入口另加保护，用同一输入对照有账号时不为空、无账号时为空。
- Seen 6×: #96 https://github.com/GigleAI/cavil-loop/pull/96#issuecomment-6538371153 · #235 https://github.com/GigleAI/cavil-loop/issues/232#issuecomment-6703796020 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6845468669 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7195607263 · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499464155 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8277413900

### L250
- 规则：按失败阶段决定行为（如能否重试）时，逐个列出阶段及阶段内并列的失败情形，各写明行为并配一条实际走到的用例。
- 适用：设计或实现重试、错误分类、补偿等按阶段分支的逻辑时。
- 为什么：方案漏写正文中断的行为；实现只覆盖连接失败，漏掉解析失败，写请求没按承诺重试。
- 这样做是对的：返工后按阶段列表写读写两类行为，解析失败单独补回归，并断言服务端实际收到的请求数。#633 方案打回后把受理前拒绝、评论没发出、评论已发而标签失败、无应答分开写明详情去留、文字在哪找回和重试做什么，评论已发时只补标签。#696 返工把取回主干、定位分支、读目录树收进同一查询函数，取回失败与读树失败各连续 5 轮不计次数，第 6 轮恢复后断言模型被调用且报告写出。#710 对应方案打回后把派工结果分成已送出、失败、已撤回、结果不明四种，轮询主程序只对确定失败计次、达上限转人工前再核对一次，并从真实轮询入口预置失败次数为上限减一做验收。#735 对应方案打回后把一轮同步按步骤列全，分成可安全放弃与只提示两类，实现对只提示的步骤断言没放弃、没重发、没开新一轮。
- Seen 13×: #366 https://github.com/GigleAI/cavil-loop/pull/366#issuecomment-6770259303 · #414 https://github.com/GigleAI/cavil-loop/issues/401#issuecomment-6813866040 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6844931220 · #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7039758591 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7056222953 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7055492516 · #638 https://github.com/GigleAI/cavil-loop/issues/633#issuecomment-7057686301 · #673 https://github.com/GigleAI/cavil-loop/issues/665#issuecomment-7073579504 · #696 https://github.com/GigleAI/cavil-loop/pull/696#issuecomment-7151559127 · #710 https://github.com/GigleAI/cavil-loop/issues/700#issuecomment-7155976497 · #734 https://github.com/GigleAI/cavil-loop/issues/731#issuecomment-7191838329 · #735 https://github.com/GigleAI/cavil-loop/issues/733#issuecomment-7192514483 · #803 https://github.com/GigleAI/cavil-loop/issues/802#issuecomment-7345129708

### L334
- 规则：验收写明其他情形保持不变时，列出这些情形，用同一批输入对改动前后的输出逐字对拍；改到范围外就恢复或交人确认
- 适用：实现阶段改动多种情形共用的输出、提示或报告时。
- 为什么：为新情形改的措辞波及只有界面测试红的原分支，违反验收，代码复审打回。
- 这样做是对的：返工恢复原分支原文，固定旧提交，用场景表比较新旧整段文字，只有目标情形不同；#520 要求默认语言界面不变，交付前把主干与分支渲染的 5 张截图逐像素对比，查出并修掉对话框里名称两侧被拉开的问题，剩余差异写明像素数和灰度差（自报）；#432 只改内容交给 `jq` 的方式，用外人、维护者、机器人、行内、review、改正文等小输入对拍读取输出与本机记录（看到时间换占位）逐字节相同，大输入另用新用例验证。
- Seen 3×: #964 https://github.com/GigleAI/cavil-loop/pull/964#issuecomment-8275714673 · #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6845468669 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6844441005

### L324
- 规则：实现让用户指南写明的功能多出例外或限制时，同一 PR 按功能关键词搜出各语言指南并补上。
- 适用：改动使指南里已写的功能行为在某些条件下不再成立时。
- 为什么：PR #955 首版指南仍写会发系统通知，漏了界面重建后第一次检查只更新图标数字的例外，代码复审打回。
- 这样做是对的：返工后中英文指南同时补上适用条件、首次只更新数字和重载会丢失的内容，桌面端说明保留；#500 返工时同步中英文指南并从开发中清单移除已交付条目，用文档检查脚本核对、按脚本重新渲染截图；#549 返工时把中英文运维文档里「清单内文件一改就算」的旧句一并改成带测试文件例外的说法。
- Seen 10×: #955 https://github.com/GigleAI/cavil-loop/pull/955#issuecomment-8203187732 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #500 https://github.com/GigleAI/cavil-loop/pull/500#issuecomment-6844850259 · #517 https://github.com/GigleAI/cavil-loop/pull/517#issuecomment-6854146226 · #528 https://github.com/GigleAI/cavil-loop/pull/528#issuecomment-6870485285 · #549 https://github.com/GigleAI/cavil-loop/pull/549#issuecomment-6893940967 · #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7040399587 · #645 https://github.com/GigleAI/cavil-loop/pull/645#issuecomment-7069226644 · #844 https://github.com/GigleAI/cavil-loop/pull/844#issuecomment-7499031836 · #848 https://github.com/GigleAI/cavil-loop/pull/848#issuecomment-7504438890

### L158
- 规则：合并两路记录判断是否同一事件时，用事件自身生成并能回传的标识关联；时间接近、同目录只作旁证，关联不上时保留证据并标未知或未计时，不得互相抵消。
- 适用：跨来源去重、配对、归属后计数或计时。
- 为什么：按时间认领、按任意输出里的编号抵消，都会让别的运行顶替缺记录的那次，导致少报。
- 这样做是对的：每次运行打印自己的编号，只认启动它的命令及其后续轮询的输出；并发、旁人手跑、读旧输出各有反例用例；#510 返工后每次发送记下应答或查证得到的评论编号，已归属的评论不再证明别的发送，分不清时保持不确定并交人核对。
- Seen 3×: #247 https://github.com/GigleAI/cavil-loop/issues/244#issuecomment-6705469076 · #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710029850 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6847172738

### L378
- 规则：托管条目交复审前，相关测试仍有确认来自主干的稳定失败时，先开或复用修复条目并等它合入、重跑通过后再送审；确需豁免就交人裁决。
- 适用：复审通过即自动合并的托管条目，交付时相关测试里有主干原有失败。
- 为什么：只附基线复现就再次送审，复审仍会因测试有失败打回，多走一轮。
- 这样做是对的：#501 单开 #505 修主干按钮对比度并挂等前置，合入修复后相关窗口测试 16 条全过，下一轮复审通过；#540 用同一 CI 工作流对拍本分支与主干，主干也红的一项经人选定另开 #541 修、本条目挂等前置，合入后完整界面测试 235 通过、0 失败，复审通过；#612 复审打回后定位到主干对照服务漏取一个依赖文件，另开 #632 并挂等前置，主干修复合入后快速检查 63 个单元全过，下一轮复审通过。
- Seen 15×: #501 https://github.com/GigleAI/cavil-loop/pull/501#issuecomment-6845107043 · #506 https://github.com/GigleAI/cavil-loop/pull/506#issuecomment-6845548722 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6847130872 · #540 https://github.com/GigleAI/cavil-loop/pull/540#issuecomment-6885239882 · #542 https://github.com/GigleAI/cavil-loop/pull/542#issuecomment-6887374672 · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7038301075 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7057414649 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7057465883 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7058876052 · #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7057795681 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058294085 · #696 https://github.com/GigleAI/cavil-loop/pull/696#issuecomment-7151187946 · #720 https://github.com/GigleAI/cavil-loop/pull/720 · #879 https://github.com/GigleAI/cavil-loop/pull/879#issuecomment-7726633872 · #895 https://github.com/GigleAI/cavil-loop/pull/895#issuecomment-7878136962

### L58
- 规则：交人拍板的问题先用一个真实使用场景讲清「以前怎样、选了之后谁要多做什么」，标题和选项不用函数名、解析方式等代码内部说法；发出前只读标题、第一段和选项自查能否做选择。
- 适用：worker 或复审在 issue / PR 评论里写勾选题时。
- 为什么：PR #96 复审把「是否不再给仅在正文关联需求的 PR 转话」做成 A/B 题，维护者回复看不懂，复审随后补写场景并改按默认退回。
- 这样做是对的：#306 的方案返工后，选择题先讲清存下的空搜索框分不清是人清空还是从没写过，两个选项各写升级后人看到什么、要不要自己敲一次条件，默认不改旧值；#739 方案打回后题目与选项改用「项目专用令牌」「本机已有登录」等白话，变量名和脚本名收进折叠块，下一轮方案复审通过。
- Seen 9×: #96 https://github.com/GigleAI/cavil-loop/pull/96#issuecomment-6539409187 · #479 https://github.com/GigleAI/cavil-loop/issues/477#issuecomment-6842146374 · #512 https://github.com/GigleAI/cavil-loop/issues/511#issuecomment-6850035767 · #549 https://github.com/GigleAI/cavil-loop/issues/548#issuecomment-6892233138 · #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6911720908 · #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7071052744 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7071076647 · #743 https://github.com/GigleAI/cavil-loop/issues/739#issuecomment-7214319996 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7503093066

### L111
- 规则：交付测试结果前确认工作区干净且本地提交与远端 PR 头一致，或在推送后提交的干净检出上跑；结果只记在实际跑过的提交上。
- 适用：把测试结果写进 PR 正文或交付评论时。
- 为什么：暂存后又改的内容没进提交，本地验证通过，推上去的仍是旧用例。
- 这样做是对的：#183 返工后从推送的提交克隆干净副本跑全部相关检查，复审在同一提交上独立复跑通过；#196 合主干后的提交没有 CI 结果时，交付与复审都写明旧绿灯只属于合并前的提交；#853 合主干解冲突后，PR 正文把合入前后两个提交的结果分开列并写明条数变化原因，复审在合并后的提交上复跑相关项吻合。
- Seen 9×: #183 https://github.com/GigleAI/cavil-loop/pull/183#issuecomment-6679939741 · #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6849796716 · #519 https://github.com/GigleAI/cavil-loop/pull/519#issuecomment-6865992417 · #567 https://github.com/GigleAI/cavil-loop/pull/567 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7057339972 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7059106018 · #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7071715715 · #672 https://github.com/GigleAI/cavil-loop/pull/672#issuecomment-7075169618 · #720 https://github.com/GigleAI/cavil-loop/pull/720

### L174
- 规则：把某一步列给人做或做成选项之前，先确认 agent 用现有权限能否自己做；能做且不扩大授权、不超出人已定范围的，直接做完再交付。
- 适用：交人评论或选择题里出现要人点按钮、执行命令的步骤时。
- 为什么：agent 自己重跑过一次自动检查，之后仍让维护者去网页上重跑，人追问后才动手。
- 这样做是对的：人追问后 agent 直接重跑失败的检查，通过后交回复审，并说明上一条写错；#519 维护者拒绝手改正文里的测试数字后，worker agent 自己在当前提交整节重跑、重写测试证据，代码未改即交回复审。
- Seen 5×: #262 https://github.com/GigleAI/cavil-loop/pull/262#issuecomment-6715361022 · #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6819197228 · #519 https://github.com/GigleAI/cavil-loop/pull/519#issuecomment-6865456066 · #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7036279094 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7275941193

### L141
- 规则：引入要求全部同类文件遵守的守卫时，每次交付前在与最新主干的合并结果上跑发现或清单检查；没有文本冲突不算通过。
- 适用：新增强制标记、格式或调用约定，缺一个文件就会拦下整套检查的 PR。
- 为什么：主干期间新增的文件没接入约定，合并无冲突，CI 却在开跑前全部退出。
- 这样做是对的：#225 返工合入主干，给新增测试补齐类型与计数调用，守卫不放宽，之后 CI 分片与总检查通过；#480 主干新增文件使扫描在合并预览变红，返工按后续子项归属逐文件列入待迁移名单，不跳过目录也不关扫描，之后快测通过。
- Seen 3×: #225 https://github.com/GigleAI/cavil-loop/pull/225#issuecomment-6701338983 · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6844578357 · #521 https://github.com/GigleAI/cavil-loop/pull/521#issuecomment-6877862289

### L185
- 规则：方案要放宽产品的安全边界（新增可联系的域名、可打开的链接或权限）时，即使人提的需求直接指向它，也做成须勾选的题：写清放宽什么和代价，不勾不实现，「可叫停」不算授权。
- 适用：方案需要扩大交付产品的访问范围或权限时，托管条目同样适用。
- 为什么：首版方案把「要图显示」当作已授权放开新域名，被方案复审打回。
- 这样做是对的：修订版改为勾选题交人并给出不放开的退路，人勾选后只加一个完整主机名；#400 简化配对时把同账号免配对码列为须勾选项、默认仍要码，人选定保留后未实现免码；#548 放宽自动合并范围的安全例外在复审打回后撤掉按默认项开工，逐项写明各选项放行什么和代价，勾选后才实现。
- Seen 5×: #271 https://github.com/GigleAI/cavil-loop/issues/267#issuecomment-6715696355 · #532 https://github.com/GigleAI/cavil-loop/issues/530#issuecomment-6871144073 · #540 https://github.com/GigleAI/cavil-loop/issues/539#issuecomment-6884563396 · #549 https://github.com/GigleAI/cavil-loop/issues/548#issuecomment-6892233138 · #745 https://github.com/GigleAI/cavil-loop/issues/744#issuecomment-7228602633

### L251
- 规则：写人工验收步骤时，逐条对照设计的次数、时限与分支，判据不得要求设计不保证的结果，并用主动操作确保被测动作发生。
- 适用：方案含断网、超时、定时任务等由人触发或观察的验收时。
- 为什么：断网验收要求固定重试次数，与总时限冲突，且只靠定时任务，不能保证断网期间发出请求。
- 这样做是对的：修订版改为断网后主动点刷新，按时结束并保留旧数据即通过，重试次数按实际值判定；#369 方案把造新通知的前置（先读到无标签、切到后台、挂标签、等通知与角标、超时先查前置）收成一套共用步骤，并单独从后台点 Dock 触发切回（真机执行未见记录）；#543 方案返工后改为同一次含本改动的定时运行里目标各项都有变红记录才算修好，运行跳过、提前终止、日志读不到或缺记录一律记未确认，失败报告只用于定位（合并时尚未执行）；#662 对应方案打回后逐项列出夜间发版必须成功的任务和按计划跳过的任务，并给出无失败但跳过发布时的判法（合并时尚未执行）。
- Seen 7×: #366 https://github.com/GigleAI/cavil-loop/issues/364#issuecomment-6769341782 · #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6783118988 · #544 https://github.com/GigleAI/cavil-loop/issues/543#issuecomment-6887159120 · #553 https://github.com/GigleAI/cavil-loop/issues/552#issuecomment-6905223472 · #664 https://github.com/GigleAI/cavil-loop/issues/662#issuecomment-7072056030 · #803 https://github.com/GigleAI/cavil-loop/issues/802#issuecomment-7345129708 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391

### L284
- 规则：本轮要保证的性质上仍有已知未测缺口时，交复审前构造该输入实测；做不到就带处理选项交人，不只列为限制。
- 适用：worker 返工交付里写剩余限制时。
- 为什么：强制结束时调用可能遗留的缺口只列为推断就交复审，下一轮即被复现打回。
- 这样做是对的：重整后用真实信号冻住检查程序再停入口，确认延迟请求没有发出；#640 打回后用拦掉按下默认动作的方式构造「点按钮不给焦点」的输入实测，三轮情形合进一个真实窗口测试后通过，并写明 WebKit 实机未验。
- Seen 8×: #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6814452111 · #531 https://github.com/GigleAI/cavil-loop/pull/531#issuecomment-6871470057 · #557 https://github.com/GigleAI/cavil-loop/pull/557#issuecomment-6916432362 · #565 https://github.com/GigleAI/cavil-loop/pull/565#issuecomment-6917706159 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7042247639 · #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058876065 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7196138337 · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7508215420

### L60
- 规则：修改默认关闭功能所依赖的共享代码（解析、编号、派工选择）后，关闭模式要与固定旧基准按同一批输入逐条对拍，并经过真实消费者（如派工选会话）；只在开启模式对拍不算。
- 适用：为可选功能统一或重写既有共享逻辑时。
- 为什么：PR #96、#928 都是测试全绿而功能关闭时的行为已改变：前者 PR 工作编号变化，后者同名历史文件让复盘失败。
- 这样做是对的：PR #928 返工后关闭时不再把历史文件纳入命令保护，两条真实入口用例在旧提交上变红；#393 功能默认关闭，用例对拍关闭时的主轮询调用、标签、状态文件与派工结果，和合并基点脚本逐字节相同；#737 清扫多认一个可选配置的标签时，未配置的写入调用与改动前脚本逐条对拍一致。
- Seen 3×: #96 https://github.com/GigleAI/cavil-loop/pull/96#issuecomment-6539118408 · #928 https://github.com/GigleAI/cavil-loop/pull/928#issuecomment-8053542586 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6933756282

### L159
- 规则：实现改变了复审通过方案里的判定规则时，在交付里单列原规则、实际做法和后果，不能只改文档措辞。
- 适用：按经复审的方案实现时，某条分支难以照原规则实现。
- 为什么：方案要求只认命令自己的输出，实现与文档对其中一种 agent 改成认全部输出，带回了漏计缺陷。
- 这样做是对的：返工后两种 agent 统一为只认命令自己的输出，文档和脚本注释同步改回；#265 因主干新增互通名单而偏离已审方案，PR 正文开头单列差异、理由、下游要加的配置和改回办法，并用表格对照改动前后的行为；#269 实现时主干已有另一套成功提示时长，沿用主干规则并在 PR 正文开头单列与方案的差异；#280 未按方案给共用复盘说明加禁令以免影响其他接入项目，PR 正文开头单列差异、理由、替代做法和改回办法；#282 方案写查证问题也让提示变黄，实现只看提示里看得见的重读问题，PR 正文写明原规则、实际做法和原因；#330 实现时判断照方案正常快轮要靠可能被放慢的窗口闹钟补跑，改为只在跨过节拍的那段同步后等满间隔，PR 正文开头单列原规则、实际做法和原因；#797 方案定的等待信号会被重启前在途的核对打乱，改为扣住读取，PR 正文开头单列原做法、实际做法和原因；#842 没做方案里按提交历史判断的依据，改读 daemon 的交人记录，PR 正文开头单列差异、理由和代价并请复审重点看。
- Seen 7×: #247 https://github.com/GigleAI/cavil-loop/pull/247#issuecomment-6705854873 · #272 https://github.com/GigleAI/cavil-loop/pull/272 · #571 https://github.com/GigleAI/cavil-loop/pull/571 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056696592 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076525787 · #720 https://github.com/GigleAI/cavil-loop/pull/720 · #761 https://github.com/GigleAI/cavil-loop/pull/761

### L248
- 规则：无应答的写请求按仍可能迟到生效设计：查不到只记未知；决定能否重发前，逐项推演同一动作生效两次的下游后果。
- 适用：对外写请求超时后的重试、重发、状态提示与方案设计。
- 为什么：「当前没查到」被当作失败后，先后引出自动重发、把授权标签当无害重发、界面写「没有加上」三版返工。
- 这样做是对的：默认不自动重发；确认框写明原请求仍可能生效及各步后果，并用原请求迟到的跨轮用例验证。#564 返工后结果未知时两个对话框只给只读的「再查一次」，控制器也拦重建，查到确实还缺才放开，窗口用例断言核查期间写请求数不变。#571 的改名请求没有应答时项目保持暂停、不给退回，只能再查或重发，做完后按标签固定编号逐轮核对，仍关不上的核对后窗口由人在方案阶段明确接受。#782 返工后系统图标写入超时仍保留确认通道，迟到成功且值已过时就按当前值补写，用调用方已超时、副作用仍在进行的替身验证最终值。#845 对应方案打回后取消「没有证据就重试」，发指派请求前先记下已发、之后任何结果都不重发，首页写明会漏加，记录丢失的例外和关开关的停手办法单列。#865 只在状态行为 4xx 且完整读回目标标签都不在时再发一次，5xx、无回复、重启一律停手，用「已写上却回 504、人在读回前摘掉标签」的跨轮用例断言不挂回。
- Seen 9×: #365 https://github.com/GigleAI/cavil-loop/issues/359#issuecomment-6768244187 · #564 https://github.com/GigleAI/cavil-loop/pull/564#issuecomment-6917102041 · #571 https://github.com/GigleAI/cavil-loop/issues/569#issuecomment-6930798059 · #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7052024576 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7054662643 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069363993 · #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7255952766 · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7539751465

### L130
- 规则：方案验收里写缩短、更快、更稳这类改善时，给出比较范围和通过阈值；给不出就换成可直接判真假的行为项，实测值只列为观察。
- 适用：以耗时或稳定性改善为目的的方案写验收标准时。
- 为什么：首版写「耗时明显缩短」，没有比较口径，机器快慢会左右结论，被方案复审打回。
- 这样做是对的：#209 修订版改为不再调用被删测试、不再有固定等待、其余步骤原文不变，总耗时只记录；#585 对应方案打回后把「加压连跑多次」改成具体次数、命令和看得见的负载条件，并加一项人为拖慢超过旧等待仍须通过的检验；#662 对应方案打回后只看本分支那次 CI，主用例定 30 秒门槛，另一条只要求通过、耗时仅记录。
- Seen 5×: #210 https://github.com/GigleAI/cavil-loop/issues/209#issuecomment-6698009288 · #366 https://github.com/GigleAI/cavil-loop/issues/364#issuecomment-6769235300 · #585 https://github.com/GigleAI/cavil-loop/issues/584#issuecomment-6968909534 · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7044030374 · #664 https://github.com/GigleAI/cavil-loop/issues/662#issuecomment-7072056030

### L311
- 规则：托管条目必需检查仍红时不写复审通过记录；红因在主干的，等主干转绿并合入后再审。
- 适用：代码复审放行受自动合并检查门槛约束的 PR 时。
- 为什么：带红灯写了通过记录，随后被合并前检查打回，又要合主干并重新复审。
- 这样做是对的：合入含修复的主干、确认最新提交各分片通过后重新交复审。
- Seen 3×: #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6819985668 · #542 https://github.com/GigleAI/cavil-loop/pull/542#issuecomment-6887440732 · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7039271531

### L320
- 规则：复核或返工轮沿用上一轮核对表时，逐行按本轮结果重写证据栏，发出前核对没有指向已修问题的旧说法
- 适用：复审或 worker 在后续轮次重贴硬规则核对表时
- 为什么：复核结论写问题已修好，表内仍有一行写该例外未解决，读者看到互相矛盾的说法。
- Seen 17×: #946 https://github.com/GigleAI/cavil-loop/pull/946#issuecomment-8112085349 · #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6921569563 · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7039121164 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7041158289 · #681 https://github.com/GigleAI/cavil-loop/pull/681 · #716 https://github.com/GigleAI/cavil-loop/pull/716 · #735 https://github.com/GigleAI/cavil-loop/pull/735 · #745 https://github.com/GigleAI/cavil-loop/pull/745 · #761 https://github.com/GigleAI/cavil-loop/pull/761 · #781 https://github.com/GigleAI/cavil-loop/pull/781 · #790 https://github.com/GigleAI/cavil-loop/pull/790 · #791 https://github.com/GigleAI/cavil-loop/pull/791 · #809 https://github.com/GigleAI/cavil-loop/pull/809 · #825 https://github.com/GigleAI/cavil-loop/pull/825#issuecomment-7410966644 · #844 https://github.com/GigleAI/cavil-loop/pull/844 · #869 https://github.com/GigleAI/cavil-loop/pull/869#issuecomment-7665085495 · #895 https://github.com/GigleAI/cavil-loop/pull/895

### L97
- 规则：交付代码前重读 issue 与 PR 的全部人工评论，把方案发出后追加的要求逐条对到实现和断言上；不做的写明原因交人决定。
- 适用：方案确认或复审通过后，实现期间仍可能收到新评论的条目。
- 为什么：PR #914 首版漏了维护者在方案复审通过后追加的右上角菜单要求，被代码复审打回。
- 这样做是对的：PR #445 首版漏了方案通过后追加的「标签页里按 ⌘R 重读」，返工后复用刷新按钮动作，并在详情空白处、回复框、讨论区用按键逐处断言当前条目确实发出读取。
- Seen 3×: #914 https://github.com/GigleAI/cavil-loop/pull/914#issuecomment-8012780007 · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6824860968 · #597 https://github.com/GigleAI/cavil-loop/pull/597#issuecomment-7038481975

### L98
- 规则：按内容判定 Markdown 正文（开头记号、是否为空、先后顺序）时，以解析后页面可见的文字为准，不看源码首字符；测试用同一句话的多种写法各做应拦与应放行对照。
- 适用：检查脚本或 daemon 按正文里的文字记号决定放行、拦截或搬运时。
- 为什么：PR #916 首版看源码首字符，加粗或用字符实体写的注意事项被当成结论放行。
- 这样做是对的：返工后一次覆盖加粗、链接、实体、不可见字符等 12 种写法的正反排列，旧检查套同一测试变红；#278 返工后照 GitHub 写法渲染 Markdown、按 HTML 标准解析，只从可见的非代码文字认关联，35 条共享正文清单与真实浏览器逐条对拍一致；#639 返工后记录行只由一个解析器认（代码块外、整行才算），用行内代码解释格式的方案仍按流程记录读取并有用例；#650 返工后块和行内由 CommonMark 解析器认、HTML 由跨段保留状态的扫描器按文档顺序处理，可见内容汇到一处记录，同类内容的 Markdown 与 HTML 写法做折叠块内外对拍；#829 返工后执行确认只认顶格单行回复，四空格、制表符缩进的示例经真实轮询断言不带入确认，同一 PR 里的顶格回复照常带入。
- Seen 8×: #916 https://github.com/GigleAI/cavil-loop/pull/916#issuecomment-8015654662 · #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6731542605 · #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7040760958 · #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058294085 · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7060193972 · #650 https://github.com/GigleAI/cavil-loop/pull/650#issuecomment-7070227558 · #677 https://github.com/GigleAI/cavil-loop/pull/677#issuecomment-7086457287 · #829 https://github.com/GigleAI/cavil-loop/pull/829#issuecomment-7433898755

### L440
- 规则：条目由机器人或工作流账号创建时，方案结尾的确认请求改写给维护者，并核对开头「要不要人动手」与结尾一致。
- 适用：在自动生成的 issue 上发方案或修订版时。
- 为什么：照模板请作者确认，变成请工作流账号确认方案，且与开头的不需要人做任何事矛盾，方案复审打回。
- 这样做是对的：#585 对应的方案修订版改为复审通过后交维护者审阅，开头和结尾说法一致；#662 对应方案打回后删掉发给自动报告账号的确认请求，写明复审通过后由维护者确认才开工；#875 首版方案写明条目由 CI 自动创建、不 @ 机器人账号，确认请求直接发给维护者。
- Seen 15×: #585 https://github.com/GigleAI/cavil-loop/issues/584#issuecomment-6968909534 · #592 https://github.com/GigleAI/cavil-loop/issues/586#issuecomment-6998914301 · #604 https://github.com/GigleAI/cavil-loop/issues/598#issuecomment-7038984196 · #635 https://github.com/GigleAI/cavil-loop/issues/631#issuecomment-7056692233 · #637 https://github.com/GigleAI/cavil-loop/issues/632#issuecomment-7057541294 · #664 https://github.com/GigleAI/cavil-loop/issues/662#issuecomment-7072056030 · #677 https://github.com/GigleAI/cavil-loop/issues/675#issuecomment-7083003944 · #737 https://github.com/GigleAI/cavil-loop/issues/736#issuecomment-7206173629 · #745 https://github.com/GigleAI/cavil-loop/issues/744#issuecomment-7228602633 · #751 https://github.com/GigleAI/cavil-loop/issues/750#issuecomment-7236126678 · #788 https://github.com/GigleAI/cavil-loop/issues/776#issuecomment-7248939817 · #817 https://github.com/GigleAI/cavil-loop/issues/811#issuecomment-7390845728 · #855 https://github.com/GigleAI/cavil-loop/issues/849#issuecomment-7504432121 · #867 https://github.com/GigleAI/cavil-loop/issues/864#issuecomment-7542147334 · #878 https://github.com/GigleAI/cavil-loop/issues/877#issuecomment-7725109177

### L37
- 规则：替换关键登记或配置文件时，先备份再在同目录原子覆盖，新内容就位前不制造「两处都没有」的空位；测试注入替换中途失败，断言原登记仍在且重跑能完成。
- 适用：恢复、换回、迁移等会改写登记文件的流程。
- 为什么：PR #79 的换回脚本先 mv 走现登记再 mv 入新文件，第二步失败后登记消失且重跑被拒。
- 这样做是对的：#740 返工后旧对话 id 写进退役名单并读回确认才删当前登记，并注入名单写失败、登记删除失败，断言原登记仍在；#605 返工后改项目配置不再向原文件追加，同目录写完整新文件、核对后改名，用文件大小上限造出真实短写，断言原配置逐字节不变、解除限制后重跑成功。
- Seen 3×: #79 https://github.com/GigleAI/cavil-loop/pull/79#issuecomment-6356247734 · #740 https://github.com/GigleAI/cavil-loop/pull/740#issuecomment-7215051943 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7041158289

### L333
- 规则：拼自动报告、告警或状态说明时，逐句写明唯一能证明它的来源和取不到时的写法；计划要做、任务是绿的、现在是什么状态，都不能代替做成了没有、是谁做的
- 适用：脚本按任务结果、计划输出或外部状态拼给人看的报告与提示时。
- 为什么：读不出时间仍说超时、任务绿就说已交出、现已公开就说是之前运行发的、安排了构建就当已做完，连续三轮打回。
- 这样做是对的：返工后构建安排、各步骤结果、交接结果、公开状态各写一句，取不到写不知道，并配跳过、取消的对照用例；#597 判断某类测试是否跑过时只认目标步骤自身的结论，分跑过、没跑、说不清三类，旧缓存结论换存储名不复用，夹具用各类作业的真实步骤名覆盖准备失败与执行后失败；#630 返工后失败报告只核对本次要发的版本号，把「这次在哪一步失败」与「该版本现在是否完整」分开写；#810 返工后「已更新 N 条」只数写入被接受并放进内存的条目，状态与日志用同一个数，慢存盘期间不报数、存盘被拒报 0，并配恢复写入后全部更新的对照。
- Seen 7×: #964 https://github.com/GigleAI/cavil-loop/pull/964#issuecomment-8275969700 · #597 https://github.com/GigleAI/cavil-loop/pull/597#issuecomment-7038523367 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7056222953 · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7059219770 · #810 https://github.com/GigleAI/cavil-loop/pull/810#issuecomment-7383674377 · #828 https://github.com/GigleAI/cavil-loop/issues/826#issuecomment-7426028205 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7505405441

### L379
- 规则：发方案前逐题筛掉纯技术取舍：agent 自己定并写明理由与代价，只有改变对外行为或权限、产品或优先级取舍、不可逆或高代价的事才做成拍板题。
- 适用：方案或修订版评论里准备放勾选题时。
- 为什么：测试挑选策略这类 agent 能查清并决定的事交给人勾选，方案复审打回。
- 这样做是对的：修订版删掉该题，直接定为改脚本一律全跑，并写明能省的很少、漏挑会让坏改动进主干。
- Seen 4×: #504 https://github.com/GigleAI/cavil-loop/issues/495#issuecomment-6844317966 · #597 https://github.com/GigleAI/cavil-loop/issues/593#issuecomment-7034473926 · #626 https://github.com/GigleAI/cavil-loop/issues/619#issuecomment-7053646540 · #639 https://github.com/GigleAI/cavil-loop/issues/614#issuecomment-7054328770

### L128
- 规则：后续阶段依赖某次对外写入的结果时，方案写明写失败或假成功后由哪个入口重试、缺结果时拦住哪个下游动作，并用「首次写失败且下游已就绪」的跨轮用例验收。
- 适用：新增对外写入（标签、评论、指派），且它承担可见标识、叫停入口或后续动作前提时。
- 为什么：首版方案只在派工时补标签、失败只记日志，复审通过后可能一直没有标识就自动合并。
- 这样做是对的：返工后每轮检查补写，写后读回，缺标签禁止合并，并测首次失败、假成功与持续失败交人。
- Seen 4×: #203 https://github.com/GigleAI/cavil-loop/issues/190#issuecomment-6684501677 · #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6810934168 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069412081 · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7071757380

### L147
- 规则：与固定旧版本对拍时，只固定被测程序和它自己的说明；被测程序当作数据读取的文件，新旧两边喂同一份版本，并确认只改数据文件时对拍仍绿。
- 适用：新旧实现对拍里，旧基线从固定提交连同模板、样例等输入文件一起取出时。
- 为什么：旧基线连派工模板一起取旧版，而模板是被测程序的输入数据，任何模板改动都会让对拍误红。
- 这样做是对的：基线改为旧版程序加旧版自身说明、共用当前派工模板，用例由失败 1 变为通过 1，比较的仍是复盘功能本身；#352 配置模板新增一项让安装脚本对拍变红后，改前副本改用当前模板，比的仍是安装脚本自己的行为；#652 有意改编号规则后复审提示词对拍变红，改为合并基点的脚本配本版提示词，只比脚本带来的差异；#672 有意改一项登记默认值时，项目配置对拍的旧侧改为只换被测脚本及其命名辅助脚本、登记表与公共库两边同一份，并在两侧脚本不同的基线上实跑通过。
- Seen 4×: #239 https://github.com/GigleAI/cavil-loop/pull/239 · #352 https://github.com/GigleAI/cavil-loop/pull/352#issuecomment-6765707982 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7073139188 · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074570729

### L439
- 规则：测试结论依赖两件异步事件的先后时，用测试持有的放行点定先后，不靠固定时长的真实等待；这类用例偶发红时改控制方式，不只调长等待。
- 适用：新增或修改结论依赖异步先后的测试。
- 为什么：靠旧轮次真实等待赌手动刷新先做完，等待从 4 秒加到 12 秒后同一提交仍红，夜间基线因此作废（失败原因为推断）。
- 这样做是对的：#585 让测试接管重试前的等待，进入等待后才刷新、记录存好才放行；本机把刷新拖慢 15 秒，旧用例变红、新用例 3 次通过（自报）；#645 返工后让假服务扣住全部请求，先断言客户端确实处于同步中，再读折叠位置、切换来源，放行后再核对一次；#652 并发保存用例改为先到的保存持锁停住、先断言确实停在那里，第二次返回后才放行，复审复跑通过；#670 更新功能用例的模拟时钟改为等后台登记好下一次等待再推进，人为推迟登记 0.2 秒时改前 3 条卡死、改后通过（自报）；#727 复审扣住首个单条读取的应答，稳定造出在途时又读到新版本的顺序，返工收进默认用例并断言最终标题与请求次数，下一轮复审实跑通过；#797 扣住重启后的自动核对读取，放行并等到未查到后才让评论落地、点击，人为停 3 秒的对照里旧测试超时、新测试通过（自报）；#818 方案打回后把「回读拖慢约 1 秒」换成扣住写后的回读、先取卡片位置再放行，实现时临时对照里不放行则新等待超时、放行后点开目标（自报，复审未独立重做）；#873 在标签框插入页面的同一时刻由页面内监听发出 Esc，不靠手速或固定等待，旧登记时机下 5 次全红、改后 5 次全绿（自报）。
- Seen 7×: #585 https://github.com/GigleAI/cavil-loop/pull/585 · #645 https://github.com/GigleAI/cavil-loop/pull/645#issuecomment-7069226644 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7074153337 · #657 https://github.com/GigleAI/cavil-loop/pull/657#issuecomment-7071445070 · #670 https://github.com/GigleAI/cavil-loop/pull/670#issuecomment-7075498919 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7196138337 · #818 https://github.com/GigleAI/cavil-loop/issues/815#issuecomment-7392820483

### L340
- 规则：顺带修主干既有故障前，读改同一文件的进行中条目的需求与方案（不只看已推送改动），会重复修就先确定由谁修或按等前置处理
- 适用：必跑检查或复审被主干既有故障挡住、打算在本 PR 一并修复时。
- 为什么：本 PR 与并行 PR 各修了同几处，合并前冲突打回，多走一轮复审。
- 这样做是对的：#438 复审发现脚本检查失败来自主干既有问题且主干已修复，worker 普通合并主干带入、不在本分支重复改，新提交复跑全部通过。
- Seen 4×: #430 https://github.com/GigleAI/cavil-loop/pull/430#issuecomment-6820371194 · #565 https://github.com/GigleAI/cavil-loop/pull/565#issuecomment-6918496070 · #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7072353857 · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074797710

### L222
- 规则：新增跳过或提前结束条件时，逐个列出会经过它的触发入口并写明是否适用；对不该跳过的入口，用例断言动作确实执行，不只断言零写入。
- 适用：给定时、手动、诊断等多入口共用的流程加「已完成就结束」类判断时。
- 为什么：跳过条件不分入口，会让手动诊断什么都没验证就结束，而只查零写入的用例照样通过。
- 这样做是对的：#316 方案返工后手动只跑门禁独立分流，验收断言门禁确实运行、测的是新提交且零标签零页面；#673 合入推送沿用每晚的跳过判定后回退提交连快速测试也跳过，返工只让推送保留快速测试，用真实提交 A→B→C 断言推送跑快速测试、每晚仍整轮跳过；#791 为挡写入加的提前返回连拒审报告也跳过，返工拆成读结论并报告、判能否写、写三步，用「版本被拒且审核单有待解决问题」断言仍报出、对方零写入、下一轮不重复建单；#792 的「这个提交通过过没有」判断只用于每晚与手动发开发版，用例断言没出开发版的夜里照跑、已通过才跳过、推送与发版与每周不读 GitHub，运行列表或任务列表读不到时照跑。
- Seen 5×: #316 https://github.com/GigleAI/cavil-loop/issues/309#issuecomment-6739168584 · #437 https://github.com/GigleAI/cavil-loop/issues/429#issuecomment-6818518719 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075004874 · #710 https://github.com/GigleAI/cavil-loop/issues/700#issuecomment-7155976497 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147

### L257
- 规则：给开关写界面说明和文档时，按每个开关状态走完相关操作的最终结果，有条件的效果不写成无条件或与开关无关
- 适用：新增或修改开关，且它会与既有操作连锁触发时。
- 为什么：开关打开时点一条通知会连带收起其余通知，设置页仍写其余保留、与开关无关，代码复审打回。
- 这样做是对的：说明随开关状态切换，界面测试在关、开、再关三个状态下核对页面文字与实际调用。
- Seen 4×: #370 https://github.com/GigleAI/cavil-loop/pull/370#issuecomment-6784104465 · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7070955018 · #673 https://github.com/GigleAI/cavil-loop/pull/673#issuecomment-7075545311 · #697 https://github.com/GigleAI/cavil-loop/pull/697#issuecomment-7151350309

### L509
- 规则：发回应人工要求的修订版前，核对标题下第一段就是对这些要求的回答，托管提示和过程说明放在其后
- 适用：worker 按人工追加的问题或要求发修订版方案时。
- 为什么：标题后先写托管提示，人要到下一段才看到要求如何处理，方案复审打回。
- 这样做是对的：下一版标题下第一段直接写外层摘要与逐轮折叠各怎么显示，托管提示移到其后。
- Seen 4×: #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070764035 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7071129018 · #673 https://github.com/GigleAI/cavil-loop/issues/665#issuecomment-7074623407 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7503146827

### L52
- 规则：给「最多重试 N 轮」的队列设计耗尽处理时，耗尽状态要独立于上游去重状态持久保留（记为已结束），直到上游条件真正解除才删；测试叠加「上游状态持续不推进」跑过上限后至少两轮，断言不再重读或写。
- 适用：带重试上限、且入队条件依赖另一个可能持续失败的状态（如清理成功记录）的队列。
- 为什么：耗尽即删记录，清理持续失败时每轮重新入队、计数归零，上限形同虚设。
- 这样做是对的：返工后改为记「已结束」、入队保留已有值、清理成功才删，并对四个入口各做负对照。
- Seen 4×: #163 https://github.com/GigleAI/cavil-loop/pull/163#issuecomment-6671552367 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6766760320 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076525787 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7542519809

### L187
- 规则：凭已存记录跳过工作时，一旦判定本次要重做，就在任何可能失败的步骤之前作废旧记录；故障用例只改跳过检查看不到的内容。
- 适用：缓存、版本标记、完成标记等用来决定下一轮能否省掉读取或处理时。
- 为什么：旧记录只在落地成功后替换，保存失败后下一轮仍跳过重读并显示成功。
- 这样做是对的：返工后要重做的来源先作废旧记录、落地后才记新记录；用只改视图名的保存失败用例覆盖抛错与返回未写入两种结果。
- Seen 4×: #272 https://github.com/GigleAI/cavil-loop/pull/272#issuecomment-6717550942 · #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6887458246 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7080004933 · #745 https://github.com/GigleAI/cavil-loop/pull/745#issuecomment-7230310178

### L414
- 规则：方案返工要把本次改动没有引入的既有缺陷并入范围前，写明增加的改动与验证，并把一并修还是另开单交人选
- 适用：方案复审指出既有缺陷，而修它需要原需求之外的新设计时。
- 为什么：只改默认值的需求并入挂标签失败收口后连续多版打回，最后仍拆出单独设计。
- 这样做是对的：#551 第 8 版撤回挂标签命令、保持原派工说明，把先启用还是先修交人选定，缺陷另开 #562。#674 对应方案为既有清理风险多轮扩范围后交人选定移出本议题，缺陷另开 #667，交接部分随后通过方案复审。
- Seen 5×: #563 https://github.com/GigleAI/cavil-loop/issues/551#issuecomment-6911691713 · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7071454375 · #674 https://github.com/GigleAI/cavil-loop/issues/656#issuecomment-7073232995 · #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500855936 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8279274325

### L99
- 规则：开启 pipefail 的脚本做存在性判断时，不把仍在输出的命令直接接到 `grep -q` 这类找到即退出的读取方；先完整生成结果再查，并用输出多、命中靠前的用例验证。
- 适用：shell 脚本与测试入口里用管道判断某项是否存在时。
- 为什么：测试入口偶发把存在的分段报成不存在（主干原有，在 PR #916 查明），快速检查因此变红。
- 这样做是对的：返工后先列完再查；复审用同一份大夹具对拍旧新入口，并保留不存在分段应拒绝的检查。#423 一处改为单个进程直接读记录文件再判断，另一处先把命令输出完整读进变量、命令失败即退出，并用长记录与大输出替身核对有无两种输入（仅 Linux 抽取片段，真实 Mac 未验）。#709 把要查的一节先写进文件再查找，本机默认忽略 SIGPIPE 时用 `env --default-signal=PIPE` 恢复默认处理复现旧写法偶发失败。
- Seen 3×: #916 https://github.com/GigleAI/cavil-loop/pull/916#issuecomment-8015923068 · #424 https://github.com/GigleAI/cavil-loop/issues/423#issuecomment-6816932635 · #709 https://github.com/GigleAI/cavil-loop/pull/709#issuecomment-7178276370

### L266
- 规则：断言「没有写入」或「被拦住」的用例，同时断言被测步骤确实执行到（读取次数、故障已触发、判定日志等）。
- 适用：为重判、叫停、失败保护等预期什么都不做的分支写测试时。
- 为什么：两条重判用例只断言零写入，没走到第二次读取也会通过，代码复审打回。
- 这样做是对的：返工后断言文件列表与详情的读取次数、失败开关已打开或标签已出现，以及日志里的重判结论。#384 停止前重读失败的用例同时断言停止请求为零、对该分组确实查了两次、测试与记录仍在，恢复后停掉。#390 记录目录满额、计数目录中途只读等用例同时断言假 GitHub 实际收到请求，证明诊断降级没有挡住轮询。#393 停掉后不再写入的用例同时断言被拖住的调用确实发生过、普通条目照常派工。#398 点新增的仓库跳转按钮后断言收起、筛选与顺序不变，同一用例再点原区域，断言收起与筛选照常发生。#420 断言 /tmp 下没有本次编号的提示词时同时断言新目录里确有文件，建不出目录不派工的用例配目录能建时照常派工、翻标签的对照。#436 搜索框里按三个新组合键断言零写入，同一框里按 Ctrl+R 断言同步确实触发，证明按键到达了。#483 断言打开摘要零请求时，同一用例先后断言摘要、PR 行、状态与标签确实出现。#553 请求改为串行后重选扣住点，并断言旧一轮三个列表全部成功、旧轮次结束时新一轮已存完且手动刷新确实整读了看板（负对照是否重新变红在合并时未验证）。#729 触屏用例原先把离开事件发给旁边的按钮，返工改用真触屏点被测按钮本身，先断言浏览器发出的触屏进出事件到达挂离开处理的外层，再断言过了收起延时面板仍开着。#759 返工后用开关全关、全开两组派工提示词做验收，同时断言三个功能段在全开组都在、全关组都不在，证明两组确实处在声称的配置。#833 断言较新评论的勾选没有被代发时，同时断言两个作者的权限确实向假 GitHub 查过。#874 断言打开选择框后详情不横移时，同一用例先断言触发按钮确实靠近右边缘，并断言选择框可见且完整在浮窗内。
- Seen 4×: #383 https://github.com/GigleAI/cavil-loop/pull/383#issuecomment-6810533715 · #563 https://github.com/GigleAI/cavil-loop/pull/563#issuecomment-6917215687 · #729 https://github.com/GigleAI/cavil-loop/pull/729#issuecomment-7191004324 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8279999350

### L425
- 规则：交付说明、文档或核对表写某情形会被拦下或作废时，先用真实入口用例走到该情形；没走到就写未验证。
- 适用：返工回复、PR 正文和运维文档里声称保护行为时。
- 为什么：回复声称换掉调试陷阱后指纹作废，代码并未实现，复审才发现旧值仍放行。
- 这样做是对的：补上加载后的检查，并对替换、清除、关闭三种写法各跑一次真实轮询，断言不放行、去掉后恢复；#795 应急步骤里「删设置即可拦住」「停主进程后不会再送审」被复现推翻后，撤掉停进程步骤，改为停用后续轮次、等相关进程全部结束再核对日志，并用合并前的旧脚本走到送审子进程仍存活的时点（真实 launchd 未验）；#966 最终把「不会从 `main` 重来」限定到逐处让单步外部命令失败扫过的三种情形，写明两步同时出错、输出不全未试，并附扫描脚本与命中口径。
- Seen 8×: #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6936998694 · #696 https://github.com/GigleAI/cavil-loop/pull/696#issuecomment-7151559127 · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7195607263 · #790 https://github.com/GigleAI/cavil-loop/pull/790#issuecomment-7267835287 · #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7294481509 · #827 https://github.com/GigleAI/cavil-loop/pull/827#issuecomment-7412920245 · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8293276562 · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8309227200

### L555
- 规则：PR 增删浏览器、整套等慢测试时，测试证据折叠块第一行写明「慢测试：新增 N 条，删除 M 条」。
- 适用：本 PR 增加或删除了慢测试时。
- 为什么：缺这一行，复审和复盘无法直接核对慢测试增减和是否写重。
- Seen 29×: #729 https://github.com/GigleAI/cavil-loop/pull/729 · #735 https://github.com/GigleAI/cavil-loop/pull/735 · #742 https://github.com/GigleAI/cavil-loop/pull/742#issuecomment-7216724869 · #748 https://github.com/GigleAI/cavil-loop/pull/748 · #754 https://github.com/GigleAI/cavil-loop/pull/754 · #756 https://github.com/GigleAI/cavil-loop/pull/756 · #761 https://github.com/GigleAI/cavil-loop/pull/761 · #766 https://github.com/GigleAI/cavil-loop/pull/766 · #769 https://github.com/GigleAI/cavil-loop/pull/769 · #770 https://github.com/GigleAI/cavil-loop/pull/770 · #775 https://github.com/GigleAI/cavil-loop/pull/775 · #781 https://github.com/GigleAI/cavil-loop/pull/781 · #782 https://github.com/GigleAI/cavil-loop/pull/782 · #789 https://github.com/GigleAI/cavil-loop/pull/789 · #790 https://github.com/GigleAI/cavil-loop/pull/790 · #805 https://github.com/GigleAI/cavil-loop/pull/805 · #814 https://github.com/GigleAI/cavil-loop/pull/814 · #816 https://github.com/GigleAI/cavil-loop/pull/816 · #833 https://github.com/GigleAI/cavil-loop/pull/833 · #835 https://github.com/GigleAI/cavil-loop/pull/835 · #843 https://github.com/GigleAI/cavil-loop/pull/843 · #844 https://github.com/GigleAI/cavil-loop/pull/844 · #863 https://github.com/GigleAI/cavil-loop/pull/863 · #869 https://github.com/GigleAI/cavil-loop/pull/869 · #874 https://github.com/GigleAI/cavil-loop/pull/874 · #879 https://github.com/GigleAI/cavil-loop/pull/879 · #883 https://github.com/GigleAI/cavil-loop/pull/883 · #886 https://github.com/GigleAI/cavil-loop/pull/886 · #888 https://github.com/GigleAI/cavil-loop/pull/888

### L156
- 规则：用历史记录证明「本轮已完成」时，写明记录何时绑定所属轮次、返工后怎样失效，并用返工未交付、旧产物迟到落地两条跨轮用例验收。
- 适用：方案用合并记录、标记或事件编号判断前置或阶段是否完成时。
- 为什么：旧合并记录在返工后复活，旧 PR 在新一轮派工后才合并又被记成新一轮交付。
- 这样做是对的：无法可靠归属时撤掉推定凭据，改用明确状态并把代价交人选择；#745 把启动记录绑到本次工作窗格的进程号，旧记录删不掉、新记录写不进时也不再证明本次开工，跨轮用例保留残留记录并配正常替换对照。
- Seen 5×: #246 https://github.com/GigleAI/cavil-loop/issues/233#issuecomment-6704863906 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069257028 · #745 https://github.com/GigleAI/cavil-loop/issues/744#issuecomment-7228602633 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7496576457 · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459

### L495
- 规则：配图发到公网或把现场数据写进公开评论前，逐张逐段核对只含公开或合成内容，包括其他仓库的名称、条目标题与编号。
- 适用：方案、PR 或评论要配图或引述现场数据，而现场可能含非公开内容时。
- 为什么：首版方案的两张图带出非公开仓库的条目标题，被方案复审打回并撤图。
- 这样做是对的：改用合成的公开数据在本机真实客户端里截改前图，撤下旧图并去掉旧评论里的图片链接。#651 带登录态界面的旧图不按一般旧图保留，删除后核对原地址返回 404。#824 的方案打回后，请人贴日志前改为先用命令只留诊断字段、来源换编号、条目引用换占位，人过目再贴，复审用假记录复跑确认不含私有标识。
- Seen 5×: #641 https://github.com/GigleAI/cavil-loop/issues/636#issuecomment-7058013319 · #655 https://github.com/GigleAI/cavil-loop/issues/651#issuecomment-7070729435 · #825 https://github.com/GigleAI/cavil-loop/issues/824#issuecomment-7408970498 · #831 https://github.com/GigleAI/cavil-loop/issues/830#issuecomment-7434915302 · #860 https://github.com/GigleAI/cavil-loop/pull/860

### L466
- 规则：方案要为某类极端情形加专门保护时，第一版就把它依赖的使用前提（如人会不会改 agent 写的内容）单独交人确认，人认定不发生的不设规则。
- 适用：保护只在某种人工操作发生时才有意义，且代码和文档查不出人会不会这样做时。
- 为什么：覆盖、冻结、迟到请求的规则补了多版仍被找出新变体，维护者说明人不改 agent 评论后整套删掉。
- 这样做是对的：第 13 版按维护者回复删掉指纹核对与冻结规则，改为写不成就退回简单做法，补齐写前核对后第 15 版通过。
- Seen 3×: #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7054357463 · #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069685021 · #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7496485295

### L448
- 规则：界面范围或样式的拍板题，发出前逐个候选项核对都配了样例图，含保持现状的那一侧。
- 适用：方案里有两个以上界面范围、样式或版式候选项时。
- 为什么：只给推荐项配图，人无法比较其他选项的实际样子，方案复审打回。
- 这样做是对的：#591 修订版给三个选项各配「改的那处改后图加不改那处现状图」。
- Seen 3×: #596 https://github.com/GigleAI/cavil-loop/issues/591#issuecomment-7034376728 · #638 https://github.com/GigleAI/cavil-loop/issues/633#issuecomment-7057686301 · #843 https://github.com/GigleAI/cavil-loop/issues/841#issuecomment-7498265436

### L310
- 规则：方案把某个外部状态当终态而停止跟踪前，列出离开该状态和该状态下继续变化的路径，逐条写明自动发现方式与验收。
- 适用：方案为省请求而对已关闭、已完成、已合并的对象停止查询或长期沿用缓存时。
- 为什么：首版方案读到关闭就不再查，重开和关闭后的新评论会一直漏掉。
- 这样做是对的：修订版改为已结束的降频继续查，验收补重开、关闭后新评论、读失败后恢复三条。
- Seen 3×: #415 https://github.com/GigleAI/cavil-loop/issues/397#issuecomment-6812863657 · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7080004933 · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459

### L369
- 规则：开 PR 或改写正文后，查 GitHub 记录的本 PR 合并会关闭的 issue，须与关联行一致；举例时不写关闭关键词紧跟井号编号的原样。
- 适用：PR 正文提及 issue 编号（含测试数据、关联规则示例）时。
- 为什么：描述夹具的文字被当成关闭关系，多轮复审没有指出。
- 这样做是对的：改成「用关闭关键词再写一次 70 号」后查询关闭列表为空，正文只留 Refs。
- Seen 3×: #486 https://github.com/GigleAI/cavil-loop/pull/486#issuecomment-6844980573 · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7059136455 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7537893175

### L507
- 规则：写交接条目的标签步骤时，先加上并确认新的挡工标签，再摘旧的，任一时刻至少挂一个。
- 适用：文档、提示词或脚本让人或 agent 手动或自动换流程标签时。
- 为什么：先摘处理中标签再挂人工标签，中间自动捞取可能再次派工。
- 这样做是对的：手册改为先挂人工标签、刷新确认，再摘处理中标签；没挂上就不摘。
- Seen 3×: #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7074153337 · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074879881 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7513596042

### L613
- 规则：复审通过或交人合并前，等实际运行本 PR 新增或改动测试的远端检查项出结果并读过；等不到就在折叠区外写明此刻不能合并
- 适用：PR 新增或改动了在远端检查里运行的测试，而交付时该检查项还在排队或运行。
- 为什么：复审照实写了检查未跑完仍判通过，随后红在本 PR 的新测试上，到人代为合并时才发现。
- 这样做是对的：返工后的复审下载运行该测试的分片日志，核对通过与失败数后才放行；#848 前两轮复审时分片仍在运行并照实列出，终审现查 8 个分片与汇总检查全部通过后才给通过结论。
- Seen 5×: #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7506615017 · #827 https://github.com/GigleAI/cavil-loop/pull/827#issuecomment-7413269386 · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7537864298 · #860 https://github.com/GigleAI/cavil-loop/pull/860#issuecomment-7514979280 · #881 https://github.com/GigleAI/cavil-loop/pull/881#issuecomment-7730381170

### L261
- 规则：写解释某条目为何出现的提示文字时，按能触发它的每种情形和层级逐一核对措辞成立，并在多层用例里断言文字。
- 适用：界面提示、说明文字要解释条目出现或被特殊显示的原因时。
- 为什么：提示按直接子项写成「父项符合」，套到孙项上会把没命中的中间项说成命中。
- 这样做是对的：改为「因上层有命中的 issue 而显示」，并用子、孙两层用例核对提示；依赖图指南与 PR 正文漏了一种入图情形后，返工把「自己有登记的等待方」与「只被点名的前置」分开写明各自条件；#886 把「已关闭条目都不读」改为按实际补读条件列出显示「—」的三种原因，读取行为不变，并补一条已关闭但仍待人处理的条目经真实读取入口读出回复人和时间的用例。
- Seen 4×: #371 https://github.com/GigleAI/cavil-loop/issues/368#issuecomment-6783145437 · #528 https://github.com/GigleAI/cavil-loop/pull/528#issuecomment-6870627290 · #886 https://github.com/GigleAI/cavil-loop/pull/886#issuecomment-7763655399 · #888 https://github.com/GigleAI/cavil-loop/pull/888#issuecomment-7827885173

### L212
- 规则：改默认值的方案默认只作用于没存过该值的设置；要覆盖已存值（含空值）须做成须勾选的题交人，不由 agent 定为默认行为。
- 适用：方案修改配置、偏好等默认值，而已有安装存着旧值时。
- 为什么：存下的空值分不清是人清空还是从没写过，升级时填上会推翻人已保存的选择。
- 这样做是对的：#306 方案返工后取消升级填写，只给缺该字段的设置用默认值，覆盖旧空值列为须人明确选择的选项；#772 默认开改默认关时只让没存过和读不懂的值按关处理，存过的开关照旧，并写明开发版里没动过这一项的人会变成关闭及如何重新开启；#888 对应方案打回后取消把存着旧默认的客户端一次性切到新分列，只改新装默认、已存合法值原样读回，并在 PR 正文可见区写明老用户要自己选一次。
- Seen 3×: #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737274915 · #583 https://github.com/GigleAI/cavil-loop/issues/582#issuecomment-6961674653 · #888 https://github.com/GigleAI/cavil-loop/issues/887#issuecomment-7826592459

## 待确认

## 观察中

### L5
- 规则：合并 base 之后，列出 base 新增的横切约定（写身份、命令行参数、路径写法等），逐一核对它们落到了本 PR 新增的代码路径上；git 没报冲突不等于没有遗漏。
- 适用：PR 合并或 rebase 过 base 之后。
- 这样做是对的：#174 合主干后按 #171 的新约定改徽章测试等待条件；#623 保留两行入口登记并重跑测试；#199 合主干后盘点全部弹窗，给没走公共确认框的快捷键列表补同一标记和窗口用例；#200 合主干后改用新颜色变量、按窄窗口用例挪按钮，并核对新增提示条与讨论框脚本是否接键；#219 合主干后按并行测试新约定换掉会撞固定路径的夹具编号，并两份同时跑；#220 合入 #222 后把「加入哪些看板」收成对话框勾选一个来源，同步改旧单测与负对照指向并重跑默认回归；#249 合入后台新建后把「是否记住选项」移到创建成功处判定、退回草稿带上交接选择，重跑全量界面测试查出新用例断言过早并改掉；#282 合主干后按「不再新增负对照」的新约定删掉本分支已加的 7 个条目，重跑类型检查与默认回归（自报）；#300 解测试文件末尾冲突时两边用例都保留、核对未删主干行，确认本分支不涉及主干改过的拖放接口，合并后重跑类型检查与全部测试，复审在同一提交复跑通过；#308 合主干后删掉会让吸顶泳道标题失效的定位声明、把界面测试选择器改到新类名并重跑测试；#498 合主干带入 ⌃⌘ 组合键后，本分支的录键、存储、撞车判断和系统保留键一并跟上并补用例，复审在合并后的提交复跑通过；#501 合主干解 3 个文件的冲突后，写明主干带来的新约定（结果改由通知区显示、快捷键可自定义）对本分支新用例的影响，重跑类型检查、单测、相关窗口用例与文档检查通过，复审在同一提交复跑一致；#844 合主干带入「分组行隐藏重复标签」后，在 git 没报冲突的表格代码里也核对该约定，只在默认分组时隐藏、换分组后保留，单测与界面用例各补断言，下一轮复审通过。
- Seen 2×: #26 https://github.com/GigleAI/cavil-loop/pull/26#issuecomment-6050113829 · #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7275165599

### L9
- 规则：判定人工是否已拍板，落到具体评论 URL、时间戳和正文核对，不凭「最新评论是自己发的」或「label 已翻回」推定；只有 relabel 时写「未见书面确认，按默认项执行」，查不到勾选编辑者就写「出自谁未验证」。
- 适用：复盘、审计、派工判断人工意图时。
- 这样做是对的：#68、#132、#150、#171 等明写无书面确认、勾选人未验证，按默认执行，不把 relabel 当授权；#909 查标签记录后未把留言当成重打标签；#220 按 GitHub 编辑记录核到方案勾选的时间与编辑者后照勾选实现；#435 方案发出前打上的派工标签未当作对方案的确认，改交方案复审。
- Seen 1×: #30 https://github.com/GigleAI/cavil-loop/pull/30

### L29
- 规则：把历史引用迁移成计数、且计数会触发自动升级或打回时，先定「什么算一次发生」的判据（被引用、做对、同一原文重复都不算），再用同一判据对全部计数项重扫一遍，迁移表逐行列报告行号与原文，并列出未计入项及原因。
- 适用：迁移或批量重算 Seen、统计类经验时。
- 为什么：定口径后仍把做对的案例算成错误；程序只能查链接与 PR 号。
- Seen 1×: #62 https://github.com/GigleAI/cavil-loop/pull/62#issuecomment-6138466382

### L30
- 规则：新旧布局并存的兼容改造里，选用哪一套按每个已有资源自己的登记或绑定决定，只有全新创建才看整机装了哪套；测试必须含「先有旧资源、再装新组件」的跨轮场景。
- 适用：改名、迁移过渡期，新旧单元、目录或配置同机共存时。
- 为什么：仅凭新单元文件存在就整机改读新目录，旧预览消失，端口可被重复登记。
- 这样做是对的：返工后认主、列表、注销同时查新旧目录，启动读单元绑定的登记，跨轮测试对上一版变红。
- Seen 1×: #72 https://github.com/GigleAI/cavil-loop/pull/72#issuecomment-6283696025

### L32
- 规则：交接调度任务时先启用并启动新任务，确认成功后再停旧任务；故障注入测试覆盖新任务启用失败、启动失败、旧任务停用失败，验证无需人工也有下一轮。
- 适用：定时任务、后台服务的改名或迁移交接。
- 为什么：PR #73 初版先停旧再启新，新任务启动失败后旧新任务都不在运行，没有下一轮能恢复迁移。
- Seen 1×: #73 https://github.com/GigleAI/cavil-loop/pull/73#issuecomment-6284402396

### L33
- 规则：可重复运行的入口（安装、迁移后重装）只在没有已有状态时才初始化，已有状态必须原样保留；测试逐字节核对迁移前后及重复运行后的状态。
- 适用：安装脚本、种子/初始化步骤与迁移流程相邻时。
- 为什么：PR #73 初版在迁移成功后，安装脚本又无条件初始化，把已读评论记录冲成空表；该初始化问题在已装项目重跑安装时本就存在。
- Seen 1×: #73 https://github.com/GigleAI/cavil-loop/pull/73#issuecomment-6284530867

### L35
- 规则：检查「任意时刻最多一段可见」这类时序属性时，把全部动画的切换时间合并、按恒定小区间逐段判定，不靠固定间隔采样；并配一个短于旧采样间隔的短暂错误用例。
- 适用：为动画、定时切换等离散时序行为写自动检查时。
- 为什么：每 0.05 秒采样的检查器漏过 0.01 秒的额外闪现。
- 这样做是对的：返工后按全部切换点切段，补短暂错误负对照并对拍上一版检查。
- Seen 1×: #77 https://github.com/GigleAI/cavil-loop/pull/77#issuecomment-6355385064

### L39
- 规则：用备份恢复前，先在持锁后、任何停止或写入之前核对备份记录的端口、内容里的端口，以及当前登记仍是当初留下的那一份；对不上就拒绝并保持所有状态不变，测试逐字节核对。
- 适用：提供备份换回、回滚类命令时。
- 为什么：PR #79 的换回命令接受另一端口的备份，覆盖了无关项目的登记并报告成功。
- Seen 1×: #79 https://github.com/GigleAI/cavil-loop/pull/79#issuecomment-6356247734

### L42
- 规则：对会杀会话、转人工等有破坏性后果的自动处置，识别条件必须基于界面结构或状态（标题、选项行、末行底栏等同时满足），不能只凭一个短语；并配「真实弹框应拦下」和「正常输出引用同样文案应放行」的对拍。
- 适用：通过屏幕内容、日志文本判断子进程状态并据此处置时。
- 为什么：整屏压成一行匹配短语，讨论该功能的任务自身会被杀会话并转人工。
- 这样做是对的：返工后用两个 CLI 的真机截屏定结构，并有对话引用整段确认框仍放行的真实派工场景。#740 返工后要求非 0 退出且最后一行从行首匹配，配正常退出引用报错、旧报错后另有错误两类放行用例。#970 对应方案不看屏幕，改认 agent 自己写的对话记录末行结构化报错且须晚于本次启动，引用、别的错误码、没写完、更早的报错、后面有新一轮都配放行用例。
- Seen 2×: #110 https://github.com/GigleAI/cavil-loop/pull/110#issuecomment-6567995152 · #740 https://github.com/GigleAI/cavil-loop/pull/740#issuecomment-7215051943

### L43
- 规则：为模仿外部系统行为（内核路径解析、CLI 判定）的实现写测试时，标准答案取自该系统的真实行为（真实打开、真实 CLI），不用另一个模仿实现或字符串化简结果作参照。
- 适用：路径解析、外部规则复刻的对拍测试。
- 为什么：以非严格 `os.path.realpath` 作参照，放过了内核会拒绝的路径，两个实现一起漏。
- 这样做是对的：返工后同一布局建两份，一份交给被测函数，一份让内核真实以写方式打开，逐条对上；#189 返工后发版脚本的验签与更新插件自用的验签库按同一批 7 种输入逐条对拍；#417 用单字节区域设置让 Linux bash 复现 macOS bash 3.2 的读法，每个例子以真 bash 是否实际报错为准，含外层退出 0、只在内部报错的情形；#592 每个单文件小程序先确认在原目录能用真编译器编过，再要求「副本编不过」与「副本漏了它读的文件」一致；#677 手写的 Markdown 读法用合成正文与 GitHub 渲染接口对拍，仓库自带解析库与 GitHub 不一致处以 GitHub 为准（随机对拍结果为自报，只覆盖生成的输入）；#817 返工后假 GitHub 的树条目形状按真实接口的普通文件、链接、子模块等返回构造，其中链接与普通文件的模式经复审独立查询一致；#871 的编号解码用公开仓库抓取的真实编号与全局标识对及两边响应作固定样本，运行时再与原接口已给出的记录逐条核对，对不上就判不了。
- Seen 2×: #110 https://github.com/GigleAI/cavil-loop/pull/110#issuecomment-6568519638 · #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512

### L45
- 规则：写文件前的前置解析（真实路径、依赖工具）失败时，必须拒绝写入并向调用方返回失败，不得回退到未解析的原输入继续做破坏性写入，也不得打印成功日志。
- 适用：对软链接、外部配置做原子替换等写入的函数。
- 为什么：软链接解析失败后沿用原路径做原子替换，拆掉了软链接却返回成功。
- 这样做是对的：#389 令牌替换脚本起不来或中途出错时各日志入口都不回退写原文，测试用两种坏法逐个入口断言没有原文。
- Seen 1×: #110 https://github.com/GigleAI/cavil-loop/pull/110#issuecomment-6567995152

### L46
- 规则：多个项目或脚本共写同一份用户级配置文件时，不要把「同目录临时文件 + 原子替换」当并发保护；互斥按配置文件真实路径划分，持锁后才读、判断、写，并配受控交错测试；对不认锁的外部写入者，披露保证不了的边界。
- 适用：往多项目共享的用户配置（agent 配置、登记文件）里补写记录时。
- 为什么：PR #110 方案阶段的写法在两个项目同时补记录时，后替换的把先替换的抹掉，两个调用都返回成功。
- 这样做是对的：#605 返工后新文件只从一份快照生成，替换前后与快照比对，同一项目的两条命令共用一把锁；编辑器在最后核对与改名之间保存仍查不出，这一边界写进中英运维文档并由维护者选择接受。
- Seen 2×: #110 https://github.com/GigleAI/cavil-loop/issues/108#issuecomment-6567462670 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7041341367

### L48
- 规则：把运维者配置的值（地址、请求头等）交给 curl、shell 等带展开或转义语义的工具时，测试里必须有一条含该工具元字符的输入（如 `[1-2]`、`{a,b}`），真跑并断言对端实际收到的请求。
- 适用：向外部地址发请求、拼装命令行或配置文本的脚本。
- 为什么：curl 默认展开 `[1-2]`，一次叫醒发多次请求并误报失败，全套测试仍绿。
- 这样做是对的：返工后在共享函数加 `--globoff`，叫醒与结果通知两条真实路径用同一含元字符的地址各补断言，去掉保护后两边都变红。#732 返工后测试脚本改由参数接收路径和网址，临时目录名固定带单引号和空格（Windows 上尚未实跑）。
- Seen 2×: #101 https://github.com/GigleAI/cavil-loop/pull/101#issuecomment-6544006826 · #732 https://github.com/GigleAI/cavil-loop/pull/732#issuecomment-7190898546

### L49
- 规则：给慢速或重复性检查（如负对照）加「默认跳过」开关时，把开关判断放在第一个复制、改文件、建沙盘等准备步骤之前，并在关闭模式下用副作用计数（建了几个沙盘）断言准备确实没执行，不只断言汇总文字。
- 适用：新增或修改带开关、可跳过的测试入口，尤其是多个测试各自接入同一开关时。
- 为什么：PR #104 初版把 `mutation_gate` 放在 `expect_red()` 内，三个提示词测试在默认模式仍建了 13、16、12 个沙盘并改模板，汇总却显示「跳过」。
- 这样做是对的：PR #104 返工后用 `neg_sandbox` 先过开关再建沙盘，断言默认模式沙盘数为 0。PR #105 解冲突后新增负对照逐项先在主 shell 调 `mutation_gate`。
- Seen 1×: #104 https://github.com/GigleAI/cavil-loop/pull/104#issuecomment-6551273717

### L50
- 规则：为「完整清单」类断言确定预期集合时，从被测代码枚举全部项（含所有可选开关打开后的结果），不以参考数据源（如线上现有列表）的数量代替；预期清单逐项断言名字、值和总数。
- 适用：方案或测试要覆盖一张由代码生成的表（标签、配置项、模板写入点）时。
- 为什么：PR #131 方案首版按本仓库已有的 11 个标签设计测试，安装脚本全开关实际生成 13 个，被方案复审指出。
- 这样做是对的：修订版列出 13 项完整预期表并核对源码定义，实现后旧主干上新测试 13 通过/3 失败。#781 返工后不再只量顶栏和视图栏的按钮，改为量各页面屏上全部可见按钮的实际宽高。
- Seen 2×: #131 https://github.com/GigleAI/cavil-loop/issues/130#issuecomment-6618821176 · #781 https://github.com/GigleAI/cavil-loop/pull/781#issuecomment-7249835740

### L51
- 规则：新增或改动较慢的测试文件后，交付前复跑测试入口自身的分组检查（`bash tests/run.test.sh`），并按实测更新过时的参考时间，不放宽阈值。
- 适用：新增测试文件，或某个测试文件明显变慢的 PR。
- 为什么：PR #163 新增测试使 CI 分片总量变化，requester-bot 的参考时间已过时，分组检查在 CI 变红，功能测试却全绿，被 daemon 打回一次。
- Seen 1×: #163 https://github.com/GigleAI/cavil-loop/pull/163#issuecomment-6672107653

### L53
- 规则：约定「只和某些域名通信」的客户端，对详情、预览等加载外部内容的入口，要在真实窗口里记录实际发出的网络请求，断言允许的域名发出、禁止的域名零请求；不能只断言内容安全策略字符串。
- 适用：桌面或网页客户端渲染 GitHub 返回的 HTML、图片、媒体时。
- 为什么：放开任意 HTTPS 图片，只检查策略字符串的测试全绿。
- 这样做是对的：PR #150 返工后页面策略加主进程请求过滤双层限制，并用请求记录做正反断言。PR #171 在真实窗口记录请求，头像域名有请求、图片代理与附件零请求，并配改回通配的负对照。PR #271 放行一个新域名时在真实窗口记录请求，仓库文件图片有请求并显示、仿冒地址零请求。
- Seen 1×: #150 https://github.com/GigleAI/cavil-loop/pull/150#issuecomment-6662127445

### L55
- 规则：新增 CI 或把测试搬到干净机器前，用最小环境模拟预检：固定时区、不带全局 git 配置，并在测试里显式指定假仓库的分支名、清除外层 CI 变量；首次真实 CI 的失败逐个查明是测试依赖开发机还是产品问题。
- 适用：把本机手动跑的测试首次接入 CI，或新增会建临时 git 仓库、读时间的测试时。
- 为什么：PR #121 首次 GitHub 运行 5 个测试失败：假仓库跟随本机默认分支、夹具时区跟随本机、外层 CI 变量漏进被测运行。
- 这样做是对的：PR #121 逐处单列修改，只改环境准备、未改断言，并补本机模拟命令。PR #201 返工后让负对照执行器自备界面产物和图标，按干净签出的目录形状用假 node 验证先构建后逐项、构建失败零执行。
- Seen 2×: #121 https://github.com/GigleAI/cavil-loop/pull/121 · #201 https://github.com/GigleAI/cavil-loop/pull/201#issuecomment-6686766215

### L56
- 规则：需要比较多个来源的授权或证据时，先保留全部有效候选，逐条应用最终条件（先后、身份），再取结论；不要先压成单个"最新"候选再比较。
- 适用：授权、叫停等需要跨来源比较时间或顺序的判断。
- 为什么：PR #132 先把 issue 和 PR 两处授权压成一条，同一秒时保留 issue 那条，PR 内明确在后的授权被丢掉，托管误停。
- 这样做是对的：PR #132 修复后保留全部成立的授权，逐条与最后一次 `pending/human` 比较，并按来源、同秒或不同秒、PR 内先后列成 6 行对拍。
- Seen 1×: #132 https://github.com/GigleAI/cavil-loop/pull/132#issuecomment-6626707181

### L61
- 规则：对「先移除再添加才会触发通知」这类多步写操作，每步写后读回并断言中间状态，注入「返回成功但不生效」的故障；只断言调用顺序不算验证。
- 适用：依赖状态变化事件（指派、标签）触发外部动作的脚本。
- 为什么：PR #96 初版移除 assignee 假成功时仍退出 0 报叫醒成功，测试只检查 DELETE、POST 的顺序。
- Seen 1×: #96 https://github.com/GigleAI/cavil-loop/pull/96#issuecomment-6538371153

### L63
- 规则：「标记触发一次动作、动作成功后再清标记」的流程里，清标记失败时必须让「该标记已用过」可持久识别，下一轮只重试清理，不得重复执行动作；测试连跑清理持续失败再恢复的多轮，断言结果不变。
- 适用：重开计时、一次性补偿、重试队列等依赖残留标记的跨轮状态。
- 为什么：PR #170 初版在写好新开始时间后吞掉清标记失败，下一轮只见标记仍在，又重新计时，恰在新开始时间合并的任务被永久跳过。
- 这样做是对的：PR #170 返工后把标记存进时间文件记作已用过，用例连跑 4 轮开始时间不变。
- Seen 2×: #170 https://github.com/GigleAI/cavil-loop/pull/170#issuecomment-6676039125 · #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6810893686

### L79
- 规则：删除一套工具或脚本前，全仓搜索它的路径与命令名，把实际执行它的入口（工作流步骤、包脚本、路径筛选、专用测试、登记与说明）逐项列进删除清单，验收含「现行检查不再调用已删工具」的残留扫描并贴出命令输出。
- 适用：方案或 PR 要整套退役测试工具、脚本、工作流时。
- 为什么：PR #692 删除方案首版删了工具目录，却漏了真正执行该脚本的检查步骤，照做会让检查报文件不存在。
- 这样做是对的：PR #692 终版按调用入口列删除表，以带排除项的 `git grep` 作验收，剩余命中逐条说明；#210 删专用测试时连同专用配置、说明与注释引用一起清，残留搜索结果写进 PR 正文，复审复跑无匹配。
- Seen 1×: #692 https://github.com/GigleAI/cavil-loop/issues/684#issuecomment-7091985949

### L81
- 规则：daemon 按轮增量处理外部列表（新建的 issue / PR 等）时，用持久化的进度位置分页读到上次进度为止，进度只推进到连续处理完的条目；不用「最近 N 条」固定窗口，验收含超过一页的积压和失败条目被挤出首页后恢复。
- 适用：方案或实现里每轮扫描新增条目、且每条只处理一次的自动化。
- 为什么：PR #695 方案首版只读最近 30 条，挤出窗口的条目永远漏掉，还可能把人删掉的指派加回。
- 这样做是对的：PR #695 终版按编号续读，读不到的条目只挡进度不拖累后续，超 30 轮降频不放弃，测试覆盖超页积压与恢复补指派。
- Seen 2×: #695 https://github.com/GigleAI/cavil-loop/issues/690#issuecomment-7150073832 · #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6782833710

### L82
- 规则：方案里凡是「每轮重算、把结果写进会留存的配置或状态」的功能，要写明条件不再成立（开关关掉、资格撤销、无人合格）时如何撤销上一轮写入的值，并区分「读取失败保留」与「确定退出撤销」；验收含「先成立并生效、再改条件、再执行」的跨轮场景。
- 适用：设计按条目或按轮写入持久配置（git 配置、登记文件、标签）的自动化时。
- 为什么：PR #701 方案首版在无人合格或开关关闭时「不写」，旧负责人署名继续生效，还会拼出混合身份。
- 这样做是对的：PR #701 修订版用表定义找到人、确定没人、判不了三种写法，验收 7 种跨轮退出并断言作者与提交者姓名、邮箱；#264 返工后读取侧也按当前上限判到期，用真实写入路径先按旧配置写状态、再换配置运行，新用例套修复前提交 4 条变红（自报）。
- Seen 2×: #701 https://github.com/GigleAI/cavil-loop/issues/699#issuecomment-7151828324 · #264 https://github.com/GigleAI/cavil-loop/pull/264#issuecomment-6714894394

### L88
- 规则：验证「内容没丢」的对拍（新旧或往返比较）只还原被测变换明确加上的转义与分栏格式，比较前不删除、不归一化可能属于原文的字符。
- 适用：换排版、转义、序列化或拆分字段后做保真核对时。
- 为什么：PR #900 首版对拍比较前先去掉了竖线，末尾竖线被删的缺陷查不出来，却声称文字一个不少。
- 这样做是对的：返工后把表格拼回登记格式，与原文逐字比较。
- Seen 2×: #900 https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7937646499 · #659 https://github.com/GigleAI/cavil-loop/pull/659#issuecomment-7071797083

### L104
- 规则：方案承诺时限类行为时，验收写明起点、时限、通过判据和超时即失败；进程存活、发出节拍或有日志不算通过，只记录项与判失败项分开列。
- 适用：方案含后台同步、定时提醒等须在限定时间内完成的行为时。
- 为什么：验收写成「若干分钟内完成、只记录」时，超时或检查失败都拦不住交付。
- 这样做是对的：#169 修订为隐藏窗口后挂标签，120 秒内须完成新一轮同步并发出通知请求，超时检查变红。
- Seen 2×: #173 https://github.com/GigleAI/cavil-loop/issues/169#issuecomment-6675747844 · #189 https://github.com/GigleAI/cavil-loop/issues/184#issuecomment-6679668219

### L105
- 规则：安装工具链、新增下载来源等扩大执行环境权限的事项，必须等人明确选择，不设「不勾即执行」的默认项，托管条目同样适用。
- 适用：方案需要在运行 agent 的机器上安装软件或访问平常不连的地址时。
- 为什么：方案默认不勾就安装编译工具并从 GitHub 以外下载，被托管复审打回。
- 这样做是对的：#169 改为不勾不装、不开工，人勾选批准后才安装。#939 借用派工服务的登录跑两次小测试做成无默认项的勾选题，写明只限这两次、不查看不打印不另存凭据内容，人勾选后才使用。
- Seen 1×: #173 https://github.com/GigleAI/cavil-loop/issues/169#issuecomment-6675842420

### L112
- 规则：给发版或放行门槛写产物校验时，校验消费端实际会校验的内容，不只比编号、版本等元数据；用「改内容但元数据不变」的坏样本证明会拦。
- 适用：发版、上线、合并前对产物做自动校验时。
- 为什么：门槛只比签名里的密钥编号，签后改过的包照样生成发版说明。
- 这样做是对的：返工后用公钥对包内容和可信注释真正验签，三类篡改都拒绝生成。
- Seen 1×: #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6684503727

### L113
- 规则：请人提供文件内容、命令输出或补做步骤之前，先只读检查工作区、仓库配置和可查的服务端状态，确认那一步是否已经做过。
- 适用：人在本机或网页执行步骤后，agent 接手收尾时。
- 为什么：公钥早已写进本 PR 工作区的配置，agent 没查就请人再贴一次，多一轮往返。
- 这样做是对的：查到未提交的公钥改动后，用人贴出的签名验证配套，再直接提交。
- Seen 1×: #189 https://github.com/GigleAI/cavil-loop/pull/189#issuecomment-6695345664

### L127
- 规则：复审发结论评论和翻标签前重读人工评论与勾选，有新增内容就按新内容重新判断。
- 适用：读料到发结论之间有时间间隔的方案复审和代码复审。
- 为什么：方案复审期间人追加了执行时点要求，先发出的通过结论遗漏了它，事后才更正。
- 这样做是对的：代码复审发送前重读，发现新增人工评论并直接纳入打回项。
- Seen 1×: #201 https://github.com/GigleAI/cavil-loop/issues/195#issuecomment-6685821397

### L129
- 规则：人在运行中的会话里直接插话缩小验证范围时，首次交付就在 PR 上写明指示来自会话插话、跳过哪些检查、实际跑了哪些。
- 适用：跳过负对照、打包等原定验证，且 GitHub 上没有对应的人工文字时。
- 为什么：正文只写「按维护者指示」，复审在评论里找不到依据，无法核实。
- 这样做是对的：返工评论写明指示没有书面记录、来源是会话插话，复审按实际执行范围下结论。
- Seen 2×: #203 https://github.com/GigleAI/cavil-loop/pull/203#issuecomment-6687083349 · #531 https://github.com/GigleAI/cavil-loop/pull/531#issuecomment-6875615980

### L131
- 规则：方案决定免做负对照等保护测试前，按改动里的每项行为逐条对照项目约定的必做类别（如计数、去重），不按整个改动是纯展示一笔豁免。
- 适用：写或修订方案的测试计划、决定某类测试是否需要时。
- 为什么：含去重计数的改动被整体当作纯展示，漏掉负对照计划，方案被复审打回。
- 这样做是对的：#213 修订版补计算层与界面层的计数负对照，普通回归同时断言同一条目两处出现、只计一次。
- Seen 2×: #216 https://github.com/GigleAI/cavil-loop/issues/213#issuecomment-6698510430 · #230 https://github.com/GigleAI/cavil-loop/pull/230#issuecomment-6703916719

### L143
- 规则：新增后台或自动读取时，把它与用户提交的两种先后顺序（提交先开始、读取先发出）各写成验收，写明旧回答如何作废、提交成功与失败后如何恢复。
- 适用：加轮询或自动重读，且同一份数据可被用户提交修改时。
- 为什么：只挡提交期间新发起的读取，先发出的旧回答仍可能盖回页面。
- 这样做是对的：#227 提交一开始作废在途读取，成功、失败都重读，并用扣住真实请求的窗口用例覆盖两种顺序。
- Seen 2×: #227 https://github.com/GigleAI/cavil-loop/issues/226#issuecomment-6701267225 · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6705514089

### L144
- 规则：因内容相同而沿用旧对象时，逐项确认读取时间等不参与比较的字段是否仍要推进，并用「成功读到相同内容后再失败」的用例验证。
- 适用：为省重绘或省写入而跳过相同内容的刷新、缓存逻辑。
- 为什么：沿用旧对象连旧读取时间一起保留，失败提示的时间比最近一次成功核实更早。
- 这样做是对的：#227 返工单独记录最后一次成功读取时间，固定时钟断言提示时间且讨论区未重绘。
- Seen 1×: #227 https://github.com/GigleAI/cavil-loop/pull/227#issuecomment-6701631563

### L164
- 规则：把多个提示或入口合并为一个时，逐个列出原出现条件，并按状态组合核对改前能看到的信息改后仍能看到。
- 适用：方案要合并、收纳或搬移条件不同的提示与操作入口时。
- 为什么：首版用其中一条提示的条件控制整个新入口，离线且筛选时会丢掉另一条提示。
- 这样做是对的：修订版按两条提示各自的原条件决定浮层内容，离线且筛选时入口仍出现，只显示筛选那一行；#497 撤掉详情里的重复结果时，保留记录建立前就被拒（通知区没有它的记录）的原处说明，并用单元测试区分记下与没记下两类结果。
- Seen 1×: #254 https://github.com/GigleAI/cavil-loop/issues/248#issuecomment-6708394834

### L177
- 规则：有时间窗或次数上限的后台任务，逐个列出出口（末次读失败、中途异常、窗口结束等），每个出口都落到带提示或明确结束的终态，并测「早先读到否、之后一直读不到」的时序。
- 适用：新增轮询、定时观察、写后核对等结束后没有下一轮兜底的后台流程。
- 为什么：早先一次「不在」让末次读失败时跳过收尾，任务停在活动状态，既没有定时器也没有提示。
- 这样做是对的：返工后只看末次读取结果，异常出口也收成「没能确认」，并配末次读到时照常补设的相邻用例。
- Seen 1×: #263 https://github.com/GigleAI/cavil-loop/pull/263#issuecomment-6714861732

### L180
- 规则：对外部系统可能延迟生效的行为下「不会发生」的结论前，先定观察时限并在时限内反复读取；没看到只写「时限内未观察到」并附时限。
- 适用：用真实接口验证更新时间、事件、通知、索引等是否随操作变化时。
- 为什么：行内评论发出后只紧接着读了两次就判定不刷新更新时间，错误结论提交进了一版文档。
- 这样做是对的：复测改为逐秒读取，约 10 秒后观察到刷新，下一提交改正文档并在 PR 里记下首次误判。
- Seen 1×: #264 https://github.com/GigleAI/cavil-loop/pull/264

### L181
- 规则：判定送审产物是方案还是代码时看差异内容，只含设计图等方案附件的提交按方案审查，不只凭分支有没有提交。
- 适用：方案阶段把样例图提交到分支，而复审或派工按分支状态选审查流程时。
- 为什么：设计图提交被当成代码交付，当时没有 PR，方案无新缺陷也无法放行，要维护者书面说明才解除。
- 这样做是对的：维护者说明本轮按设计方案审查后，复审核对差异只有图片，跳过 PR 冲突检查并完成方案关卡。
- Seen 1×: #269 https://github.com/GigleAI/cavil-loop/issues/260#issuecomment-6715687040

### L182
- 规则：界面方案没配出图地址时，先查仓库可见性；公开仓库且图片可公开，就提交样例图并按固定提交地址嵌入，嵌不了才只用文字。
- 适用：发界面或版式方案、而项目没有配置公网出图地址时。
- 为什么：首版方案只用文字描述界面差别，维护者无法判断，要求补图后才能继续。
- 这样做是对的：修订版把真实页面渲染的现状图与候选图提交到分支，用固定提交地址嵌入，并标明是设计模拟。
- Seen 2×: #269 https://github.com/GigleAI/cavil-loop/issues/260#issuecomment-6715248236 · #325 https://github.com/GigleAI/cavil-loop/issues/322#issuecomment-6755454950

### L192
- 规则：方案声明某项改动只影响某个视图或入口前，逐项查它改的是否为多处共用的规则，并让开头、影响面与验收列出同一组受影响处。
- 适用：写含多项改动、各项影响范围不同的方案时。
- 为什么：方案首段写三件事都只改表格，而其中补认关联改的是看板与表格共用规则，被方案复审打回。
- 这样做是对的：#275 修订版逐项标明「只改表格」或「看板和表格都变」，影响面与验收同步补上看板。
- Seen 2×: #278 https://github.com/GigleAI/cavil-loop/issues/275#issuecomment-6730523820 · #408 https://github.com/GigleAI/cavil-loop/issues/404#issuecomment-6813521957

### L195
- 规则：对比两个版本的清单时逐条配对分出沿用、改写、删除、新增，不把总数之差当作新增数或待处理上限。
- 适用：按旧清单的结论处理当前清单时。
- 为什么：净增 108 被当成新增条目数，期间有删有改，按它扫描会漏分类。
- 这样做是对的：#280 方案返工后改为两份清单逐条配对，得沿用 368、改写 5、已删 37、新增 145，当前每条都有分类。
- Seen 1×: #280 https://github.com/GigleAI/cavil-loop/issues/234#issuecomment-6731288577

### L196
- 规则：按类别批量删改清单条目时，逐条按实际改动内容归类，不按所属功能或编号区段整段归类。
- 适用：按人选定的类别批量删除或保留测试、配置、登记条目时。
- 为什么：按所属功能归类，漏掉只改本机偏好、默认值、按钮状态和颜色的条目。
- 这样做是对的：#280 返工把新增的 145 条全部按改坏内容重看，除复审点名的 5 条外又找出 11 条，再对拍删前删后清单；#288 按每条改坏的行为决定改指向或删除，删的写明覆盖它的普通测试，删前删后普通断言清单逐条一致。
- Seen 1×: #280 https://github.com/GigleAI/cavil-loop/pull/280#issuecomment-6731664985

### L201
- 规则：把检查改为只在发版或定时运行时，同时保留每次改动都跑的轻量核对，确认检查依赖的目标仍能按预期找到。
- 适用：负对照等按源码原文做故障注入、且不随每次改动运行的检查。
- 为什么：负对照只在每周发版时跑，十几个 PR 改过被保护的代码后，失效一直没人发现。
- 这样做是对的：#288 改指向后逐条核对原文在当前代码里的命中次数，客户端另跑清单的静态检查；#635 每次推送核对真实窗口负对照的原文在目标文件里恰好出现一次，与夜间执行共用同一判定，并写明原文仍在而测试已不经过它时只能靠夜间运行发现。
- Seen 2×: #288 https://github.com/GigleAI/cavil-loop/pull/288 · #326 https://github.com/GigleAI/cavil-loop/pull/326

### L208
- 规则：方案靠间接证据推断计数或耗时时，漏算与多算两个方向都给出反例和处理办法；多算消不掉就在方案阶段交人选口径。
- 适用：用命令文字、日志或时间关系推断指标的方案。
- 为什么：只列认不出的漏算写法，多算到代码复审才逐轮暴露，三轮后才回头选口径。
- 这样做是对的：收口后仍有误计时停止改代码，比较收窄识别、专用实测、保留并标注三种做法的覆盖与代价后交人。
- Seen 2×: #302 https://github.com/GigleAI/cavil-loop/pull/302#issuecomment-6738086111 · #597 https://github.com/GigleAI/cavil-loop/issues/593#issuecomment-7035094696

### L213
- 规则：为某个场景给既有规则加例外时，条件限定到该场景，并按各种起始状态（默认、自定义、先前自动写入、空）列出改前改后结果，含连续执行两次。
- 适用：方案为保护新行为而改动既有的导入、覆盖、清空规则时。
- 为什么：为保住新默认值而写的宽条件，会连任意旧值一起保留，改变已有用户的行为。
- 这样做是对的：#306 方案返工后只在当前文字与默认文字完全相等时保留，其余照旧，并用连续两次导入的用例验证。
- Seen 2×: #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737344052 · #865 https://github.com/GigleAI/cavil-loop/issues/854#issuecomment-7505405441

### L218
- 规则：用户在搜索、筛选等只显示部分条目的视图上操作、结果要写回完整偏好或数据时，写明看得见与看不见条目的合并规则，验收含「藏掉中间项后操作、清除筛选、重启」的确定期望。
- 适用：方案或实现里从部分视图写回整份顺序、选择或配置时。
- 为什么：首版方案把当前可见列表整份存下，被搜索藏掉的仓库会丢掉原有位置。
- 这样做是对的：修订版只重排可见项占的位置、隐藏项不动，合并时用当时已存的顺序，表格与泳道两个入口各走一遍筛选往返。
- Seen 1×: #308 https://github.com/GigleAI/cavil-loop/issues/304#issuecomment-6737706306

### L220
- 规则：复审通过的验收项要求附截图、而项目没配出图地址时，开 PR 前另找可访问的交付方式（公开仓库且图可公开时按固定提交地址嵌入），不能只写无法内嵌。
- 适用：PR 交付含页面或界面效果的截图验收项时。
- 为什么：首版 PR 写明无法内嵌且截图未入库，复审无从核对约定的显示效果，被打回。
- 这样做是对的：返工后把四张真实渲染截图提交、下一提交删掉，按固定提交地址嵌入并标明渲染方式和所审提交。
- Seen 1×: #312 https://github.com/GigleAI/cavil-loop/pull/312#issuecomment-6739299995

### L221
- 规则：需求用语可能指向平台上单独设不了、或须改更大范围设置的位置时，方案在折叠区外写明哪一处做不到、改它要动什么、本次用什么替代。
- 适用：写涉及仓库门面、账号或组织设置一类需求的方案时。
- 为什么：「不改组织头像」只写在折叠区，合并后人仍追问仓库名旁的图标能不能改。
- 这样做是对的：追问后用对比表讲清该图标是组织头像、更换会波及哪些仓库，并给出带默认项的勾选题。
- Seen 1×: #312 https://github.com/GigleAI/cavil-loop/issues/310#issuecomment-6739719468

### L229
- 规则：方案要改变维护者此前明确选定的行为时，本次需求用不到就不改；确需改动则单列原选择和使用后果交人勾选。
- 适用：修复既有功能的方案，顺带触及以往拍板过的行为时。
- 为什么：首版为让一个快捷键生效而放开全部单键，改变了此前选定的 Esc 行为，被方案复审打回。
- 这样做是对的：修订版只转发需求用到的一个键，接收端也只接受对应结果，其余按键保持原行为并配回归。
- Seen 1×: #325 https://github.com/GigleAI/cavil-loop/issues/322#issuecomment-6754699912

### L252
- 规则：测试模拟「连不上」时，不用监听后立即释放的临时端口；改用整个用例期间可控、并已确认无法被并行测试接管的地址。
- 适用：新增或修改网络故障测试，尤其是加入重试或拉长访问时间时。
- 为什么：加入重试后，连接刚释放端口的用例在并行 CI 中得到了别的应答而失败；端口被接管是依据现象的推断。
- 这样做是对的：改连普通测试进程绑不上且确认无人监听的低位端口，断言保持不变，同类用例一起修改。
- Seen 1×: #366 https://github.com/GigleAI/cavil-loop/pull/366#issuecomment-6770856826

### L256
- 规则：发含图评论前，从最终正文里逐个取出图片地址请求一遍，核对返回状态与文件大小
- 适用：评论或 PR 正文嵌入公网图片时，含修订版沿用旧图。
- 为什么：前三版方案的设计图地址多一层目录而显示裂图，期间复审写明已附图也未发现。
- 这样做是对的：第 4 版改正地址，用公网地址核对返回 200 且大小与源文件一致。
- Seen 1×: #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6783181906

### L258
- 规则：方案验收列命令时，逐个核对计划改动的测试文件都有一条会实际运行它的命令
- 适用：写或修订方案的验收标准时。
- 为什么：首版方案要求改真实应用的后台测试，所列命令却不运行它，被方案复审打回。
- 这样做是对的：修订版补上构建与单独运行该测试文件的命令，并写明前置工具。
- Seen 2×: #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6782831388 · #635 https://github.com/GigleAI/cavil-loop/issues/631#issuecomment-7056735572

### L262
- 规则：方案同时写处理步骤和验收数字时，逐个数字标明取自筛选或切片之前还是之后，并按步骤推一遍验收例子。
- 适用：方案涉及多处计数，且中间有筛选、切片或去重步骤时。
- 为什么：步骤写「全部从最终行数出」，切到单仓库后算不出验收表要求的总命中数，方案被打回。
- 这样做是对的：修订版把按命中算的数在切片前记下、按摆放算的数从最终行数出，两者放在同一次构建结果里。
- Seen 1×: #371 https://github.com/GigleAI/cavil-loop/issues/368#issuecomment-6783256894

### L264
- 规则：连续失败或退避计数只在证明原失败条件已解除时清零，不能由同一流程里无关步骤的单次成功清零；用「前一步成功、后一步持续失败」跑至少三轮验证间隔递增。
- 适用：一个流程含多步外部请求，且按连续失败次数拉长重试间隔时。
- 为什么：每轮首个请求成功就清零，使后续持续限流时等待恒为 1 分钟；原测试让首个请求就失败，恰好绕过。
- 这样做是对的：PR #375 返工后整轮没碰上限流才清零，同一份无恢复时间的限流放在三个后续入口，停读依次 1、2、4 分钟且期间零请求。
- Seen 1×: #375 https://github.com/GigleAI/cavil-loop/pull/375#issuecomment-6796686588

### L268
- 规则：回收「已结束 / 已撤销」记录前，确认没有消费者把「没有记录」当作允许；用记录回收后旧请求迟到的跨轮用例验收。
- 适用：凭启动记录、作废标记等判断迟到请求能否执行，且另有流程回收这些记录时。
- 为什么：轮询删掉已结束的启动记录后，同一旧请求读成「没有记录」而被放行。
- 这样做是对的：#384 返工后确认结束只盖章不删，没有记录一律不放行，条目代数变了之后才删；#510 成功记录清理后评论归属丢失、另一条发送被误判成功，返工改为另存不依赖该记录的同文标记，后又去掉标记的时限，配跨重启与拨钟两天后的用例。
- Seen 2×: #384 https://github.com/GigleAI/cavil-loop/pull/384#issuecomment-6811013451 · #510 https://github.com/GigleAI/cavil-loop/pull/510#issuecomment-6847572861

### L277
- 规则：声明文件数量或容量上限时，按并发新增和在各写入、裁剪步骤连续中断两种情形推演；验收填满后连续中断并逐次计数。
- 适用：方案或实现承诺滚动保留、固定上限时。
- 为什么：只在写后裁剪时，进程连续在裁剪前被杀会让超出量不断累积。
- 这样做是对的：改为新增前先腾位、写后再裁剪，填满各目录后连续中断逐次核对，并放行一轮确认主流程仍执行。
- Seen 1×: #390 https://github.com/GigleAI/cavil-loop/issues/344#issuecomment-6811005100

### L278
- 规则：对外展示累计值为完整之前，确认任一次写入或读取失败都会使它显示为未知或不完整，并测中途失败后恢复。
- 适用：计数、统计、诊断记录等由多次写入累积、且写失败会被吞掉的功能。
- 为什么：只证明初始化成功的标记，挡不住之后某次写失败，残缺数值会被当成完整。
- 这样做是对的：换成整组一次读取的计数方式，任一读不出则整组未知；用中途只读、清空后再跑一轮的用例对照实际请求数。
- Seen 1×: #390 https://github.com/GigleAI/cavil-loop/pull/390#issuecomment-6811967481

### L282
- 规则：给多步对外写入设计中途放弃的撤销动作前，按人在每两步之间的改动推演撤销后的最终状态；撤销会丢掉归属或盖掉人的决定时，只停手不补偿。
- 适用：方案或实现为评论、翻标签等多步写入设计回滚、补偿时。
- 为什么：撤回自己加的人工标签时，若人已摘掉进行中标签，条目会没有任何流程标签而从看板消失。
- 这样做是对的：取消全部补偿写入，写明放弃后可能残留的状态，并断言人摘掉进行中标签后人工标签仍在、没有额外请求；#441 方案返工后补挂暂停与其他写入共用许可判断，只在唯一变化是别人新登记时补挂，关闭、被派工或读不全时不写并报未确认，补挂与不补挂各有真实窗口用例对照。
- Seen 2×: #392 https://github.com/GigleAI/cavil-loop/issues/341#issuecomment-6811013735 · #441 https://github.com/GigleAI/cavil-loop/issues/434#issuecomment-6820065684

### L283
- 规则：设计本机状态丢失后的自动重建前，列出只存本机、尚未写到外部的决定与待办；任一项推不回来就暂停相关动作交人，不拿最新已记录项当完整进度。
- 适用：方案要从 GitHub 等外部记录重建本机状态时。
- 为什么：重建方案连续漏掉未发出的决定和较早启动、较晚失败的运行。
- 这样做是对的：改为记录丢失即暂停、相关条目不派工、开提示 issue，维护者运行命令从当前时刻重启。
- Seen 1×: #393 https://github.com/GigleAI/cavil-loop/issues/345#issuecomment-6811120605

### L288
- 规则：跑可能调用提权或改系统设置命令的测试前，把这些命令全部换成 PATH 最前的替身，跑后读回真实配置确认未变。
- 适用：测试覆盖会经 sudo、系统服务或网络转发工具修改本机设置的功能时，尤其是「没权限」分支。
- 为什么：开发机提权免密时，模拟没权限的用例漏到真实命令，在本机登记了一条网络转发。
- 这样做是对的：发现后撤销并读回确认，测试夹具加假 sudo 放在最前，之后每次跑完核对本机无本功能端口。
- Seen 1×: #400 https://github.com/GigleAI/cavil-loop/pull/400

### L289
- 规则：带界面功能的方案，逐步列出首次使用流程，每步标明在哪做，要开终端或手抄长字符串的步骤须写明能否省掉。
- 适用：方案含配对、接入、授权等首次设置流程时。
- 为什么：方案沿用远端敲命令、手抄机器名的做法，代码复审通过后人提出太繁琐，又加一轮方案与实现。
- 这样做是对的：改为从本机设备列表点选、被连接端装有客户端时在窗口开启并出码，仍须命令的情形写明原因。
- Seen 1×: #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6814942536

### L296
- 规则：发设计图前打开成图，逐项核对正文提到的状态和步骤都在图内。
- 适用：用无头浏览器把原型或长页面渲成图时。
- 为什么：前两版设计稿只截到上半部分，后两步和一组状态缺失，两轮复审期间未被指出。
- 这样做是对的：agent 自查发现后按整页高度重新出图，五组状态都在图里。
- Seen 2×: #408 https://github.com/GigleAI/cavil-loop/issues/404#issuecomment-6813642959 · #454 https://github.com/GigleAI/cavil-loop/issues/447#issuecomment-6836890740

### L299
- 规则：方案要让 agent 看不到原本能看到的信息（隐藏、屏蔽、丢弃）时，把这一后果单列为须人选择的题，不当作实现手段自行决定。
- 适用：安全、过滤、降噪类方案会拿走现有的信息或能力时。
- 为什么：自行定为整条隐藏后，维护者要求仍能读到外部反馈，方案整体掉头重做。
- 这样做是对的：改版后保留普通文字并标明来源，只剥离指定格式，再把是否加模型预筛交人选择。
- Seen 1×: #409 https://github.com/GigleAI/cavil-loop/issues/391#issuecomment-6813215942

### L303
- 规则：推发版标签前，先在要打标签的同一提交上跑通只在标签或定时任务上才执行的检查，通过后才推。
- 适用：发版有日常 CI 不跑的检查，且标签公开后删改代价高时。
- 为什么：标签推出后才首次跑到完整界面测试，失败后留下没有发版页的标签，版本号被迫顺延。
- 这样做是对的：#378 修复合并后先在 main 跑完整客户端检查，又发现一项真实应用测试失败，暂缓推标签并另开 PR 修复；#575 在要打标签的同一提交上复跑完整检查全绿后才推 `client/v0.5.2`，发版页附件核对齐全后才开下载说明 PR。
- Seen 1×: #412 https://github.com/GigleAI/cavil-loop/issues/378#issuecomment-6813332238

### L321
- 规则：要保证多个进程或请求的先后时，用同一把锁或同一分配方给出的递增序号定序，不用墙钟时间或文件修改时间推断先后。
- 适用：方案或实现承诺先来先处理、且登记方可能并发或读不到彼此记录时。
- 为什么：靠时间定先后，接连被同秒登记、时钟回拨、记录读不出后恢复找出反例，方案返工多轮。
- 这样做是对的：#948 改为在登记锁内按已有号加 1 发号，时间只供展示，历轮反例放进同一组经真实入口的回归。
- Seen 1×: #948 https://github.com/GigleAI/cavil-loop/issues/947#issuecomment-8113046425

### L327
- 规则：用 git 改动清单做放行或免测判断时，显式固定会被配置改变的输出行为，并在设了这些配置的真实仓库里核对应列与不应列两类输入
- 适用：脚本或派工说明凭改动文件清单决定跳过测试、缩小复审范围或放行时
- 为什么：仓库设置曾藏掉子项目换版本，修复后又把子项目里的临时文件当成换版本，连续两轮打回
- 这样做是对的：清单命令显式指定子模块忽略级别和路径口径，用真实子仓库对照只有临时文件、换版本未暂存、已暂存、已提交几种状态
- Seen 2×: #958 https://github.com/GigleAI/cavil-loop/pull/958#issuecomment-8206784344 · #848 https://github.com/GigleAI/cavil-loop/pull/848#issuecomment-7504438890

### L328
- 规则：新增打回或拦截条件时写明解除条件，并用按要求补救后的同一输入推演，确认不再命中
- 适用：给复审说明或自动检查新增打回、拦截条件时
- 为什么：按「看起来像免测交付且不符合条件就打回」，已照常测完的混合改动每轮仍被打回
- 这样做是对的：只在交付仍错误声明免测时打回，已撤下声明并按常规测完的照常审
- Seen 2×: #958 https://github.com/GigleAI/cavil-loop/pull/958#issuecomment-8206784344 · #601 https://github.com/GigleAI/cavil-loop/issues/600#issuecomment-7038901021

### L330
- 规则：人提需求用了可指多种实现路径的口语词（如「推送」）时，开单和首版方案按原话写目标，实现路径单列为待确认前提，不在正文里先定死。
- 适用：agent 把评论转成新 issue，或据这类 issue 写首版方案时。
- 为什么：转开的 issue 把「push 通知」写成须走苹果推送服务，首版方案据此设计，被维护者纠正后整体重写。
- 这样做是对的：修订版引维护者原话，改为 App 在后台直读 GitHub，并写明原推送做法和两道选择题作废。
- Seen 1×: #960 https://github.com/GigleAI/cavil-loop/issues/957#issuecomment-8206344603

### L331
- 规则：要自动改写已装好、人可能改过的配置文件前，先比较不改文件、由程序侧适配的做法；确需改写时，按首次快照核对归属、权限与内容，用独占新建的临时文件，任一对不上就不写。
- 适用：升级或迁移要让已安装实例用上新设置，且会原地改写现有配置文件时。
- 为什么：轮询自动改写服务文件连续被打回：认错归属、覆盖旁边文件、放宽权限、人工改动被当原装。
- 这样做是对的：#961 删掉整段改写逻辑，改为程序收到结束信号后以非零状态退出，旧服务文件一字不改也能被拉起。
- Seen 2×: #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 · #605 https://github.com/GigleAI/cavil-loop/pull/605#issuecomment-7041613516

### L337
- 规则：测试要断言共享目录（如系统临时目录）里有没有某个文件时，按本次运行的唯一编号拼出确切路径逐个检查，不遍历整个目录；同时保留目标位置确有文件的正向断言。
- 适用：新增或修改测试，且要在多任务共用、条目数量不受本测试控制的目录里做检查时。
- 为什么：遍历整个临时目录的新测试在复审机上扫了约 5 分钟仍未结束，只能中止。
- 这样做是对的：#420 返工后只查旧写法的三个确切路径，同一测试完整跑完，43 通过、0 失败。
- Seen 1×: #420 https://github.com/GigleAI/cavil-loop/pull/420#issuecomment-6816225341

### L342
- 规则：命令被运行环境拦截时，不换工具或写法去完成同一动作；改用不需要该动作的做法，或写明被拦的命令和未完成项。
- 适用：worker 或复审执行删除、改写等命令被防护拦下时。
- 为什么：拦截表示该动作未被放行，换一种工具执行等于绕过防护。
- 这样做是对的：保留临时文件继续其余检查，交付里写明清理命令被拦、文件仍在。
- Seen 2×: #431 https://github.com/GigleAI/cavil-loop/pull/431#issuecomment-6818351422 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7056914426

### L347
- 规则：worker 发方案或交付前重读 issue 标题、正文和所依据的线上当前值；与开工时读到的不同就按新值改全文、配图和验收后再发。
- 适用：开工到发出之间，需求或线上配置可能被人改动的方案与交付。
- 为什么：维护者在出方案途中改了标题里的目标值，方案仍按旧值发出，被复审打回。
- 这样做是对的：修订版把目标、配图、测试期望和验收统一改为新值，并在折叠块里说明与上一版的差异。
- Seen 1×: #438 https://github.com/GigleAI/cavil-loop/issues/435#issuecomment-6819778455

### L351
- 规则：合并实时读取与缓存时，把实时读到的关闭或不存在作为明确结果传到每个合并点压过旧副本，不能只从结果里过滤掉
- 适用：结果由实时读取和一个或多个缓存合并而成时。
- 为什么：已确认关闭或 404 的条目先被过滤掉，下游看不到这份证据，又从旧缓存把它合并回来。
- 这样做是对的：按来源新旧分层，读失败的层不下结论；用开着、关闭、不存在、读失败与列表读全、读失败的组合用例验证。
- Seen 1×: #452 https://github.com/GigleAI/cavil-loop/pull/452#issuecomment-6838185887

### L363
- 规则：改动代码对应的回归被主干既有故障挡住时，修好测试准备或合入主干修复，让正式提交原样跑通；临时改期望后撤回的结果不作交付证据。
- 适用：本次改到的路径，其必要回归因与本改动无关的既有故障跑不到时。
- 为什么：正式提交上的用例在准备阶段就失败，改到的行为没有可复核的验证。
- 这样做是对的：查找用例改为等视图导入完成的状态标记，保留原行为断言，在正式提交上原样跑通整条流程；#595 真窗口用例因录制数据过期在打开详情前失败，返工复用按当天平移数据的函数、不改应用代码，两条用例通过并实际走到链接断言。
- Seen 2×: #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6847755362 · #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7038301075

### L368
- 规则：安装或入门文档要服务多种使用方式时，按每条路径分别列前提和步骤，不把另一条路径的安装步骤原样搬来。
- 适用：方案搬迁、拆分或改写安装与入门文档，且其中有可选组件时。
- 为什么：首版方案直接搬用带后台服务依赖的安装步骤，只用客户端的人会被要求装无关程序。
- 这样做是对的：修订版拆成只用客户端与可选接入两段，验收要求不装可选组件的依赖也能走到看板显示条目。
- Seen 1×: #485 https://github.com/GigleAI/cavil-loop/issues/475#issuecomment-6842427083

### L370
- 规则：测试夹具在待检查对象全部创建完成后才发布就绪信号，父进程强杀或动手前再断言对象确实存在
- 适用：测试靠标记文件或消息与子进程同步，随后强杀、回收或检查子进程所建对象时。
- 为什么：先发标记后建文件时，父进程可能在对象出现前动手，用例偶发失败且像是被测代码误删。
- 这样做是对的：#493 夹具改为先建目录和文件，标记写临时名再改名到位，强杀前断言待保留文件存在。
- Seen 2×: #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6843836085 · #670 https://github.com/GigleAI/cavil-loop/pull/670

### L371
- 规则：凭路径字符串匹配占用或归属来决定删除时，两侧先统一成物理路径，取不到就停手，并用经符号链接到达的目录做用例
- 适用：脚本或人工步骤用进程打开文件等系统报告的路径筛选可删除对象时。
- 为什么：系统报告真实路径而配置给的是链接路径时，正在使用的目录认不出占用，会进删除名单。
- 这样做是对的：#493 清理步骤改用 pwd -P，取不到即提示停下，用真实符号链接和占用进程断言目录保留。
- Seen 1×: #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6843836085

### L372
- 规则：把问题交给另一条目处理、或让本条目等它之前，读它的需求与验收确认包含该问题，不凭标题推断
- 适用：交人选项或交付说明提出由另一条进行中条目解决当前阻塞时。
- 为什么：按标题推测的条目完成后并没有处理该问题，本条目白等一轮，风险原样保留。
- 这样做是对的：#521 复审撞上代码块换行的偶发失败后，worker 对照 #523 问题表第 ⑤ 条与失败断言位置确认包含该问题，才挂等前置、不在本分支另修；#523 合入后合主干，整套连跑两次均 133 条全过。
- Seen 1×: #493 https://github.com/GigleAI/cavil-loop/pull/493#issuecomment-6849081203

### L375
- 规则：用外部输入或持久化内容当键查表时，用 Map 或只认自身属性，并用 constructor、toString、__proto__ 走真实读取入口，断言按非法值处理、不抛异常、其余合法项保留。
- 适用：JavaScript / TypeScript 里拿配置、消息或存盘内容的字符串查对象表时。
- 为什么：普通对象会读到继承属性，键名变成函数后绕过校验，整段设置读取抛异常。
- 这样做是对的：#498 返工后别名表改用 Map、显示名表只认自身条目，继承属性名在读取和改键两条路都按非法处理，合法配置照常保留。
- Seen 1×: #498 https://github.com/GigleAI/cavil-loop/pull/498#issuecomment-6844874242

### L376
- 规则：用测试证明不变量（如整张表无冲突）时，判据从实际消费端独立推算，不能只看被测检查函数自己返回通过。
- 适用：用随机、穷举或场景测试保证无冲突、无重复、不越权等性质时。
- 为什么：检查函数漏认一种等价写法时，以它作判据的测试照样通过。
- 这样做是对的：#498 返工后按真实按键事件逐处询问每个操作是否认这次按键，同一处不许两个同时认，默认表、复审反例和随机改键过程抽查都过这一核对；#565 只读验算命令的结论与真实轮询的拦截结果按单文件和改名、复制组合逐个对拍；#604 目录显示名能否还原由测试里另写的解码器对随机原始字节核对，撞短哈希的实例先断言旧做法确会重名、再断言新名不同。
- Seen 1×: #498 https://github.com/GigleAI/cavil-loop/pull/498#issuecomment-6844596842

### L381
- 规则：新增或改动降级分支时，列出它写下的界面或系统状态；关闭、无结果、目标移走时撤掉本功能写的部分，保留人后来改的，并禁用该能力实测。
- 适用：缺少某项能力时改走另一套实现，且该实现会留下状态时。
- 为什么：降级路径用文字选区代替高亮，清理只删高亮，关闭或查不到后旧词仍被选中。
- 这样做是对的：返工后记下功能自己选中的起止位置，仅在选区仍一致时撤掉；两端用例先断言能力缺失且已选中，再断言清除，并核对人手选的内容保留。
- Seen 1×: #508 https://github.com/GigleAI/cavil-loop/pull/508#issuecomment-6846287523

### L384
- 规则：人的删改指示能读成两种范围、且保留与丢失的内容不同时，列明两种读法的后果交人选定后再实现，托管下也不按默认项代选。
- 适用：方案要按人的简短指示删除、停用或改动测试、功能、数据，而指代对象不唯一时。
- 为什么：首版把「这个测试删了」默认按只删一条断言处理，缩小了指示范围，被方案复审打回。
- 这样做是对的：修订版用表列出删整个用例与只删一步各丢掉哪些检查，记录到人选定只删一步后才改代码。
- Seen 2×: #512 https://github.com/GigleAI/cavil-loop/issues/511#issuecomment-6850035767 · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7056631293

### L385
- 规则：复审发结论评论和翻标签前，重读被审目标的最新方案版本或最新提交；与读料时不同就按新版重审，不对旧版下结论。
- 适用：方案复审和代码复审读料到发结论之间，worker 可能发出新版时。
- 为什么：新版方案发出两分钟后又来了针对旧版的打回结论，worker 只得重发完整方案，多走一轮。
- 这样做是对的：发送前核对最新方案评论的版本号或 PR 头提交与读料时一致，结论里写明所审版本；#625 让写入命令要求带上读取时标出的所审版本，期间出现新交付即按过期处理、零写入。
- Seen 2×: #519 https://github.com/GigleAI/cavil-loop/issues/514#issuecomment-6853995416 · #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7055816669

### L388
- 规则：托管条目复审判通过时，发出前核对评论带有 daemon 认的测试重跑记录（当前提交号、通过数、失败数）
- 适用：复审 agent 给复审通过即自动合并的条目写通过结论时。
- 为什么：通过结论缺有效记录时，daemon 停下自动合并并转人工。
- 这样做是对的：#521 后续的通过评论带上当前提交号与通过、失败数记录，daemon 得以继续检查合并条件。
- Seen 1×: #521 https://github.com/GigleAI/cavil-loop/pull/521#issuecomment-6876391438

### L391
- 规则：验收项对应的断言不放在「数据里有才跑」的条件分支里；缺所需数据就补夹具或让用例失败，确实没跑的在交付里单列
- 适用：新增或修改测试，且某项验收依赖录制数据或环境里恰好存在某种样本时。
- 为什么：条件不成立时用例照样通过，读者无法判断这项验收有没有验过。
- Seen 2×: #524 https://github.com/GigleAI/cavil-loop/pull/524 · #790 https://github.com/GigleAI/cavil-loop/pull/790#issuecomment-7267172940

### L399
- 规则：验收项要求手动触发的 CI 运行通过时，等整个运行结束、把各步骤结果写进交付后再交复审。
- 适用：方案验收列了 PR 自带检查之外、须手动触发的完整测试，且交付要经复审时。
- 为什么：运行未结束就送审，复审拿不到验收证据只能打回，之后暴露的红步骤也来不及处理。
- 这样做是对的：返工时等运行结束，贴出本分支与主干的逐步结果，并单列仍红的步骤；#784 首次交付前在分支手动跑完整工作流，通过后写明运行链接、提交号与界面和真实应用两组通过数，复审读日志核对后首轮通过。
- Seen 1×: #542 https://github.com/GigleAI/cavil-loop/pull/542#issuecomment-6886989044

### L405
- 规则：方案只缓解症状、把能直接消除根因的做法划出本次范围时，第一版就实测该做法是否可行，并把实测结果、代价和两种走向写给人选。
- 适用：根因是某个高代价动作本身，而方案打算用限速、排队、降级等方式绕开它时。
- 为什么：首版把根治做法留给另开条目，多轮复审都在打磨限速规则，人追问后才实测并整体换方向。
- 这样做是对的：人追问能否只取差异后，先实测按更新日期筛选条目的接口，再用现状与两种走向交人勾选。
- Seen 2×: #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6887959918 · #612 https://github.com/GigleAI/cavil-loop/pull/612

### L413
- 规则：读 issue 需求时连标题一起读取，方案引用人提出要求的原话（标题、正文或评论）。
- 适用：写或复审方案时，尤其是正文为空或只有图片的 issue。
- 为什么：读取命令只带正文和评论，复审漏掉标题里的明确要求，判成缺人拍板而多走一轮。
- 这样做是对的：修订版在开头引用标题原话并附链接，下一轮方案复审更正误判后通过；#798 对应方案里 worker 指明报错原话就在标题并写明出处，下一轮复审撤回「原话没有出处」的判断。
- Seen 2×: #561 https://github.com/GigleAI/cavil-loop/issues/558#issuecomment-6915850792 · #799 https://github.com/GigleAI/cavil-loop/issues/798#issuecomment-7331734375

### L415
- 规则：发评论后读回 GitHub 上的正文，核对内容完整、不是本地文件路径，不对就立即更正。
- 适用：agent 经命令或接口从文件发长评论时。
- 为什么：复审结论只发出一个本地文件路径，worker 和人都看不到意见，下一轮才补全。
- 这样做是对的：正文用读文件的参数传入，发出后读回，核对轮次标记、结论标题和问题清单都在。
- Seen 2×: #564 https://github.com/GigleAI/cavil-loop/issues/559#issuecomment-6916023480 · #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6936616509

### L417
- 规则：给人可照抄的配置改法时，以对方现有值为基础追加或修改，不给会丢掉原有条目的整行；取不到原值就只写改哪一处。
- 适用：方案、自动提示或文档给出配置改法，而该配置是使用者可能已自定义的列表或组合值时。
- 为什么：首版方案给出固定整行，已有自定义条目的项目照抄后，原有保护会消失。
- 这样做是对的：修订版按「原值加追加项」给行，原值含照抄易错的字符时只写在末尾追加，并用带自定义条目的场景确认原条目仍生效；#645 返工后删掉「恢复默认」的建议，只让改目标那一行，并写明恢复默认会替换整张自定义表。
- Seen 2×: #565 https://github.com/GigleAI/cavil-loop/issues/560#issuecomment-6916492339 · #645 https://github.com/GigleAI/cavil-loop/pull/645#issuecomment-7069226644

### L418
- 规则：让真实 agent 对假外部服务做实测前，去掉真实凭据，并在 agent 实际执行命令的 shell 里确认外部命令解析到替身。
- 适用：用真实 agent，或会读用户登录配置的 shell，对假服务做端到端实测时。
- 为什么：只在外层换命令查找路径，登录配置又把真命令排到前面，首次试跑的请求打到了真实服务。
- 这样做是对的：换空的用户目录与命令行工具配置目录、去掉令牌变量，逐场景核对调用确实走假命令后才记录结论。
- Seen 1×: #565 https://github.com/GigleAI/cavil-loop/pull/565#issuecomment-6918496070

### L419
- 规则：条目在 PR 开出后才转为托管时，交复审前先给 PR 正文补齐托管总结段，并跑一次正文版式检查
- 适用：已开出的非托管 PR 中途被打上托管标签时
- 为什么：正文缺托管总结段就交复审，复审只能打回，多走一轮
- 这样做是对的：打回后在关联行之后补上总结段，代码不变，下一轮复审通过
- Seen 1×: #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6930522366

### L422
- 规则：多个设置合算出一个被系统使用的值时，按派生结果判断能否使用，并用单项合法、组合越界的输入走真实入口验证。
- 适用：新增或开放可改的设置，且其中几项要合起来计算后才被使用时。
- 为什么：三项各自在范围内就能保存，算出的端口超过系统上限，预览起不来且无提示。
- 这样做是对的：#570 返工后保存与注册共用一套派生端口判断，越界组合与恰好边界都跑真实脚本。
- Seen 1×: #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6931407439

### L423
- 规则：断言某文件或记录已消失时，先用同一匹配写法断言操作前能匹配到它。
- 适用：新增或修改测试，且用文件名或文本匹配来证明某项已删除、已清理时。
- 为什么：匹配写法永远匹配不上时，删除断言恒为真，删除失效也照样通过。
- 这样做是对的：#570 返工时发现注销后删登记的断言从未匹配到任何文件，改为实际检查文件名；#823 的「过期产物全清掉」在一个旧产物都没有时也通过，返工改为先断言确有一批旧产物，再断言删光。
- Seen 2×: #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6933478774 · #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7507423314

### L430
- 规则：验证跨日期或到期行为时，把被测端时钟、外部服务替身时钟和数据放到同一模拟时刻，断言被测端确实处在该时刻，并用同一时刻下应得相反结果的输入作对照。
- 适用：方案或测试用模拟时间证明某行为到将来仍成立或会到期时。
- 为什么：只推进数据时间、消费端仍用真实时钟时，数据落在未来照样保留，验证假通过。
- 这样做是对的：#573 对应方案打回后让窗口时钟、假 GitHub 时钟、数据同处年底时刻，先断言窗口时间，再用不平移数据的对照要求条目与分组消失。
- Seen 1×: #573 https://github.com/GigleAI/cavil-loop/issues/572#issuecomment-6938914527

### L432
- 规则：等远端 CI 或发版运行超过停滞判定时限时，在时限内持续在条目上更新运行链接与当前状态，直到运行结束
- 适用：worker 在带停滞检测的派工流程里等待长时间远端运行时。
- 为什么：等待期间条目和分支长时间没有变化，会被当成停滞而转人工。
- 这样做是对的：恢复后写明暂停原因，之后打包排队被取消、重跑发版各留一条带运行链接的进度。
- Seen 2×: #579 https://github.com/GigleAI/cavil-loop/issues/575#issuecomment-6950556564 · #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7255952766

### L435
- 规则：转述人的验收回复时，只写回复原文确认到的范围（语言、版本、步骤），agent 建议过但回复没提的细节写未确认。
- 适用：PR 正文、交付或复审评论引用人工实测结果时。
- 为什么：人只回「照文档走过，一致」，正文却写成照中文说明逐字走过，读者会以为语言版本已确认。
- Seen 1×: #581 https://github.com/GigleAI/cavil-loop/pull/581

### L441
- 规则：检查要判断编译器等外部工具能否处理某输入时，先实测让工具本身运行的耗时，可接受就不手写扫描器复刻其规则。
- 适用：设计守卫或测试，而结论由编译器、解释器等可在本机运行的工具决定时。
- 为什么：手写扫描读文件的位置，连续三轮被找出与编译器结论不一致的写法。
- 这样做是对的：#592 删掉扫描器，按真实拷法造不改坏的副本跑 cargo check，已有缓存时 1～4 秒，前几轮反例保留为用例；#660 不再从脚本文字推断清空环境命令的参数，改经固定子进程入口按 shell 实际交来的参数在运行时拒绝，前几轮反例留在回归表。
- Seen 2×: #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7035393341 · #660 https://github.com/GigleAI/cavil-loop/pull/660#issuecomment-7071976459

### L442
- 规则：重构只在定时或发版任务里执行的脚本后，让默认回归用替身实际走到被改的执行路径，并核对传给外部命令的参数。
- 适用：改写的执行路径在每次推送的检查里默认跳过或走不到时。
- 为什么：改写时误删变量定义，每晚任务会在启动编译前报错，默认跳过模式和新增检查都走不到。
- 这样做是对的：#592 返工后以子进程跑真实单项入口，替身记录编译和界面测试收到的参数，默认值与覆盖值各一条；#635 返工后窗口构建替身记录实际读到的副本，断言恰好少了目标行、源文件仍保留该行、编译与测试替身确实被调用。
- Seen 2×: #592 https://github.com/GigleAI/cavil-loop/pull/592#issuecomment-7035517681 · #635 https://github.com/GigleAI/cavil-loop/pull/635#issuecomment-7058193532

### L445
- 规则：轮询有调用额度的远端服务前，按每次调用数和间隔估算用量；等待长时间检查时用分钟级间隔。
- 适用：agent 用脚本循环查询 GitHub 等共享额度的服务、等待远端检查或发版时。
- 为什么：每 30 秒一次的轮询把 API 额度用尽约 17 分钟。
- 这样做是对的：停掉原轮询，改为每 5 分钟查一次；#597 批量统计脚本在额度用光后缓存已结束的远端结果、读失败不缓存，报告末尾写请求数，文档写明请求量。
- Seen 2×: #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7038047671 · #597 https://github.com/GigleAI/cavil-loop/pull/597

### L447
- 规则：托管方案里有不设默认、必须人选的题时，在复审放行前直接交人（翻待人处理），不把交人安排在复审通过之后。
- 适用：托管条目的方案含须人明确选择才能开工的题时。
- 为什么：托管下设计复审通过即进入实现，放行后再交人会多一次可能直接开工的派工。
- 这样做是对的：#591 第 3 轮打回后直接交维护者选范围，写明选好前不写代码，勾选并重新派工后才开工。
- Seen 1×: #596 https://github.com/GigleAI/cavil-loop/issues/591#issuecomment-7034588969

### L451
- 规则：名单、标记等人可手改的记录用作放行依据时，原有门槛仍作必要条件；无效项不放行、清掉并报告。
- 适用：新增可由人编辑、程序据以放行或补做的名单时。
- 为什么：方案曾让「在名单里」单独即可放行，手工加入一个只出现一次的条目就能绕过原门槛。
- 这样做是对的：改为累计达标且在名单里才补做，用含不足次数、不存在、已离开原段编号的名单走真实入口。
- Seen 1×: #601 https://github.com/GigleAI/cavil-loop/issues/600#issuecomment-7039089829

### L452
- 规则：人可改的配置或数据文件读不懂时，在领任务和调模型之前停下、不计重试次数；解析异常归成同一类错误。
- 适用：带队列和重试上限的流程读取人手维护的输入时。
- 为什么：过长编号抛出另一种异常，绕过格式错误处理，白耗重试次数。
- 这样做是对的：报出行号与改法，坏输入反复遇到时次数不变，改好后同一任务跑完。
- Seen 1×: #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7040399587

### L453
- 规则：放行条件要求先经人处理时，连跑两轮推演，确认流程自己写回的内容不会让下一轮自动达标。
- 适用：同一流程既改写文件、又把上一版当下一轮判断基线时。
- 为什么：方案只挡住模型压短后当轮升档，压短的文字仍会写回，下一轮无人改动就达标。
- 这样做是对的：等人处理的条目判断与写回都用原文，并加跨两轮正常运行的验收。
- Seen 1×: #601 https://github.com/GigleAI/cavil-loop/issues/600#issuecomment-7038998958

### L455
- 规则：为治超限问题设可配置上限时，把最大可配值与故障现场其余部分合算，确认仍达成原目的；保证不了整体就写明上限只管哪一段、整体超限由什么兜底。
- 适用：方案为控制提示词、请求等总长度，给其中一部分设可配置上限时。
- 为什么：首版允许调到 100,000 字节，与现场其余约 117 KB 合算仍超过单参数上限，调大后比改前还长。
- 这样做是对的：修订版最大值收到 20,000，折叠区外写明只管清单、整份超长由交文件兜底，实现在上限两侧各走一次真实派工入口（起会话由替身记录）。
- Seen 1×: #604 https://github.com/GigleAI/cavil-loop/issues/598#issuecomment-7038865592

### L458
- 规则：失败或中断时发到 GitHub 的诊断只用程序自己生成的字段和退出状态，不照抄命令的原始输出；用含外部正文特征串的中断输入验证。
- 适用：命令输出可能含外部账号内容或原始报错，且失败结果会由 agent 或程序转述到评论时。
- 为什么：照抄全部输出，会在读取中断时把外部评论正文以 agent 名义发出。
- 这样做是对的：方案打回后把可外发内容限定为脚本生成的状态、阶段、诊断码、标签名和文件名，评论正文与原始报错只留本地。
- Seen 1×: #607 https://github.com/GigleAI/cavil-loop/issues/599#issuecomment-7039212133

### L461
- 规则：证明故障或改写已注入的前置断言，两侧用同一种序列化或解析方式比较，只比要改变的那个维度。
- 适用：测试先改写缓存、配置等夹具，再断言结果仍与基准一致时。
- 为什么：重排断言把空格差异当成键顺序变化，没有排序也通过，无法证明后面的对拍测到了东西。
- 这样做是对的：改为解析改写前后的同一文件逐键比较，内容相同且顺序不同才算重排，只改空格判为没变。
- Seen 1×: #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7052505850

### L472
- 规则：以方案为由拒改复审意见前，引最新获批版本的原文和对应验收项，不引已被取代的旧版。
- 适用：返工中用已审方案解释「不改」，而方案有多版时。
- 为什么：用旧版关于下一轮重判的说法否定本轮停写要求，与获批版的验收相反，复审打回多走一轮。
- 这样做是对的：改按最新获批版的验收项实现，并把原先断言照样写入的用例改成本轮零写、下一轮重判。
- Seen 1×: #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056696592

### L475
- 规则：复审因主干故障挂等前置、且恢复后 PR 还须合入主干时，把恢复目标设为能改代码的 worker 派工队列，不直接设为复审队列。
- 适用：已开 PR 因主干上的测试或检查失败而挂起等待修复条目时。
- 为什么：复审不改代码，前置关闭后直接送复审时 PR 仍是旧提交，只能再打回一轮。
- 这样做是对的：挂起时写明解除后由 worker 合入主干、确认新提交检查通过，再交复审。
- Seen 1×: #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7057847172

### L486
- 规则：测试自己起后台服务做对照时，单独断言本次启动的进程存活且它自己报告已在所分端口监听，不以端口有回答代替；失败时附启动日志并跳过依赖它的断言。
- 适用：测试启动后台服务、端口先取后用，且后续断言依赖该服务回答时。
- 为什么：端口可能被别的进程占走，回答来自他人；启动失败会表现成一批行为差异。
- 这样做是对的：返工后要求本轮进程存活且自己的日志有本端口的监听行，对拍后再查存活；占住端口时只有启动断言失败并附占用报错（worker 自报）。
- Seen 1×: #637 https://github.com/GigleAI/cavil-loop/issues/632#issuecomment-7057496184

### L488
- 规则：功能在内部维护指南里已有条目时，新增或改变其行为的同一提交补上新规则与回归入口。
- 适用：改动的功能在仓库内部维护指南里有对应条目时。
- 为什么：只同步用户文档、漏掉维护指南，代码复审打回。
- 这样做是对的：返工时在对应条目后补写收起规则、草稿保护和回归命令。
- Seen 2×: #638 https://github.com/GigleAI/cavil-loop/pull/638#issuecomment-7058157024 · #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7427906312

### L489
- 规则：整体重发修订版方案前，核对仍有效的改前标注图和设计图都内嵌在本条评论里。
- 适用：界面方案发修订版时。
- 为什么：修订评论只放新设计图，漏掉改前图，无法在同一条里对照现状，方案复审打回。
- 这样做是对的：下一版在主文开头放回第一版的带标注改前截图。
- Seen 1×: #638 https://github.com/GigleAI/cavil-loop/issues/633#issuecomment-7057758308

### L496
- 规则：审查标准要求内部维护指南随行为同步时，改动的功能即使还没有条目也新增一条，写明规则与回归命令。
- 适用：新增或改变功能行为、而内部维护指南里没有对应条目时。
- 为什么：只更新了中英文用户指南，漏掉内部维护指南，代码复审打回。
- 这样做是对的：返工时在内部维护指南补上虚线语义、遍历规则和对应测试命令。
- Seen 2×: #641 https://github.com/GigleAI/cavil-loop/pull/641#issuecomment-7058552797 · #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7071138777

### L499
- 规则：新增写法约定时，把适用范围写成检查实际扫描的文件，落笔前在该范围的现有示例里搜反例。
- 适用：为配合某个检查，在写作或编码指南里新增约定时。
- 为什么：检查只读编排指南，约定却写成适用全部外部文档，与现有可执行示例冲突，复审打回。
- 这样做是对的：返工后指南、根目录说明与检查脚本注释同步限定到中英编排指南，并写明其他文档的命令块不受约束。
- Seen 1×: #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7060423492

### L501
- 规则：验收某个操作生效时，从操作没生效就会得到不同结果的初始状态开始；先推演操作无效时的预期，与成功时相同就换状态或顺序。
- 适用：方案或测试要证明设置保存、手动覆盖、开关等操作确实生效时。
- 为什么：先让数值摊回顶栏再选「不折叠」，设置没写入也会通过，方案因此被复审打回。
- 这样做是对的：修订版从默认折叠状态开始选「不折叠」，核对立即摊开并在重启后保持，再选回折叠。
- Seen 2×: #645 https://github.com/GigleAI/cavil-loop/issues/643#issuecomment-7068905791 · #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7070683231

### L504
- 规则：需求只要求检查或把关时，工具默认只读；方案要让它代做原有步骤里的对外写入前，先列出新增的失败、重试与恢复路径，超出需求就收回这部分。
- 适用：方案为格式检查、校验类需求新增脚本或命令时。
- 为什么：让检查命令顺带开 PR、改正文后，结果不明、接手旧 PR、人工恢复等与需求无关的问题连续多轮打回。
- 这样做是对的：#650 的方案收回为只读本地检查，开 PR 和改正文沿用原步骤，下一轮方案复审通过。
- Seen 1×: #650 https://github.com/GigleAI/cavil-loop/issues/644#issuecomment-7069712362

### L505
- 规则：删掉或收窄一项检查前，列出它顺带拦下、而保留项依赖其不出现的输入，逐个喂给保留的检查，按应拦与应放行各断言一次。
- 适用：按复审意见或人的选择缩小校验范围时。
- 为什么：撤掉标签成对检查后，多余的结束标签让折叠深度算成负数，折叠内的关联行被放行。
- 这样做是对的：#650 返工后深度只在一处改变且最低为零，并配块内拒绝、块外接受的用例。
- Seen 1×: #650 https://github.com/GigleAI/cavil-loop/pull/650#issuecomment-7070933642

### L508
- 规则：为低频中断写恢复说明时，先给交人判断的最简做法；要加自动判断命令，先列全输入并交人确认是否值得。
- 适用：文档要为少见且判错会派错对象的中断写恢复步骤时。
- 为什么：手册里的自动判断命令连续四轮被找出会答错的输入，最终整段删除。
- 这样做是对的：删掉判断命令，改为先挂人工标签，看停在哪一步再派，看不清就保持交人。
- Seen 1×: #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7073940992

### L511
- 规则：给已有的响应、退回或失败处理路径加诊断记录时，让记录的编码与写入失败都不能阻断原响应，并用无法编码的输入和写不进去的记录走真实入口验证。
- 适用：在主流程或进程间协议里新增日志、计数等旁路记录时。
- 为什么：记录退回原因时遇到非 UTF-8 变量名抛错，退回应答没发出，原本成功的调用变成退出码 70。
- 这样做是对的：#657 返工后日志转义成单行、写失败吞掉，仍先写日志再应答，并用非法字节变量名、日志路径换成目录、写日志变慢三种情形经真实转发脚本验证；#863 对应方案打回后改为只由原断言决定测试过不过，现场记录缺项写「未知」、整理出错不换原报错，实现用记录读不到时画面正常照样通过、确实超时仍按原报错失败两例验证。
- Seen 2×: #657 https://github.com/GigleAI/cavil-loop/pull/657#issuecomment-7071301007 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391

### L512
- 规则：发拍板题前，逐个候选项对照 issue 的验收与明文禁令；违反的不作为可直接实施的选项，写成须由维护者先改需求。
- 适用：方案或交人评论给出两个以上实施选项时。
- 为什么：备选项要求把原断言改为期待退回，而 issue 明确禁止放宽该断言，方案复审打回。
- 这样做是对的：#648 第 5 版方案把该选项改为暂停实现、由维护者先改验收，下一轮方案复审通过。
- Seen 1×: #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7070116123

### L518
- 规则：人提的是带具体做法的问句时，先核实可行性；不能原样做到就先回答并停下，不接着改方案送审。
- 适用：人在 issue 或 PR 上用问句提出一种做法时。
- 为什么：提问被直接当成修改要求，方案改掉了原需求范围并进入复审，人事后才指出应先回答。
- Seen 1×: #660 https://github.com/GigleAI/cavil-loop/issues/647#issuecomment-7071011045

### L523
- 规则：搬迁或压缩规则文档时，验收对原文每条约束、例外和触发条件写明去处或删除理由，名称比对和体积只作辅助。
- 适用：方案或实现要整理、搬迁、压缩需要遵守的规则文字时。
- 为什么：首版验收只比反引号里的名称，保留脚本名而删掉行为约束仍能通过。
- 这样做是对的：#661 原文逐字搬迁，处置表加脚本逐句查找，找不到的句子逐句对到已有的等价文字。
- Seen 1×: #661 https://github.com/GigleAI/cavil-loop/issues/658#issuecomment-7071438200

### L524
- 规则：托管方案选拆 sub-issue 前，写明哪一块必须独立交付、拆后由谁收尾；写不出就用一个 PR 分主题提交。
- 适用：托管条目的方案考虑拆分时。
- 为什么：凭推算的排队与冲突成本拆分，还把关闭父条目留给人，连续两轮被打回。
- 这样做是对的：#658 第 3 版改为一个 PR 分主题提交，全量核对和汇总写进同一份正文，下一轮方案复审通过。#674 对应方案拆 6 个子项因中途版本行为不一致被打回，改回一个 PR 一次切换并补上在途旧记录接管。
- Seen 2×: #661 https://github.com/GigleAI/cavil-loop/issues/658#issuecomment-7071438200 · #674 https://github.com/GigleAI/cavil-loop/issues/656#issuecomment-7073720808

### L525
- 规则：PR 总结段写「只改注释和文档」或「不改行为」前，对照最终改动清单，有例外就在同一段写明改了什么和目的。
- 适用：PR 正文或托管总结段概括改动范围时。
- 为什么：正文写明改了一个测试，会贴给维护者的托管摘要却说全是注释和文档，代码复审打回。
- 这样做是对的：#661 返工后摘要按实际改动写，唯一的测试等待时间改动单列原因和不变的判定条件。
- Seen 1×: #661 https://github.com/GigleAI/cavil-loop/pull/661#issuecomment-7071982467

### L527
- 规则：引用外部账号内容（含工作流机器人自动开的单）里的事实时，交付正文只写条目编号和自己独立读到的结果，不照抄其中的链接。
- 适用：PR 正文或评论以外部账号开的 issue、留的评论作事实出处时。
- 为什么：自动失败报告里的运行地址原样进了 PR 正文，代码复审打回。
- 这样做是对的：返工后改为写报告的条目编号、失败任务名和独立读到的耗时。
- Seen 1×: #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7073605870

### L528
- 规则：开 PR 前发现托管等固定要求与复审通过方案的约定冲突时，带两种做法的后果交人选定，再按选择写交付。
- 适用：按复审通过的方案开 PR，而固定流程要求与方案里的关单、交接等约定不一致时。
- 为什么：方案定为合并时不关单，PR 按托管规则写了关闭关键词，代码复审打回后才交人。
- 这样做是对的：用表列出两种关联写法下何时关单、再失败记在哪、人要做什么，维护者勾选后补上验收步骤。
- Seen 2×: #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7073605870 · #876 https://github.com/GigleAI/cavil-loop/pull/876

### L529
- 规则：对拍或比较大段输出的测试失败时打印实际差异行，不只打印两侧开头的固定长度。
- 适用：新增或修改新旧对拍、整段输出比较的测试。
- 为什么：一次对拍不一致只留下两侧相同的开头，复跑未再现，原因无法查明。
- 这样做是对的：返工后不一致时打出两边完整的逐行差异，交付里照实写那一次原因未确认。
- Seen 1×: #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7073605870

### L531
- 规则：交出尚未达成 issue 验收条件的 PR 时，写明此刻合并会不会自动关单、未达成项由谁在哪里跟进，并登记进合并后待办
- 适用：PR 关联行会在合并时关闭 issue，而交人时仍有验收项未达成。
- 为什么：人可能在补验完成前合并，issue 随之关闭，未达成项没有登记去处。
- 这样做是对的：交人评论与 PR 正文同时写明剩余验收、合并后的关单结果、补验人和触发方式。
- Seen 1×: #670 https://github.com/GigleAI/cavil-loop/pull/670

### L532
- 规则：本机长任务超过停滞判定时限时，分次在前台运行并在时限内更新进展，不挂后台空等
- 适用：带停滞检测的派工流程里反复或长时间跑本机测试时。
- 为什么：补跑挂在后台、agent 空闲等待，被判为停着不动，先催促、再重新派工、最后转人工。
- 这样做是对的：一遍一遍在前台运行，每遍结束记录结果，让会话和条目都看得出仍在推进。
- Seen 1×: #670 https://github.com/GigleAI/cavil-loop/pull/670#issuecomment-7075498919

### L535
- 规则：需求只要求约定 agent 怎么做时，方案若要新增命令、记录格式或跨轮状态，先写明现有机制为什么不够；超出原需求的部分单列交人，不默认纳入。
- 适用：为派工说明、复审说明一类行为约定写方案时。
- 为什么：为省掉人多留一句话而自加自动恢复，方案反复改版仍收不住。
- 这样做是对的：收窄为复用现有「等继续」标记、不改任何命令后，方案复审通过。
- Seen 1×: #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7073786462

### L536
- 规则：方案为某种出错情形加事前证明前，先查后续是否已有复审或人工把关能拦住；能拦住就只写清做法，不另造证明。
- 适用：改动交付前还会再过一次把关的流程。
- 为什么：为证明旧复审仍适用，先后加版本基线和重审出口，每层都被找出反例。
- 这样做是对的：删掉适用性核对，改完照常交复审，由下一轮复审兜底。
- Seen 1×: #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7073786462

### L538
- 规则：改动配置模板或文档里某一项的默认值说明后，逐段读 diff，核对新说法落在目标项、各语言版本与实际判定一致、相邻项没有意外改动
- 适用：改默认值并同步含多个相邻配置项或多语言对照的说明时。
- 为什么：默认开启的英文说明写到相邻开关上，照说明省略配置会得到与预期相反的结果，代码复审打回。
- 这样做是对的：返工后相邻段恢复主干原文，默认开启的说明放回目标段并写明关闭写法，复审核对中英文一致。
- Seen 1×: #672 https://github.com/GigleAI/cavil-loop/pull/672#issuecomment-7074894952

### L539
- 规则：人要求的行为项目此前有过时，先查撤掉它的那次改动与撤前做法，以原样恢复为基准方案，偏离处单列理由后再出选择题。
- 适用：需求是找回以前有过、后来被改掉或停掉的行为时。
- 为什么：修订方案另设计一条只出附件的新路径，引出下载范围、签名密钥两道题；人指明照旧后两题全部作废。
- 这样做是对的：下一版先写撤掉前合入时打什么、发什么、用什么密钥并附版本实例，再写原样恢复与保留项。
- Seen 1×: #673 https://github.com/GigleAI/cavil-loop/issues/665#issuecomment-7074623407

### L542
- 规则：测试按名称从共享目录取产物、或自己拼期望的时刻文本时，用本次运行的标识和与被测相同的格式规则，并核对跨零点与固定夹具日期之后仍成立
- 适用：测试有固定日期命名的夹具、按名称取首个匹配，或断言含当前时刻的显示时。
- 为什么：固定日期夹具到当天后排到新产物前面，跨零点时期望缺日期，测试到时点自行变红并拖住无关改动。
- 这样做是对的：#674 取周报版本戳时排除固定名夹具，期望时刻跨天时带日期，并在主干固定提交复跑确认时刻用例原本就失败。
- Seen 1×: #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7080004933

### L550
- 规则：发说明故障的方案前，核对标题后第一段先用一个具体例子写清人遇到什么、本该怎样、实际怎样，内部文件名移进折叠块或同句解释。
- 适用：worker 发修复故障类的方案或修订版评论时。
- 为什么：首版方案先讲内部锁和日志文件名，读到下一段才看到实例，被方案复审打回。
- 这样做是对的：修订版第一段写复审通过后本该通知需求方、实际等两分钟无输出而中断，下一段才讲原因，下一轮方案复审通过。
- Seen 2×: #717 https://github.com/GigleAI/cavil-loop/issues/715#issuecomment-7178815562 · #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391

### L553
- 规则：合并同一目标的在途自动读取时，记下途中到达的更新版本，当前读取结束后目标仍落后就补读
- 适用：实现请求去重或在途任务合并，且在途期间数据可能继续变化时
- 为什么：首版在途时直接忽略第二次触发，详情已显示第二次修改，列表停在第一次修改
- 这样做是对的：返工记下目标版本，扣住首个应答的用例断言列表停在后一版且共读 2 次；同版本仍读 1 次，连续失败 2 次后停止
- Seen 1×: #727 https://github.com/GigleAI/cavil-loop/pull/727#issuecomment-7183770927

### L557
- 规则：测试要在本机系统或用户配置里做多步临时登记时，在第一次创建或写入前建立清理保护，并注入中途失败断言半份登记被清掉，配完整成功对照。
- 适用：只在测试会向系统登记、用户配置或共享位置分多步写入临时状态时。
- 为什么：清理对象在全部写完后才建立，后续写入一失败，已写的登记和目录就留在本机。
- 这样做是对的：#732 返工后清理对象先于任何创建存在，新用例让登记在第 1、2 次写入后失败，确认半份登记存在并在丢弃后删除（Windows 上尚未实跑）。
- Seen 1×: #732 https://github.com/GigleAI/cavil-loop/pull/732#issuecomment-7190898546

### L562
- 规则：按「无进展」判任务卡住时，进展只认该任务自己及其全部子步骤的调用，并测两例：无关调用正常返回时仍报警，子步骤持续回答超过时限时不报。
- 适用：新增或修改看门、停滞检测等靠进展信号判超时的逻辑时。
- 为什么：无关调用算进展会漏报卡住，漏记子步骤会误报。
- 这样做是对的：返工后按轮次身份记进展，补读的每个请求也计入，并配慢补读与单请求挂起两个用例。
- Seen 1×: #735 https://github.com/GigleAI/cavil-loop/pull/735#issuecomment-7196070083

### L563
- 规则：方案要在超时后另开新的等待或接收任务时，写明旧任务如何结束、并存数量上限和迟到结果由谁处理，并用连续多次超时验收任务数。
- 适用：设计超时重开、自愈重启等后台任务时。
- 为什么：旧任务一直不返回时会越积越多，迟到后还会与新任务抢消息。
- 这样做是对的：修订版取消重开接收任务，改由计时器兜底发起工作，并验收信号缺失一小时接收任务恒为一个。
- Seen 1×: #735 https://github.com/GigleAI/cavil-loop/issues/733#issuecomment-7192514483

### L567
- 规则：方案新增或恢复会持久化数据的输出时，在折叠区外写明去向、过滤范围和泄露风险
- 适用：方案让日志、文件或外部服务多收到内容，且内容可能带凭据或个人信息时。
- 为什么：首版方案知道恢复的报错不经脱敏，却只写在折叠块里，维护者不展开就无法判断安全代价。
- 这样做是对的：修订版在可见区写明两个日志去向和条件风险，恢复的输出先过现有令牌脱敏，验收加假令牌替换与过滤失败不落原文。
- Seen 1×: #743 https://github.com/GigleAI/cavil-loop/issues/739#issuecomment-7214319996

### L571
- 规则：对比外部工具行为的实验，每一组使用全新的隔离配置环境；复用过环境得出的结论作废重测，并在交付里更正。
- 适用：方案或根因分析靠 CLI、服务的对照实测下结论时。
- 为什么：复用跑过的配置目录，首版方案得出某账号键仍会弹确认框的错误结论。
- 这样做是对的：修订版用全新配置目录连测 3 次并与什么都不写对照，主动写明上一版结论有误，复审独立复跑支持更正。
- Seen 1×: #745 https://github.com/GigleAI/cavil-loop/issues/744#issuecomment-7228602633

### L581
- 规则：人提出的明确要求与建议一样写进「人的建议与采纳情况」，列原话、采纳内容、现状和复审是否推翻。
- 适用：方案或交付回应人工评论里提出的要求时。
- 为什么：以「明确要求直接采纳」为由省掉该段，读者看不到哪些地方会改，方案复审打回。
- 这样做是对的：修订版用表列出原话、统一改字的范围、已采纳未实现、复审未推翻，下一轮方案复审通过。
- Seen 2×: #771 https://github.com/GigleAI/cavil-loop/issues/764#issuecomment-7247562793 · #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7507423314

### L585
- 规则：只该对假外部服务运行的自动化入口，在打开用户配置、发出任何请求之前核对实际选中的全部目标地址都指向本机，任一不符即失败退出，不能只看测试模式开关
- 适用：新增或修改会自动登录或读写外部服务的冒烟、演练入口，且缺配置时会回退到真实地址时。
- 为什么：测试模式下少给一个地址会回退到真实服务，自动登录仍会启动。
- 这样做是对的：#782 返工后按实际选中的两个地址判断，缺一个、缺两个、不开测试模式各启动一次真应用，断言失败退出、未建配置目录、假服务零请求。
- Seen 1×: #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7264804989

### L597
- 规则：交给人的多步设置或待办清单，逐项写明最晚要在哪一步之前做完、哪些可以延后。
- 适用：交人评论或步骤文档里有多项人工设置，且各项的必需时点不同时。
- 为什么：清单不标时点，人分不清哪些会挡住下一步，需要回头追问。
- 这样做是对的：人追问后分成两组：首包送审前必填的测试资料，和首个正式版之前补齐即可的商店资料，并写进步骤文档。
- Seen 1×: #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7276852837

### L599
- 规则：交复审前，交付引用的远端测试运行有失败项时，先在同一提交重跑失败任务，把首次失败与重跑结果一起写进交付；仍红就查归因或带处理选项交人
- 适用：交付证据含远端测试运行（PR 检查或手动触发），且其中有失败项时。
- 为什么：带着红灯只写判断为偶发就送审，复审打回，多走一轮。
- 这样做是对的：#792 打回后对同一提交重跑失败任务，完整任务全绿，保留首次失败记录、未改代码，下一轮复审通过；#835 daemon 因 iOS 模拟器检查失败退回后，先读日志对照改动范围，再在同一提交重跑失败任务，首次失败与重跑结果一起写进交付、未改代码，复审核对运行次数与提交号后通过；#843 daemon 因 iOS 检查退回后，先从任务记录确认首次运行被取消、无运行机、无步骤，只重跑该任务并通过，未改代码，复审核对两次记录与提交号后通过。
- Seen 1×: #792 https://github.com/GigleAI/cavil-loop/pull/792#issuecomment-7268059151

### L600
- 规则：新增限定对外动作范围的开关时，未设置、写错和旧版调用方都停下该对外动作，不落到放开的默认值
- 适用：开关缺省会导致公开发布或对外提交，且配置与程序可能分步更新时
- 为什么：安装立即起一轮而内部设置尚未写入，缺省按公开处理，切换期间可能公开送审。
- 这样做是对的：缺方式时跳过或拒绝运行，用新旧入口叠加各中间配置状态断言零对外请求，并配显式放开的对照。
- Seen 1×: #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7293692214

### L601
- 规则：让人或脚本按记录里的进程号结束进程前，先核对进程归属与启动时间；读不出或对不上就不结束
- 适用：恢复步骤或脚本凭锁文件、运行记录里的进程号停进程时
- 为什么：异常退出留下的进程号可能已分给无关程序，只查进程是否存在会误停。
- 这样做是对的：无法可靠核对时撤掉结束进程的步骤，改为停用后续轮次并等待相关进程自行结束。
- Seen 1×: #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7294481509

### L602
- 规则：后续 PR 改变了同一 issue 上先前登记的合并后待办时，在本 PR 的待办里逐项写明旧项作废或改成什么
- 适用：同一 issue 分多个 PR 交付，且后一个改变了前一个要人做的步骤或验收结果时
- 为什么：汇总清单把旧的公开发版与送审步骤和新的仅内部步骤并列，照旧项做会违背新决定。
- 这样做是对的：在新待办里点名旧清单的手动发版项不再执行，并给出替代的核对项。
- Seen 1×: #795 https://github.com/GigleAI/cavil-loop/issues/780#issuecomment-7295583225

### L608
- 规则：需求或方案的一条里并列多个动作（如「落地并更新状态」）时，交付前逐个动作各配一条断言，在该动作应发生的时点检查。
- 适用：按经确认的范围条目实现，且一条里写了两个以上可观察结果时。
- 为什么：首版只做到来源结束即落地，状态仍等整轮结束；已有用例只核对数据，放过了缺口。
- 这样做是对的：返工后在另一来源仍挂起时断言本来源状态，覆盖恢复成功、确认未变和部分失败。
- Seen 1×: #810 https://github.com/GigleAI/cavil-loop/pull/810#issuecomment-7382973160

### L614
- 规则：在既有自动化流程里插入清理或预检步骤时，用「没有任何可清对象」和「系统值读不出」两种状态真跑整个入口，断言主流程照常完成
- 适用：给定时或批处理脚本新增清理、空间检查等前置或收尾步骤时。
- 为什么：首版在还没有任何安装包、或磁盘空间读不出时整轮直接失败。
- 这样做是对的：返工后列不到文件按没有处理，读不出空间就不做检查、照常构建。
- Seen 1×: #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7427906312

### L618
- 规则：用锁目录、锁文件表示「有人在跑」时，锁和主人身份一步建成，或写明中断在两步之间的残留如何认出并回收；用只剩空锁的现场连跑两轮真实入口。
- 适用：新增或改动进程间互斥锁的脚本与服务时。
- 为什么：先建目录后写进程号，中断后留下没有主人的锁，每一轮都当成有人在跑并静默退出。
- 这样做是对的：锁改为指向主人进程号的符号链接一步建成，遇到同名目录先按残留判断；空锁、无效编号、主人退出各走真实启动入口，断言下一轮确实继续执行。
- Seen 1×: #828 https://github.com/GigleAI/cavil-loop/pull/828#issuecomment-7426720633

### L619
- 规则：给外部命令加时限时，用超时后仍有子进程占着输出的替身验证调用方按时返回，不用命令替换收这类命令的输出。
- 适用：脚本给公证、上传等可能长时间不返回的命令设时限时。
- 为什么：主命令超时结束后，命令替换仍等残留子进程关闭管道，时限不起作用。
- 这样做是对的：实测发现超时后仍等了 60 秒，改为输出写文件，2 秒上限实测几秒内结束。
- Seen 1×: #828 https://github.com/GigleAI/cavil-loop/pull/828

### L620
- 规则：下载或生成的文件须通过校验才启用时，用合法的新内容走真实入口并断言确实换成了新内容，不只断言坏内容被拒。
- 适用：带「校验不过就沿用旧版」回退的更新、部署流程。
- 为什么：临时文件名让语法检查认不出模块，合法的新脚本每次都被拒并沿用旧版。
- 这样做是对的：测试中发现后把临时文件改为保留模块扩展名的名字，新脚本才能通过校验。
- Seen 1×: #828 https://github.com/GigleAI/cavil-loop/pull/828

### L621
- 规则：把 PR 交给同机 daemon 复审或返工前，确认手动或其他工具的工作区没有未提交、未推送的改动，并让它释放该分支。
- 适用：在 daemon 所在机器上用别的工作区开发或开 PR，之后交给 daemon 处理时。
- 为什么：分支仍被另一个工作区签出，daemon 无法建工作目录，PR 暂停转人工。
- Seen 1×: #829 https://github.com/GigleAI/cavil-loop/pull/829#issuecomment-7433695597

### L623
- 规则：程序把评论里的内容当作 agent 交付或代当前账号发出前，按作者的实际仓库权限认定来源；「不是当前账号」「是组织成员」不算依据，查不到就不代发。
- 适用：客户端或脚本从多账号可评论的线程里挑内容代发或放行时。
- 为什么：只排除当前账号时，别人的勾选会以人的名义发出；改按组织身份后，只读成员仍能顶替。
- 这样做是对的：#833 返工后逐个作者查实际权限，可写、不可写、未知各断言实际发出的正文，负例旁配有写权限的正对照。
- Seen 1×: #833 https://github.com/GigleAI/cavil-loop/pull/833#issuecomment-7467165941

### L624
- 规则：方案按时间先后挑「当前有效」内容时，推演之后留言再回头改、内容原地替换而发表时间不变、旧内容后来被编辑三种顺序，并写进验收。
- 适用：方案从评论或记录里按时间选取当前版本时。
- 为什么：首版只认晚于人最近留言的方案，提问后回原方案打勾、记录原地换版都会漏选。
- 这样做是对的：#832 修订版按当前版本内容的发出时间选取，验收列出留言后改勾、记录换版后改勾、旧方案打勾不变新。
- Seen 1×: #833 https://github.com/GigleAI/cavil-loop/issues/832#issuecomment-7466586670

### L626
- 规则：方案为评论、回复类人工指令设计系统行为时，第一版写明回复本身是否改变状态或启动动作；要由回复触发自动动作须交人确认，不从需求措辞推定。
- 适用：需求用「授权」「同意」等词描述人工回复、而要据此设计系统行为时。
- 为什么：把一条回复授权两件事读成回复后自动开工，交接设计多轮打回后整块删除。
- 这样做是对的：人指出回复不改状态、开工靠改标签后，回复只登记合并授权，派工队列与认领一处不改。
- Seen 1×: #842 https://github.com/GigleAI/cavil-loop/issues/837#issuecomment-7481762183

### L627
- 规则：附加内容生成失败仍照常对外写入的降级路径，要保留后续放行判断依赖的记录，并用降级写入后触发条件消失的跨轮用例验证。
- 适用：一次对外写入同时带给人看的附加内容和后续判断依据，且附加内容可能生成失败时。
- 为什么：授权段生成失败时照发交人说明，受控改动撤掉后会被当成从没交过人。
- 这样做是对的：每次交人另记一行受控文件标记，不论授权段是否生成；用拉不到提交后再撤掉受控改动的用例断言仍交人。
- Seen 1×: #842 https://github.com/GigleAI/cavil-loop/pull/842#issuecomment-7498723257

### L628
- 规则：请人按某一版改动给出批准时，查看链接固定到批准记录里的提交和比较基准，并用说明发出后内容又更新的场景验证。
- 适用：程序发出带查看链接的批准请求，且批准绑定特定版本时。
- 为什么：链接指向实时文件页，人看到的可能是新提交，回复批准的却是旧提交。
- 这样做是对的：链接改为分叉点到授权提交的对比地址，说明里写明链接固定在该提交，并断言链接内容。
- Seen 1×: #842 https://github.com/GigleAI/cavil-loop/pull/842#issuecomment-7498723257

### L630
- 规则：发改前改后对比图前，用同一窗口和列宽出图并逐区对照，目标以外的差异要么消除、要么在正文写明成因。
- 适用：界面方案用改前改后图展示局部改动时。
- 为什么：改后图里声称不变的区域也换了行，与方案的对比表矛盾，方案复审打回。
- 这样做是对的：修订版固定各列宽度后重出改后图，并写明没拖过列宽时自动列宽会重排。
- Seen 1×: #843 https://github.com/GigleAI/cavil-loop/issues/841#issuecomment-7498265436

### L631
- 规则：方案写改动量或代价的倍数、比例估算时，写明比较的是什么（工时、改动范围或代码量）和依据；给不出就只列可核实的代价项。
- 适用：方案用改动量或代价比较、取舍备选做法时。
- 为什么：首版方案写支持另一种数据来源的改动大约多一倍，没有比较口径，被方案复审打回。
- 这样做是对的：修订版删掉倍数估算，只列要多读多存字段、处理字段缺失和两种来源冲突。
- Seen 1×: #844 https://github.com/GigleAI/cavil-loop/issues/840#issuecomment-7498315372

### L634
- 规则：新增会自动写某个对外字段的功能时，列出已在写同一字段的自动化，逐一写明同开时谁让路，并用同开的用例验收。
- 适用：给负责人、标签等已有自动写入方的字段再加一条自动写入路径时。
- 为什么：方案只验收新规则自身时，旧的指派规则仍会在点名场景多加一人，被方案复审打回。
- 这样做是对的：两项自动指派共用同一份等人标签判断，旧规则在初判和写前复判都让路，验收覆盖单开、同开和两次读取之间才点名。
- Seen 1×: #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459

### L635
- 规则：复现或对拍需要改写、打桩仓库脚本时，先建独立临时副本，确认写入目标在副本内再写。
- 适用：worker 或复审写临时复现夹具，且夹具会替换仓库里的脚本时。
- 为什么：复审的复现夹具把三份派工脚本写成了桩，污染了同时运行的快速检查。
- 这样做是对的：发现后逐文件还原并确认工作树干净，重跑快速检查，补充复现改在隔离副本里做，结论里如实写明。
- Seen 1×: #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499464155

### L642
- 规则：复用之前发出的对外指令评论前，核对这个对象最近一条同类指令的参数与本次一致，任一不符就另发。
- 适用：重试或续办流程沿用已发出的评论、通知充当本次指令时。
- 为什么：旧评论写着旧目标分支，或较早的正确说明盖过最新的错误说明，接手方会照错分支处理。
- 这样做是对的：两条续办路径共用「最近一条是否写着当前目标分支」的判断；main → hot → main 前两次换标签失败，第三次先发新说明再换，第四次不重复发。
- Seen 1×: #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7536677917

### L643
- 规则：连续失败计数在读取证明原失败条件已解除时立即清零，不等后续写入成功。
- 适用：读取失败按连续次数退避，且读取成功后还有可能失败的写入步骤时。
- 为什么：后续写入失败绕过清零，下一次读取失败沿用旧次数，直接进入低频重试。
- 这样做是对的：读不全进入慢速重试后读全、发评论失败，断言计数已清零；再次读不全时从 1 数起。
- Seen 1×: #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7513596042

### L644
- 规则：方案声明本次批准范围后，逐个后续分支核对没有超出该范围；超出的分支写明先停下交人确认。
- 适用：方案按排查结果分出多种后续做法，且开头限定了批准范围时。
- 为什么：开头说只批准测试改动，后面的分支又允许直接改产品，人不清楚批准的是什么。
- 这样做是对的：修订版在开头写明只批准测试改动，查出要改产品就先发复现结果和拟改范围等维护者确认。
- Seen 1×: #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391

### L645
- 规则：为偶发失败加现场记录时，动作当下的证据在动作发生前开始采集，并与失败时的状态分开记录。
- 适用：只在根因未明、靠补现场记录等下一次失败时。
- 为什么：超时后才查看页面，看到的是已经变化的状态，会误判动作发生时的情形。
- 这样做是对的：点击前挂好手指事件与元素出现、消失的监听，点前点后分别记位置，失败说明里与结束时状态分列；#867 在点击前挂按下事件监听，详情没打开时报出按到的元素与卡片点击前后位置，并用故意点标签删除按钮的临时改动确认报错内容（自报）。
- Seen 1×: #863 https://github.com/GigleAI/cavil-loop/issues/856#issuecomment-7510180391

### L652
- 规则：修只在某个环境出现的失败时，在同一浏览器引擎或系统上复现并做改前改后验收，交付写明实际环境。
- 适用：失败只在特定引擎、系统或运行器上出现，要写方案验收或交付证据时。
- 为什么：原失败发生在一种引擎上，验收却指定另一种，证明不了原失败已修。
- 这样做是对的：修订版改用原失败的 WebKit，同一用例改前重复 30 次失败 5 次、改后 0 次（自报）；#895 在每晚同一引擎上复现，时序用例改前重复 40 次红 2 次、改后 40 次全过，写明本机补库方式和没有必现用例（自报）；#967 在 WebKit 上换成测试机默认字体，复现出与每晚报错相同的数值后再修，两种字体下旧代码红、新代码绿，并写明测试机结果待合并后首晚确认、真实 iPhone 未看。
- Seen 1×: #879 https://github.com/GigleAI/cavil-loop/issues/873#issuecomment-7690533981

### L656
- 规则：缩小或豁免一条检查前，把其中并列的独立条件逐项写明豁免与否，保留项配一个应拦的对照
- 适用：给审查清单、校验规则或派工说明加豁免、收窄适用范围时。
- 为什么：按编号整条豁免，会连带放过同一条里另一项独立检查。
- 这样做是对的：方案打回后把一条检查拆成两半，只豁免重复展示，保留正文与交付一致性检查，验收加缺引用应放行、现状矛盾应拦的对照。
- Seen 1×: #881 https://github.com/GigleAI/cavil-loop/issues/880#issuecomment-7729556654

### L658
- 规则：为交接半途失败新增本机持久状态前，先比较「不记状态、下一轮重新判断」会多丢什么（实测），把差别与维护代价交人选定。
- 适用：仅当动作前的保护已能防止丢工作、新状态只用来保证一定等人确认时。
- 为什么：记录的写、读、列、删每步都要失败安全，约 620 行连续五轮复审仍有漏洞，最后整段删除。
- 这样做是对的：用表对照断网、换标签失败下两种做法，写明都不会从主干重来；人选更简单的做法后删掉本机记录。
- Seen 1×: #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8294741267
