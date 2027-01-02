# 目录经验：`tests/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L83
- 规则：给 daemon 新增默认开启、且会在派工时多读 GitHub 的配置开关时，同一提交在 tests/ 下所有「与改动前对拍」的测试配置里把它写成空值（照已有默认开开关的做法），并本机实跑这些对拍测试，不只跑 `bash tests/run.sh --quick`。
- 适用：tests/ 里按 GitHub 调用序列与改动前版本逐条对拍的测试。
- 为什么：PR #701 的新开关默认开，每次派工多出的条目、权限读取混进 ci-failure-report、concurrent-work、heavy-test、poll-runlog、stuck-worker 的调用对拍；本机快速检查全过，所交提交的 CI 却有 6 个分片失败（其中 4 个来自这类对拍），被复审打回。
- 这样做是对的：PR #701 返工后五处照已有做法把新开关置空，五个对拍各自实跑通过；默认开启的行为仍由独立的真实派工测试覆盖，没有靠删断言绕过。
- Seen 2×: #701 https://github.com/GigleAI/cavil-loop/pull/701#issuecomment-7153252813 [tests/] · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7082576743 [tests/]

### L90
- 规则：测试里的假进程用 `read -t` 限时逐行读输入时，超时读到的半行要缓存并与下次读到的内容拼接，读到完整行才写出；验证时构造一行跨过时限分两段送入。
- 适用：tests/ 下用 shell 假 agent 接收 daemon 输入的测试。
- 为什么：PR #900 查明，卡住检测测试的假 agent 在一行读到一半时超时会丢掉前半行，催促标记可能丢失；问题不是该 PR 引入的，旧 CI 红灯是否仅由此造成属于推断。
- 这样做是对的：PR #900 只改测试接收端，不放宽断言、不加重试，复审用拆行输入对拍新旧读法（https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7938686606）。
- Seen 1×: #900 https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7938505597 [tests/]

### L101
- 规则：测试在假服务处理写请求期间杀掉被测进程后，断言「写入已生效」前先等假服务给出该次写入落盘完成的信号，不用立即断言或固定睡眠。
- 适用：tests/ 里用假 GitHub 的请求钩子注入进程中断的端到端用例。
- 为什么：等到被测进程退出不代表假服务已写完，默认回归曾因此偶发失败。
- 这样做是对的：假 GitHub 在加标签完整落盘后留下完成记号，测试等到记号再断言；请求确实没写成的恢复场景另设用例。
- Seen 1×: #394 https://github.com/GigleAI/cavil-loop/pull/394#issuecomment-6812307865 [tests/]

### L134
- 规则：真实 tmux 测试核对长字符串时，不在未合并软换行的 capture-pane 输出里搜完整串；改读被测程序写的结果文件，或用 capture-pane -J。
- 适用：tests/ 下从 tmux 窗格内容判断假 agent 输出的测试。
- 为什么：80 列窗格把令牌拆成两行，程序实际拿到了值，测试却报缺失。
- 这样做是对的：假 agent 把名字、进程号和令牌写进结果文件，测试读文件断言。
- Seen 1×: #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6699378605 [tests/]

### L135
- 规则：运行派工脚本的测试，按夹具编号生成的固定 /tmp 路径不得与真实条目或其他测试相撞；编号按进程派生或隔离路径，并两份同时跑验证。
- 适用：tests/ 下经真实派工脚本渲染提示词的测试。
- 为什么：同机另一工作区跑同名测试时互相覆盖提示词文件，结果随并发时机变红。
- 这样做是对的：复审用进程派生的夹具编号隔离后 22 项全过；切换测试换掉编号后两份并跑均通过。
- Seen 6×: #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6701028057 [tests/] · #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6700111802 [tests/] · #242 https://github.com/GigleAI/cavil-loop/pull/242#issuecomment-6705185136 [tests/] · #264 https://github.com/GigleAI/cavil-loop/pull/264#issuecomment-6715018103 [tests/] · #352 https://github.com/GigleAI/cavil-loop/pull/352#issuecomment-6765707982 [tests/] · #420 https://github.com/GigleAI/cavil-loop/issues/396#issuecomment-6814188148 [tests/]

### L138
- 规则：测试入口按单位名收集并行结果时，启动任何子进程前先去重（含整文件与其中一段重叠），或给每次执行独立标识并分别检查退出码。
- 适用：tests/run.sh 一类接受点名列表、用名字做日志与完成标记的并行调度入口。
- 为什么：同名两次执行共用完成标记，第一份通过、第二份失败时入口仍报全绿。
- 这样做是对的：展开单位后统一去重并提示，用真实入口跑重复点名与整文件加单段两种输入，断言每个单位只执行一次。
- Seen 1×: #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6699941665 [tests/]

### L139
- 规则：经派工脚本的测试在开头清掉派工会话带入的环境变量，并在带这些变量的环境与干净环境各跑一次，结果须一致。
- 适用：tests/ 下会读取 DISPATCH_ 一类派工变量、可能由 worker 会话直接运行的测试。
- 为什么：外层会话的派工变量漏进 autopilot 测试，本分支与 main 都红了同样的提示词断言。
- 这样做是对的：发现红项后在 main 上复现以区分既有问题，再用 env -u 清掉派工变量复跑并写明命令。
- Seen 15×: #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6699886143 [tests/] · #239 https://github.com/GigleAI/cavil-loop/pull/239 [tests/] · #242 https://github.com/GigleAI/cavil-loop/pull/242#issuecomment-6705341744 [tests/] · #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6706605581 [tests/] · #265 https://github.com/GigleAI/cavil-loop/pull/265#issuecomment-6715309049 [tests/] · #383 https://github.com/GigleAI/cavil-loop/pull/383 [tests/] · #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6812421686 [tests/] · #946 https://github.com/GigleAI/cavil-loop/pull/946#issuecomment-8111781788 [tests/] · #546 https://github.com/GigleAI/cavil-loop/pull/546#issuecomment-6887542339 [tests/] · #563 https://github.com/GigleAI/cavil-loop/pull/563#issuecomment-6917215687 [tests/] · #565 https://github.com/GigleAI/cavil-loop/pull/565 [tests/] · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7042778243 [tests/] · #754 https://github.com/GigleAI/cavil-loop/pull/754#issuecomment-7237118422 [tests/] · #881 https://github.com/GigleAI/cavil-loop/pull/881#issuecomment-7730381170 [tests/] · #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8277413900 [tests/]

### L142
- 规则：给测试文件加负对照时，负对照结论另行记录，或在进入负对照前保存回归计数；只有回归计数确实不含负对照结果的文件才声明 REPORT_REGRESS_ONLY=1。
- 适用：tests/ 下用 report_counts 汇报计数且带负对照的测试文件。
- 为什么：负对照常给同一组通过、失败变量加数，开启负对照后结果会同时进入回归栏和负对照栏。
- 这样做是对的：冒烟测试保存并恢复正式回归计数，入口自测把负对照结论单独记录，之后才声明只含回归。
- Seen 1×: #225 https://github.com/GigleAI/cavil-loop/pull/225#issuecomment-6701193503 [tests/]

### L154
- 规则：与改动前版本对拍拼装输出时，先把两边各自的脚本目录换成同一占位符，并断言两边都出现占位符后再比较。
- 适用：tests/ 下把改动前脚本取到临时目录、与当前版本对拍提示词或交接段的测试。
- 为什么：输出里的命令带脚本所在目录，新旧目录不同会让 CI 变红；本机因安装目录变量使两边指向同一处而一直是绿的。
- 这样做是对的：两边在同一隔离环境渲染，各自目录规范化后逐字节比较，缺占位符判红。
- Seen 1×: #242 https://github.com/GigleAI/cavil-loop/pull/242#issuecomment-6705341744 [tests/]

### L202
- 规则：会起子进程造假测试文件的自测，开头取消导出外层的负对照开关（本文件仍可读取），要测开关传递的用例在命令上显式带上，并在开关开、关两种环境各跑一次。
- 适用：tests/ 下测试框架自测一类、自身受 MUTATION 开关控制又会启动子测试的文件。
- 为什么：子进程继承 MUTATION=1 后，假测试文件按负对照模式报数，9 条普通断言变红。
- 这样做是对的：#288 用 export -n MUTATION，需要传递开关的用例保留命令上的 MUTATION=1，两种方式回归都是 118 通过 0 失败。
- Seen 1×: #288 https://github.com/GigleAI/cavil-loop/pull/288 [tests/]

### L281
- 规则：假外部命令里调用真命令用绝对路径，不改写 PATH 使其他假命令失效。
- 适用：tests/ 下同时替换 gh、timeout 等外部命令的沙盘测试。
- 为什么：假 timeout 改了 PATH，轻量检查调到了真的 gh，测试向真实 GitHub 发出了请求。
- 这样做是对的：假 timeout 以绝对路径调用真 timeout，PATH 保持指向假 gh。
- Seen 1×: #390 https://github.com/GigleAI/cavil-loop/pull/390 [tests/]

### L319
- 规则：给派工说明新增默认追加段时，搜出 tests/ 下所有与改动前版本逐字对拍拼装结果的测试，排除新段并本机实跑，不只跑 `bash tests/run.sh --quick`。
- 适用：scripts/ 拼装派工说明时新增追加段，且 tests/ 有新旧逐字对拍时。
- 为什么：新增共用规则段后有 3 个对拍测试因没排除它而失败，同一提交的快速检查没有报出这三项。
- 这样做是对的：在各对拍测试里只排除新增的那一段，其余内容仍逐字比较，修正后重跑这些测试通过。
- Seen 4×: #944 https://github.com/GigleAI/cavil-loop/pull/944 [tests/] · #626 https://github.com/GigleAI/cavil-loop/pull/626 [tests/] · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074620837 [tests/] · #672 https://github.com/GigleAI/cavil-loop/pull/672 [tests/]

### L332
- 规则：测试要区分进程自行以 128 加信号编号退出和被该信号杀死时，不用 Bash `wait` 的退出码，改读 Python `subprocess` 的返回值等能分开两者的结果。
- 适用：tests/ 下验证服务收到结束信号后退出方式的测试。
- 为什么：Bash `wait` 对两种情况都给 143，改坏后服务管理器不再拉起，测试仍全绿。
- 这样做是对的：先确认服务答过请求再发信号，断言返回值为 143；改成被信号直接结束时读到 -15，测试变红。
- Seen 1×: #961 https://github.com/GigleAI/cavil-loop/pull/961#issuecomment-8225265512 [tests/]

### L338
- 规则：测试用假系统服务按整机进程认分组成员时，自造的分组编号要带本次运行的进程号，并两份同时跑验证。
- 适用：tests/ 下自带假 systemd、按进程表找成员并会停进程的测试。
- 为什么：编号固定时，两份测试同时跑会停掉对方的进程，单份运行看不出来。
- 这样做是对的：#420 并发验收查出 heavy-test 两份互停进程，把本次进程号放进编号前 8 位后并发全绿。
- Seen 1×: #420 https://github.com/GigleAI/cavil-loop/pull/420 [tests/]

### L345
- 规则：改 daemon 向 gh 传正文的方式时，假 GitHub 要按真 gh 读取文件参数，并在调用记录里展开内容，再复跑新旧对拍。
- 适用：tests/ 下按 GitHub 调用记录与改动前版本对拍的测试。
- 为什么：调用记录里留着每次不同的临时文件名，三组对拍因此变红。
- 这样做是对的：记录里把 `-F 键=@文件` 展开成文件内容，对拍比较实际发出的正文。
- Seen 1×: #432 https://github.com/GigleAI/cavil-loop/pull/432#issuecomment-6819205079 [tests/]

### L380
- 规则：给测试入口或测试流程新增经环境变量传入的开关时，读流程步骤真跑或起子测试的自测先清掉该变量，并带着该变量再跑一次。
- 适用：tests/ 下会执行流程文件步骤或再起测试入口的自测。
- 为什么：流程传入的比较基点变量被发版自测继承，首次远端运行变红。
- 这样做是对的：发版自测开头清掉继承的基点变量，再带着该变量复跑一次，全部通过。
- Seen 1×: #504 https://github.com/GigleAI/cavil-loop/pull/504 [tests/]

### L404
- 规则：测试强杀持锁的进程树后马上断言锁可再拿时，先自上而下暂停整棵树再逐个强杀，或等继承锁的进程全部退出，不由叶到根边杀边让父进程继续运行。
- 适用：tests/ 下强杀带子进程的持锁进程树、随后用非阻塞方式拿锁或断言锁已释放的测试。
- 为什么：杀掉循环里的子进程后，尚存的父 shell 可能又起一个继承锁描述符的新子进程，下一次拿锁偶发失败（根因为 worker 自报，复审未独立验证）。
- 这样做是对的：先对整棵树发 SIGSTOP 再逐个 SIGKILL，或断言前等继承锁的进程退出（来源 PR 只提出修法，尚未实施和验证）。
- Seen 2×: #546 https://github.com/GigleAI/cavil-loop/pull/546#issuecomment-6887938568 [tests/] · #547 https://github.com/GigleAI/cavil-loop/pull/547#issuecomment-6889698580 [tests/]

### L457
- 规则：给项目配置登记表增删项时，在与最新主干的合并结果上跑 `bash tests/project-config.test.sh`，分组项数的固定断言按合并后的实际值更新。
- 适用：scripts/config-fields.txt 增删登记项，且主干同期可能也改了登记表时。
- 为什么：主干与本 PR 各加一项，分支上单独看不出问题，CI 在合并结果上项数断言变红，合并被打回。
- 这样做是对的：合入主干后把组内高级项数改为 25，项目配置测试 356 通过、0 失败。
- Seen 1×: #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7042929088 [tests/]

### L471
- 规则：测试从含中文的输出里抽取内容时，不用带中文字符的否定字符类等依赖语言环境的匹配，交付前在 env -i 且不设语言环境下跑一遍。
- 适用：tests/ 下对中文输出做 grep 抽取和断言的测试。
- 为什么：不设语言环境时中文被按字节截断，断言漏掉应核对的编号而变红。
- 这样做是对的：改为只用固定文字和数字、十六进制字符类抽取，两种语言环境下都跑通。
- Seen 1×: #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7056798969 [tests/]

### L473
- 规则：递增 daemon 的判定规则版本号时，同一提交在与改动前版本比较本机状态内容的测试里把版本号归一，并本机实跑这些测试。
- 适用：scripts/ 里递增判定规则版本号，且 tests/ 有新旧本机状态内容对拍时。
- 为什么：状态记录开头带规则版本号，升版后新旧两边只差这一处，CI 变红。
- 这样做是对的：比较前把两边的规则版本抹成同一占位，其余字段仍逐字比较。
- Seen 1×: #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056099008 [tests/]

### L487
- 规则：测试从历史提交取旧版程序做对拍时，取出它所在的整个目录，不在测试里逐个点名依赖文件。
- 适用：tests/ 下从合并基点等提交取出旧版脚本或服务、启动后对拍的测试。
- 为什么：旧服务只取了两个文件，服务新增一个依赖后基点版本启动即退出，主干测试一直红并拦住其他 PR。
- 这样做是对的：改用 git archive 取整个服务目录，含与不含新依赖的两种基点都实测对拍通过；目录外的依赖仍需另行核对。
- Seen 1×: #637 https://github.com/GigleAI/cavil-loop/issues/632 [tests/]

### L500
- 规则：核对脚本输出里的占位符是否替换时，目标行缺失判失败，并按每个入口逐一比对期望值（含应为空、应原样保留）。
- 适用：tests/ 下经真实派工脚本读取提示词、核对占位符替换的测试。
- 为什么：标记下没有下一行也被判为已替换，且三个入口只要一个通过就放行。
- 这样做是对的：返工后为每个名字、每个入口写明期望值，标记或其下一行缺失都判失败，并带对应的判定自测。
- Seen 1×: #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059919532 [tests/]

### L519
- 规则：测试的退出清理只删本次分配成功后登记的路径，不按可能从环境继承的变量删目录；删除失败要让整份测试非零退出。
- 适用：tests/ 下在退出处理里删临时目录的测试与公共沙盒脚本。
- 为什么：清理在分配目录前就登记，启动失败时删掉了环境带来的目录；删除失败仍报成功。
- 这样做是对的：分配成功后才用返回的路径登记删除；用继承的哨兵目录加启动失败跑真实测试文件，断言哨兵仍在。
- Seen 1×: #660 https://github.com/GigleAI/cavil-loop/pull/660#issuecomment-7071733065 [tests/]

### L526
- 规则：改测试文件开头注释后，用 `bash tests/run.sh --list` 与 `--changed-from <起点> --list` 对拍改动前后，注释里不点名本不该选中它的测试或文档文件，不动分类标记行。
- 适用：tests/ 下往 `*.test.sh` 里新增、搬迁或改写注释时。
- 为什么：测试入口会读分类标记和注释里的文件名来挑测试，搬来的说明点名另一测试文件后，无关测试被多选中。
- 这样做是对的：#661 把该段规则移到读这项设置的函数上方，测试文件与主干逐字相同，再用两份克隆经真实入口对拍叶子文件。
- Seen 1×: #661 https://github.com/GigleAI/cavil-loop/pull/661#issuecomment-7071982467 [tests/]

### L575
- 规则：经 `scripts/_lib.sh` 跑真实脚本、又用假命令替身的测试，把 `HOME` 指向本次的空目录，不让 `$HOME/.local/bin` 里的真程序排到替身前面。
- 适用：tests/ 下加载公共脚本库、靠 PATH 放假 codex 等命令行替身的测试。
- 为什么：公共库把 `$HOME/.local/bin` 放到 PATH 最前，本机装了真 codex 时主干同样红 4 项，而 CI 机器没有该文件所以是绿的。
- 这样做是对的：`tests/worker-selection.test.sh` 改用空 HOME、断言不变，在 worker 会话环境与真 HOME 下均 16 通过、0 失败。
- Seen 1×: #754 https://github.com/GigleAI/cavil-loop/pull/754#issuecomment-7237118422 [tests/]

### L580
- 规则：经派工脚本测「托管开启」的提示词时，给被测的每个派工入口传托管派工标记与授权编号，不只配置托管标签名，并断言托管段实际出现在成品里。
- 适用：tests/ 下经真实派工脚本核对提示词、且要覆盖托管配置时。
- 为什么：只配置托管标签名不会让托管段生效，worker 入口仍按普通任务派工，新增断言全绿却没测到承诺的配置。
- 这样做是对的：返工后给四个 worker 入口单独加托管开关并带授权编号，复审入口不受影响；全开组断言托管、往返记录、等前置三段都在，全关组断言都不在。
- Seen 1×: #759 https://github.com/GigleAI/cavil-loop/pull/759#issuecomment-7239635302 [tests/]

### L622
- 规则：含「与改动前版本对拍、两边相同就跳过」分组的测试文件，按对拍真跑时的耗时对照单个单元时限，接近或超过就用现有分段机制拆开，不删改断言。
- 适用：tests/ 下带新旧对拍分组的 shell 测试及其 CI 参考时间，尤其是分支改了 scripts/ 时。
- 为什么：主干上对拍被跳过、耗时偏短，改了脚本的分支要真跑，整份文件在 CI 超过 900 秒时限被判超时。
- 这样做是对的：用现有分段机制拆成 3 段、共用辅助函数上移，同步参考时间与拆分清单，三段合计通过数与对拍组数和拆分前整份一致。
- Seen 1×: #831 https://github.com/GigleAI/cavil-loop/pull/831#issuecomment-7436074482 [tests/]

### L655
- 规则：能从源码直接判定、需在提交前拦住的一致性检查放进 `# kind: guard` 测试，并核对 `bash tests/run.sh --kind guard` 会选中它。
- 适用：tests/ 下新增或安置源码、配置一致性检查时。
- 为什么：首版方案把比对加进 meta 类入口测试，提交前钩子不会执行，被方案复审打回。
- 这样做是对的：新增独立的分片一致性 guard 检查，提交前钩子实际跑到它。
- Seen 1×: #879 https://github.com/GigleAI/cavil-loop/issues/873#issuecomment-7690533981 [tests/]
