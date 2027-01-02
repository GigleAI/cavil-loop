# 目录经验：`scripts/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L77
- 规则：复审范围脚本记录的基线指纹，必须与复审实际读到的那份正文来自同一次读取，写基线前只核对版本未变；测试覆盖展示与指纹之间评论被原地编辑，断言不写基线、下一轮回到全量。
- 适用：scripts/ 下按评论正文与指纹计算复审基线的脚本。
- 为什么：PR #624 首版把范围命令给出的当前指纹当作审阅版本，评论在审阅与指纹之间被改成另一版时，写前校验仍会通过，下一轮会漏掉未审的编辑。
- 这样做是对的：PR #624 返工后全文与指纹出自同一次读取，指纹命令必须带期望值，不符就退出码 3、不写基线（https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7055708172）。
- Seen 1×: #624 https://github.com/GigleAI/cavil-loop/pull/624#issuecomment-7055510153 [scripts/]

### L89
- 规则：改按分隔符切字段的登记解析时，只去掉实际用于分栏的那一个分隔符，内容里的同一字符原样保留；判空把全部空白与分隔符按同一规则处理，经真实解析入口覆盖中间字段和最后字段。
- 适用：scripts/ 下解析合并后待办登记一类「标签：内容」分栏文本的代码。
- 为什么：PR #900 首版把字段末尾属于内容的竖线一并删掉；修复时新的判空又把只含竖线加制表符或全角空格的字段当成已填，连续两轮打回。
- 这样做是对的：PR #900 终版两条规则收在一个拆分函数里，并枚举空白、分隔符与正文的组合，复审通过（https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7938204218）。
- Seen 1×: #900 https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7937470988 [scripts/]

### L132
- 规则：在可能被人分屏的 tmux 会话里定位 worker 窗格，用创建时记录的 pane id 并核对所属会话，不按排列顺序；认不出时不挑某一个窗格动手。
- 适用：scripts/ 下对会话内某个窗格换程序、停进程、判活或挂日志的派工代码。
- 为什么：split-window -b 让人的窗格排到前面，人的程序被终止，旧 worker 和新程序同时运行。
- 这样做是对的：记录 pane id 后，用真实 tmux 在 worker 前方分屏再切换，断言旧 worker 已停、人的程序存活、新程序在原窗格。
- Seen 2×: #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6699378605 [scripts/] · #354 https://github.com/GigleAI/cavil-loop/issues/339#issuecomment-6764965304 [scripts/]

### L133
- 规则：开启 tmux 会话日志不用 pipe-pane -o 充当幂等开启：它对已开的管道是关闭；只在明确读到未开启时开，且开启命令不带 -o。
- 适用：scripts/ 下可能对同一窗格重复挂会话日志的代码。
- 为什么：重复调用或状态误读会关掉正在写的日志，后续输出不再落盘。
- 这样做是对的：状态读取连续两轮失败后逐轮断言管道仍开、日志仍增长，恢复后重复调用也不关闭。
- Seen 1×: #219 https://github.com/GigleAI/cavil-loop/pull/219#issuecomment-6700381995 [scripts/]

### L157
- 规则：需要确认标签确实摘掉才能收尾时，不用会吞掉 DELETE 错误的 gh_label_flip；逐个摘除，只认成功或 404，其余保留待办。
- 适用：scripts/ 下翻标签后会清除交接记录或重试待办的 daemon 代码。
- 为什么：摘 pending/PR 返回 500 时交接仍报成功，两个状态标签长期并存且无人重试。
- 这样做是对的：合并后交接自行逐个摘标签，失败即停手保留记录，恢复后下一轮补摘。
- Seen 3×: #246 https://github.com/GigleAI/cavil-loop/pull/246#issuecomment-6705515369 [scripts/] · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076525787 [scripts/] · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7513596042 [scripts/]

### L203
- 规则：脚本按启动来源决定是否对外写入时，用只交给目标进程、收下即 unset 的一次性标记，不用会被子会话继承的环境变量。
- 适用：scripts/ 下区分调度器轮询与手动运行、worker 会话运行的代码。
- 为什么：首版用部署目录变量判断调度器启动，而 worker 会话会继承它，在会话里手动跑一次轮询就可能开 issue。
- 这样做是对的：调度入口只给轮询进程交标记，收下即摘掉；测试断言手动运行与子进程不触发、经真实入口能开 issue。
- Seen 1×: #290 https://github.com/GigleAI/cavil-loop/pull/290 [scripts/]

### L225
- 规则：给客户端读的状态脚本，上报缺依赖的路径不得依赖可能缺失的工具（如 jq）：缺它时仍输出最小预检结果，总状态保持读不到。
- 适用：scripts/install-status.sh 一类输出机器可读状态、供客户端展示安装指引的脚本。
- 为什么：状态脚本靠 jq 拼 JSON，缺 jq 时整个检查清单和安装命令都消失。
- 这样做是对的：缺 jq 时复用同一依赖清单函数手写预检并非零退出，界面显示安装命令，装好后重新检查恢复。
- Seen 1×: #318 https://github.com/GigleAI/cavil-loop/pull/318#issuecomment-6741690047 [scripts/]

### L240
- 规则：shell 里用 `read` 拆多列记录时，不用制表符等 IFS 空白作分隔符；改用非空白分隔符，并用清理后为空的列做回归。
- 适用：scripts/ 下用分隔符在函数或进程间传多列记录、再用 read 读回的代码。
- 为什么：连续的空白分隔符会被合并，空列丢失、后续列前移；标题清理为空时，已推送的改动被报成「还没有推送改动」。
- 这样做是对的：清单行改用 US（0x1f）分隔，生产者与两处读回一致，行形状不对整段写「未能读取」，空标题输入放进多入口对拍夹具。
- Seen 3×: #352 https://github.com/GigleAI/cavil-loop/pull/352#issuecomment-6765818194 [scripts/] · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056369369 [scripts/] · #842 https://github.com/GigleAI/cavil-loop/pull/842#issuecomment-7499643295 [scripts/]

### L241
- 规则：派工时生成的可选附加内容放在子 shell 里写临时文件，成功才采用；用注入致命错误的用例断言派工照常完成。
- 适用：scripts/ 下开着严格模式的派工脚本里新增或改动提示词附加段。
- 为什么：错位后的空值被当成数组下标，在严格模式下成为致命错误，派工脚本非 0 退出。
- 这样做是对的：清单生成失败时占位符换成「未能读取」、不留半截内容，用例让生成先写一行再出错并断言调用方继续执行。
- Seen 1×: #352 https://github.com/GigleAI/cavil-loop/pull/352#issuecomment-6766060893 [scripts/]

### L244
- 规则：用 jq 读本机状态文件决定能否写 GitHub 时，先要求输入恰好是一个 JSON 对象；读空文件时 jq 成功退出却无输出，不能当成空名单。
- 适用：scripts/ 下读状态文件做放行判断、或把名单传给子进程的代码。
- 为什么：状态文件为零字节时普通入口判停住，交给子进程的名单却为空，报告评论照常写出。
- 这样做是对的：几种问法与名单共用一个读取函数，名单区分没有、全部、编号列表，并对零字节、两段 JSON、非 JSON 逐一对拍。
- Seen 1×: #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6817031553 [scripts/]

### L245
- 规则：给 daemon 新增写 issue、PR 或结束会话的环节（含子进程脚本与合主干带进来的），接上同一个停住判断或传停住名单，并经真实入口断言停住时零写入。
- 适用：scripts/ 下会写条目或操作 worker 会话的 daemon 代码。
- 为什么：子进程脚本不读本机记录，只验判断函数时，停住的报告条目仍可能被追加评论。
- 这样做是对的：由父进程传入停住名单，用真实报告脚本对有状态假 GitHub 断言评论数与写请求数，并配解除后照常写的对照。
- Seen 1×: #354 https://github.com/GigleAI/cavil-loop/pull/354#issuecomment-6817031553 [scripts/]

### L274
- 规则：增量扫描文件时，跳过、续扫和归属结论要绑定文件身份与内容变化证据，归属从实际要写的已打开文件读取；证据缺失就重读。
- 适用：scripts/ 下记录扫描位置、并按记录跳过或原地改写文件的代码。
- 为什么：按路径缓存归属会改到别的项目的文件；只看身份和长度会漏掉等长原地改写。
- 这样做是对的：跳过与续扫各收成一处判断，回归覆盖同路径换文件（两个方向）和同 inode 等长改写后下一轮替换。
- Seen 1×: #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6811644431 [scripts/]

### L275
- 规则：原地脱敏要保护某些字段时，按每次匹配自身的字节范围判断，不按受保护字段里是否出现过相同的值。
- 适用：scripts/ 下对结构化会话记录做原地文本替换的代码。
- 为什么：同一行输出与工作目录含相同串时，输出里的令牌被一起放过，扫描位置照常推进后不再补处理。
- 这样做是对的：回归把相同的假令牌放在同一行的受保护字段、输出、嵌套字段和数组里，只有受保护字段保持原样。
- Seen 1×: #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6811469957 [scripts/]

### L279
- 规则：凭 gh 退出码统计请求失败时，条件请求的 304 按 HTTP 状态归类，不同调用路径共用同一口径。
- 适用：scripts/ 下发条件请求并统计 GitHub 调用成败的代码。
- 为什么：gh 对 304 可能以非零退出，经限时工具转手的路径按状态码记成功，两边结果不一。
- 这样做是对的：探测调用只在一处记录，200 与 304 算成功；有无限时工具两种环境用同一假响应对拍。
- Seen 1×: #390 https://github.com/GigleAI/cavil-loop/pull/390#issuecomment-6811742182 [scripts/]

### L280
- 规则：向可能被别的进程删除的文件追加时，不用「先查存在再用 >> 写」，要绑定已打开的文件身份或改用不需追加的记法。
- 适用：scripts/ 下会被其他轮次清理的记账、日志类文件。
- 为什么：检查与打开之间文件被删，>> 会重新建出只含后半段的文件，还绕过容量控制。
- 这样做是对的：受控停在打开与追加之间删掉文件，断言路径不再出现且结果显示未知。
- Seen 1×: #390 https://github.com/GigleAI/cavil-loop/pull/390#issuecomment-6811742182 [scripts/]

### L286
- 规则：daemon 新增运行路径不依赖安装脚本未要求的系统命令或 GNU 专用参数；用不含它们的命令目录经真实入口验证。
- 适用：scripts/ 下主轮询、子进程与人工命令新增外部命令调用时。
- 为什么：依赖 timeout 和 stat -c，使 macOS 上检查不启动或正常报告被当成记录损坏。
- 这样做是对的：改用 bash 内建和 Python 限时，并用完全没有 timeout 的命令目录跑真实主轮询。
- Seen 2×: #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6812623309 [scripts/] · #626 https://github.com/GigleAI/cavil-loop/pull/626#issuecomment-7056185784 [scripts/]

### L287
- 规则：用本机状态文件做放行判断时，不按秒级修改时间、大小和 inode 缓存校验结论。
- 适用：scripts/ 下读本机记录决定能否派工或写入的代码。
- 为什么：同一秒内同长度原位改坏的记录命中旧缓存，仍被放行。
- 这样做是对的：删掉缓存、每次现问同一个校验函数，并在同一进程里先问后改再问。
- Seen 1×: #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6812417119 [scripts/]

### L300
- 规则：改外部内容剥离的链接或代码认法时，把新写法同时加进容器×写法矩阵和剥离端×副本端矩阵，并含删掉原评论后再读。
- 适用：scripts/ 下剥离外部账号内容、记指纹、清除旧回复副本的代码。
- 为什么：只按复审样本补认法，引用块、参考式链接和跨行代码的副本先后漏出。
- 这样做是对的：两端共用同一组识别与规范化函数，矩阵逐格放哨兵词，用真实读取命令断言没有残留。
- Seen 1×: #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6815591039 [scripts/]

### L301
- 规则：向 agent 展示授权时的旧版本时，仍对观察到的每个外部修改版本分别记过滤指纹。
- 适用：scripts/ 下处理授权后被外部账号改过的正文或评论的代码。
- 为什么：用旧版本替换原文后才记指纹，外部后加的链接经旧回复原样带出。
- 这样做是对的：展示内容与指纹来源分开传递；外部先加链接再删掉，旧回复里的引用仍被剥掉。
- Seen 1×: #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6814477833 [scripts/]

### L314
- 规则：shell 脚本里变量后紧跟非 ASCII 字符一律写 `${VAR}`（注释和原样文字同样处理），并跑 `bash tests/bash-multibyte-vars.test.sh`。
- 适用：scripts/ 下新增或修改含中文等非 ASCII 文字的 shell 脚本。
- 为什么：macOS 自带 bash 3.2 把多字节字符首字节读进变量名，set -u 下脚本中途退出，Linux UTF-8 环境下测试仍是绿的。
- 这样做是对的：写成 `${label}：`；单字节区域设置下真跑客户端会调用的入口，断言最终结果、落盘文件和加载状态。
- Seen 1×: #417 https://github.com/GigleAI/cavil-loop/pull/417 [scripts/]

### L322
- 规则：要让被暂停的排队者让位时，拿共享锁只做非阻塞尝试，拿不到就回到轮询，不停在锁上阻塞等待。
- 适用：scripts/ 下多进程用 flock 排队、且进程可能被冻住的代码。
- 为什么：排第一的进程停在等锁里被冻住时，会把锁带走，让后面的排队者受阻。
- 这样做是对的：#948 实现中实测到后改为只试一次锁、不停在里面等，并补了测试。
- Seen 1×: #948 https://github.com/GigleAI/cavil-loop/pull/948 [scripts/]

### L336
- 规则：从 issue / PR 评论里找复审结论、交付或轮次标记时，先用 `round_log.py` 的展开函数把往返记录换成各节，再与单独评论一起筛选；记录读不懂按读取失败处理。
- 适用：scripts/ 下按评论首行或隐藏标记识别 agent 流程记录的脚本。
- 为什么：往返记录默认打开后，范围命令只认整条评论的首行，找不到记录里的复审结论，复审每轮退回全量。
- 这样做是对的：范围命令经只读子命令展开记录后取最新结论，测试用真实写入命令造记录，并覆盖他人账号、标记损坏与新旧评论混合顺序。
- Seen 1×: #679 https://github.com/GigleAI/cavil-loop/pull/679 [scripts/]

### L344
- 规则：把 GitHub 读回、大小没有上限的内容交给 jq、gh 等外部程序时走标准输入或文件，不放进命令行参数，并用超过 128 KB 的数据经真实入口验证每个消费者。
- 适用：scripts/ 下传递正文、评论、修改历史及由它们拼出的说明的代码。
- 为什么：Linux 单个参数超过上限时程序起不来；首版只改了读取扫描，合并说明的保存、发送、补发仍失败。
- 这样做是对的：保存记录用 `jq --rawfile`，发送与补发用 `gh api -F body=@文件`，同一份长总结分别断言发出、记录、补发。
- Seen 3×: #432 https://github.com/GigleAI/cavil-loop/pull/432#issuecomment-6818669525 [scripts/] · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7080004933 [scripts/] · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7505429446 [scripts/]

### L357
- 规则：daemon 本轮对某条目停手或判不了后，同一次轮询里后续会处理它的入口（重试队列、清扫）都要跳过；记号在入口函数返回失败时统一打，不在各分支分别打。
- 适用：scripts/ 下主轮询里同一条目可被多个入口处理的写入流程。
- 为什么：停手只结束当前函数时，同轮重试从新基线继续写并清掉记录；分支各自打记号又漏了判不了的出口。
- 这样做是对的：注入一次中途异常且同轮恢复，断言首轮只留已完成的写入、记录保留，下一轮才收尾。
- Seen 2×: #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6844931220 [scripts/] · #970 https://github.com/GigleAI/cavil-loop/pull/970#issuecomment-8309227200 [scripts/]

### L358
- 规则：读状态记录里的布尔字段时，不经带 `//` 兜底的 jq 读取（它把 false 当空值）；用能区分 true、false 或缺字段、读不出的专用读取。
- 适用：scripts/ 下用 jq 读本机状态文件里的开关字段并据此分流的代码。
- 为什么：通用状态读取函数把明确的 false 变成空串，旧交接被当成新模式整轮停手。
- 这样做是对的：缺字段、false、true、其他值、形状错误和不可解析文件逐种直接调读取函数断言结果。
- Seen 2×: #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6845468669 [scripts/] · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7506068730 [scripts/]

### L410
- 规则：判断项目配置里有没有用到某个设置名、据此决定能否改写时，同时看加载后该名字是否有定义，不只搜主配置文件的文字。
- 适用：scripts/ 下读取、展示或改写项目配置的脚本。
- 为什么：配置可以加载另一个文件，旧名称写在那里时只搜主文件会放行保存，写出新旧两个冲突的值。
- 这样做是对的：主文件文本提到或加载后有定义，任一成立就设为只读；用真实加载另一个文件的配置验证保存被拒且文件不变，并配新名称可保存的对照。
- Seen 1×: #557 https://github.com/GigleAI/cavil-loop/pull/557#issuecomment-6916882028 [scripts/]

### L411
- 规则：给逐项读取配置的脚本增加登记项时，和主干对比读一次的耗时，并避免每一项都新起外部进程。
- 适用：scripts/project-config.sh 一类被客户端经真实子进程调用、按登记项循环的脚本。
- 为什么：登记项增加后读一次起约 550 个进程，客户端远程读写配置的单测在 CI 上超过 20 秒时限。
- 这样做是对的：行数改在 bash 里数、最后一次 jq 拼 JSON，并在多份配置上核对改前改后输出逐字节一致。
- Seen 2×: #557 https://github.com/GigleAI/cavil-loop/pull/557#issuecomment-6918586260 [scripts/] · #596 https://github.com/GigleAI/cavil-loop/pull/596#issuecomment-7039269466 [scripts/]

### L412
- 规则：用 jq 把含非 ASCII 文字的整段文本读成字符串时用 `--rawfile` 整份读入，不用 `jq -R` 从管道分块读。
- 适用：scripts/ 下用 jq 把中文等文本拼成 JSON 的代码。
- 为什么：从管道分块读入时偶尔把一个汉字切在两块之间读成乱码。
- 这样做是对的：提速改动反复对拍同一批配置时发现偶发乱码，改用 `--rawfile` 后未再出现（自报）。
- Seen 1×: #557 https://github.com/GigleAI/cavil-loop/pull/557#issuecomment-6918586260 [scripts/]

### L420
- 规则：给配置项登记整数范围时，按每个使用端在 Linux 和 macOS 上实际接受的值确定，不沿用窗口类型的位数上限，也不把超出任一平台上限的数直接交给外部命令
- 适用：scripts/ 下的配置登记表、配置读写脚本，以及使用这些整数的派工代码
- 为什么：范围先后比使用端窄、又超过 macOS head 的上限，旧值变只读或在 Mac 上一条都不派
- 这样做是对的：按十进制数字比较、上限可留空；扫描条数到 10 亿直接全看，用仿 macOS head 的替身和本机命令各跑真实轮询
- Seen 2×: #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6920169006 [scripts/] · #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6932619365 [scripts/]

### L421
- 规则：按数值大小给手写配置值分流时，先去掉前导 0 再判断，不按字符位数；用带前导 0 的 0、1 和超大值经真实轮询断言派工数
- 适用：scripts/ 下根据配置里的数字决定派工数量或走哪条分支的代码
- 为什么：按位数判断把 0000000001 当成大数，改变旧配置含义并多派工
- 这样做是对的：判断用去零后的数值，交给外部命令的仍是配置原文；轮询用例覆盖 0000000000、0000000001 和补零的 10 亿
- Seen 1×: #568 https://github.com/GigleAI/cavil-loop/pull/568#issuecomment-6920610750 [scripts/]

### L424
- 规则：shell 里对手写配置值做算术前，先按十进制字符串校验每个操作数并确认每次运算不会越界，不靠检查运算结果发现回绕。
- 适用：scripts/ 下用配置里手写整数做加法、取余等 shell 算术的代码。
- 为什么：超大偏移在 bash 里回绕成 0，两个服务登记到同一端口，结果检查看到的是合法数字。
- 这样做是对的：取余先保证除数是合法非零整数，每次加法前比较余量，超限按越界拒绝且不做运算。
- Seen 1×: #570 https://github.com/GigleAI/cavil-loop/pull/570#issuecomment-6931841643 [scripts/]

### L426
- 规则：为校验而观察或重读项目配置时，保持原生 source 语义：不换加载路径、不重复执行、不给 source 套函数，并用引邻近文件、只读变量、带命令、读位置参数与 declare 的配置走真实入口验证。
- 适用：scripts/ 里改公共库的项目配置加载或加载后校验时。
- 为什么：临时副本、锁里重载、包装 source 分别弄坏相对路径、只读变量与命令次数、脚本参数。
- 这样做是对的：配置按原路径只加载一次，用真实轮询和手动派工断言参数、全局变量与命令执行次数和直接加载一致。
- Seen 1×: #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6936216229 [scripts/]

### L427
- 规则：用内容指纹证明内存里的配置与磁盘一致时，每个文件在读取前取一次、加载完再取一次，并用加载过程中原子替换主文件和引用文件的用例验证。
- 适用：scripts/ 里记录配置指纹、拿锁后比对的代码。
- 为什么：只在加载后取指纹时，旧内存值会配上新文件指纹而放行。
- 这样做是对的：主配置在 source 前取、引用文件在首条命令前取，加载中换文件则本轮不动手。
- Seen 1×: #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6935750128 [scripts/]

### L428
- 规则：判断 GitHub 标签改名后旧名是否还在时，按标签编号区分同一标签与另一个标签，并用只改大小写的输入走完检查到收尾。
- 适用：scripts/ 里按名字查标签状态的改名、核对代码。
- 为什么：标签名不分大小写，只改大小写后按旧名仍命中自身，配置已改却一直无法收尾。
- 这样做是对的：检查阶段直接拦下只改大小写的改名，收尾判断再按编号排除标签自身。
- Seen 1×: #571 https://github.com/GigleAI/cavil-loop/pull/571#issuecomment-6932604020 [scripts/]

### L450
- 规则：用 gh 读 Actions 作业日志时带 `--allow-escape-sequences`，测试里的假 gh 对不带该开关的带转义日志请求同样报错。
- 适用：scripts/ 下经 gh 读取 Actions 作业日志的代码。
- 为什么：作业日志带终端转义字符，不带开关时 gh 报错退出，读不到日志内容。
- 这样做是对的：读日志处加开关，假 gh 照真实命令拒绝不带开关的请求，使用例走到这一行为。
- Seen 1×: #597 https://github.com/GigleAI/cavil-loop/pull/597 [scripts/]

### L454
- 规则：改经验文件的读写时，条目、段和标记行的身份与位置只取同一套解析认法，不在全文另搜标题或词。
- 适用：scripts/ 下解析、搬段、裁剪经验文件的代码。
- 为什么：序言里的示例标题被当成真条目，只提到标记名的注释被当成标记，写坏的标记漏进派工说明。
- 这样做是对的：标记只认行首专用开头，shell 与 Python 裁剪用同一认法对拍；含示例标题和普通注释的序言走真实复盘入口后原样保留。
- Seen 1×: #601 https://github.com/GigleAI/cavil-loop/pull/601#issuecomment-7040817211 [scripts/]

### L456
- 规则：把 git 改动路径归并成供比对的目录名时，按 NUL 分隔的原样字节取父目录、去重、计数，显示名只由该目录自身字节决定，截短后仍可区分，并按同条目与跨条目对拍最终输出。
- 适用：scripts/ 下把 git 路径整理成清单、供 agent 判断改动是否重叠的代码。
- 为什么：引号路径、先解码后去重、替换字符、依赖同条目其他目录的后缀和 8 位短哈希，先后让目录被拆开、并掉或重名，返工五轮。
- 这样做是对的：整条路径收进 scripts/concurrent_work_dirs.py，超长名带完整 SHA-256，把实测撞上短哈希的一对目录名写进测试。
- Seen 2×: #604 https://github.com/GigleAI/cavil-loop/pull/604#issuecomment-7042247639 [scripts/] · #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7505429446 [scripts/]

### L462
- 规则：读本机缓存、状态、时刻与锁文件时，以非阻塞方式打开、确认是普通文件并限制读取大小，不满足按没有或到时处理。
- 适用：scripts/ 下抓价、取价脚本及 daemon 钩子读缓存目录的代码。
- 为什么：缓存路径上是没有写端的命名管道时，抓价与取价卡住，而 daemon 同步调用该入口。
- 这样做是对的：读取收成公共函数，用真实命名管道走钩子、抓价、取价和驱动，全部在时限内结束。
- Seen 1×: #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7055364265 [scripts/]

### L463
- 规则：Python 处理缓存或网络 JSON 里的数时，先查类型和范围再做浮点转换或有限值判断，并用超大整数走真实入口。
- 适用：scripts/drivers/token-usage/ 与 scripts/weekly-report/ 里解析价格缓存、抓价状态和外部价目的代码。
- 为什么：超大整数在浮点判断时抛溢出异常：一项单价让整张表取价失败，一项重试时刻让整轮抓价中止。
- 这样做是对的：所有读回的数走同一个检查函数，每个缺价模型单独兜住异常，一个坏项不影响其他模型。
- Seen 1×: #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7055889366 [scripts/drivers/token-usage/ · scripts/weekly-report/]

### L464
- 规则：daemon 轮询里新增默认开启的联网动作时，限定只由调度器起的轮询执行，并确认直接启动轮询脚本的测试没有触发。
- 适用：scripts/ 下主轮询及其钩子新增定时下载类动作时。
- 为什么：每日价目刷新在直接运行轮询的测试里真实联网并多写缓存文件，CI 分片变红。
- 这样做是对的：复用已有的调度器来源判断，并用探针确认经调度入口跑轮询的测试一次也没触发刷新。
- Seen 1×: #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7057300926 [scripts/]

### L467
- 规则：把一次读取得到的作者或可见性判定用到另一次读取的评论正文上时，按评论编号加修改时间逐条核对是同一版本，任一不同就按读不全处理、不写。
- 适用：scripts/ 里同时用原样评论和受保护读取结果来规划写入的代码。
- 为什么：只比评论编号时，两次读取之间同一评论被改，写入计划仍用旧正文配另一版的判定。
- 这样做是对的：返工后逐条比对编号与修改时间，并让假 GitHub 在两次读取之间改评论，断言零写入。
- Seen 1×: #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7055492516 [scripts/]

### L470
- 规则：把内容从新发评论改为追加进旧评论前，搜出按评论创建时间、更新时间列表或最新一条取材的全部读取方，逐个给出新读法或让该类内容仍单独新发。
- 适用：scripts/ 里改变 agent 记录落点，且合并检查、周报、续作读取依赖评论时间或顺序时。
- 为什么：追加不改变创建时间，合并检查会漏掉新凭据；按更新时间取材可能只拿到旧副本。
- 这样做是对的：交合并的通过结论保持单独新发、合并检查不改；周报先读齐涉及记录的条目全部评论再按节归周。
- Seen 1×: #625 https://github.com/GigleAI/cavil-loop/issues/610#issuecomment-7053304181 [scripts/]

### L491
- 规则：跨评论版本比较选择题勾选时按题号对齐并逐题给出变化时间和编辑者，身份重复或缺失就报无法确认。
- 适用：scripts/ 下从评论修改历史判断人勾了哪道题的代码。
- 为什么：先是同一评论的多题共用一个时间，拆题后又按位置对齐，插题或换序会被认成人改了勾选。
- 这样做是对的：返工后当前正文和历史版本共用题号解析，插题、换序、删题、改措辞、真改勾和题号重复各有用例。
- Seen 1×: #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7059413785 [scripts/]

### L506
- 规则：经发布目录运行的只读脚本导入 Python 模块时，在脚本内禁写字节码（不靠调用方环境），并用干净目录比对运行前后文件清单。
- 适用：scripts/ 下内嵌 Python、导入随发布带的依赖库的只读命令。
- 为什么：检查命令运行一次就在发布版的依赖库目录里写出多个缓存目录，违反只读约定。
- 这样做是对的：以 python3 -B 启动并在导入前设 sys.dont_write_bytecode，另用普通导入作对照确认清单比较能看出差别。
- Seen 1×: #650 https://github.com/GigleAI/cavil-loop/pull/650#issuecomment-7070227558 [scripts/]

### L530
- 规则：把命令替换取值改成直接写进变量时，补回原有的去尾换行和随后的判空，并用末尾换行、仅换行、早期名字带换行的值走真实入口对拍。
- 适用：scripts/ 下为减少子进程而把 $(…) 取值改成按变量名赋值的代码。
- 为什么：直接赋值少了去尾换行，读出的值多出换行，只有换行的值也不再回落默认值。
- 这样做是对的：在唯一的取值函数里先去末尾换行再判空，打印版只调用它，并新增三类换行样本对拍。
- Seen 1×: #664 https://github.com/GigleAI/cavil-loop/pull/664#issuecomment-7073605870 [scripts/]

### L543
- 规则：改 scripts/ 里按行读 Markdown 认标记的解析时，按容器（列表项同行、空项、嵌套、列表结束）、块类型（围栏、缩进代码、标题、段落）和前缀空白（空格与制表符混用）组合列输入，与 GitHub 渲染对拍，复审给出的新维度补进随机生成器。
- 适用：scripts/ 里合并后待办标记的读法及同类手写逐行 Markdown 解析。
- 为什么：列表状态与列计算的组合在两轮代码复审中出现把代码示例读成无待办、或漏掉有效标记；首批随机对拍的词表不含混合空白和标题。
- 这样做是对的：#677 先展开制表符、列数一处计算，生成器加入列表符号后的制表符、标题和标题下划线后再对拍一批（结果为自报，只覆盖生成的输入）。
- Seen 2×: #677 https://github.com/GigleAI/cavil-loop/pull/677#issuecomment-7086845587 [scripts/] · #829 https://github.com/GigleAI/cavil-loop/pull/829#issuecomment-7433898755 [scripts/]

### L551
- 规则：给由 agent 或人直接调用的脚本新增或改动非零退出出口时，在标准输出写明原因和有没有写入，并把退出码写进脚本头注释和调用方的按退出码处理清单。
- 适用：scripts/ 下引用公共脚本库、由派工说明要求 agent 直接运行或由人手动运行的脚本。
- 为什么：公共脚本库把标准错误指向 /dev/null，只记日志的退出让调用方拿到一个无说明、规则里也没有的退出码，流程中断。
- 这样做是对的：锁忙与改名闸门不放行各在标准输出打一行原因并注明零写入，退出码 75 写进交接规则：先重跑一次，仍失败再交人。
- Seen 1×: #717 https://github.com/GigleAI/cavil-loop/issues/715 [scripts/]

### L561
- 规则：派工前探测 worker 环境并据此拦截时，按实际启动分支用同一种 tmux 创建方式、同样的环境参数和工作目录探测；原窗格换程序等证明不了一致的分支按未知处理、不拦。
- 适用：scripts/ 下在起 worker 之前检查命令、变量或 shell 行为的派工代码。
- 为什么：自拼 shell 与 PATH、漏掉会话自己的 shell、原窗格沿用创建时的 shell，三次都让探测结论和真实启动不一致。
- 这样做是对的：#734 新建会话用临时会话探测、已有会话新开窗口用同会话的后台临时窗口，原窗格分支固定不检查、靠退出码说明，并对拍探测结论与直接启动结果。
- Seen 1×: #734 https://github.com/GigleAI/cavil-loop/issues/731#issuecomment-7191838329 [scripts/]

### L566
- 规则：按标签名决定留下或摘掉时，把保留名单存成数组、按完整名字逐个比较，不拼成空格分隔的串做片段匹配；用包含另一流程标签名的带空格自定义标签走真实入口，断言该摘的确实摘掉。
- 适用：scripts/ 下用 shell 对可配置标签名做成员判断、并据此增删标签的代码。
- 为什么：标签名可以含空格，拼串匹配会把名字里包含的另一个标签也当成要保留，清扫漏摘却记为完成。
- 这样做是对的：返工后保留判断改为数组逐项比较，拼出的字符串只给日志用；用例把等待标签配成含旧提醒全名的带空格名字，断言旧提醒发出删除、等待标签与 Done 保留。
- Seen 1×: #737 https://github.com/GigleAI/cavil-loop/pull/737#issuecomment-7207352577 [scripts/]

### L568
- 规则：shell 里只想压掉某一句 `exec` 重定向的报错时，用大括号包住该句（`{ exec 9>&-; } 2>/dev/null`），并断言之后的报错输出仍到得了调用方。
- 适用：scripts/ 下用不带命令的 `exec` 开关文件描述符的脚本。
- 为什么：不带命令的 `exec` 上的重定向对当前 shell 永久生效，公共库里一句写法让所有脚本的报错被丢弃。
- 这样做是对的：修好后用真实 source 公共库的子进程断言调用方收到报错输出、目标描述符仍关闭。
- Seen 1×: #743 https://github.com/GigleAI/cavil-loop/issues/739 [scripts/]

### L574
- 规则：让复盘模型改写经验文件并写回时，需逐字保留的内容由程序对照上一版恢复或拒收，不只锁部分栏位，也不靠提示词。
- 适用：scripts/ 下把经验文件交给模型改写、校验后写回的复盘代码。
- 为什么：自由栏不比对时，反斜杠每复盘一次翻一倍；模型侧成因是推断，未实测复现。
- 这样做是对的：#751 按条目编号配对，只是翻倍的行换回原文，其余反斜杠写法变化整份拒收，新经验只认讨论原文里完整出现过的写法。
- Seen 1×: #751 https://github.com/GigleAI/cavil-loop/issues/750 [scripts/]

### L611
- 规则：判断某提交上的文件是不是普通文件并据此放行时，读 git 树条目的模式和类型，不用 GitHub 内容接口返回的 type 和 size；认不出就不放行。
- 适用：scripts/ 下经 GitHub 接口读取 PR 提交上的文件状态、据此决定能否免审或自动合并的代码。
- 为什么：内容接口会把仓库内的链接解引用、报成普通文件并给出目标大小，指向空文件的链接曾让未被使用的另一份文件可能被免审。
- 这样做是对的：改用 GraphQL 读所在目录的树条目，只认 100644 / 100755 的 blob，并用指向空文件的链接走真实轮询断言转人工。
- Seen 1×: #817 https://github.com/GigleAI/cavil-loop/pull/817#issuecomment-7393472042 [scripts/]

### L629
- 规则：判断已批准的改动在新基线上是否仍一致时，用逐文件三方合并重放再比有无、模式和内容，不用 `git apply` 重放。
- 适用：scripts/ 下比较授权时改动与 PR 现在改动的代码。
- 为什么：贴着文件开头的改动在 `git apply` 下不肯挪位置，主干在顶部插一行就被误判成改动变了。
- 这样做是对的：改用 `git merge-file` 逐文件合并且只写对象库，用主干在同一文件顶部插一行仍应合并的用例验证。
- Seen 1×: #842 https://github.com/GigleAI/cavil-loop/pull/842 [scripts/]

### L636
- 规则：复审范围用带冲突标记的合成树作比较基点时，按 git 报出的冲突清单逐个列出冲突文件并扫残留标记，不靠普通差异里是否出现。
- 适用：scripts/ 下按合成冲突结果缩小复审范围的代码。
- 为什么：冲突标记原样提交时，提交内容与合成树相同，普通差异为空，复审看不到未解决的冲突。
- 这样做是对的：在真实 git 仓库里把冲突标记原样提交，断言冲突文件仍计入范围，残留标记逐行列出。
- Seen 1×: #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500357272 [scripts/]

### L637
- 规则：daemon 在人可能随时加叫停标签的条目上翻流程标签时，只增删本流程的标签，不用整体替换标签集合的接口。
- 适用：scripts/ 下给 issue 或 PR 翻流程标签的 daemon 代码。
- 为什么：最后一次读取之后人加的叫停标签会被整体写回的旧列表擦掉，事后读回也发现不了。
- 这样做是对的：方案复审打回整体替换后，改回逐个增删，交回写法保持原样。
- Seen 2×: #848 https://github.com/GigleAI/cavil-loop/issues/846#issuecomment-7500357272 [scripts/] · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7514008182 [scripts/]

### L639
- 规则：用 jq 对外部 JSON 做放行判断前，先单独校验整份形状与用到的字段，判定表达式不靠 `arrays`、`?` 一类宽松过滤跳过坏项。
- 适用：scripts/ 下按 GitHub 返回的分页列表或记录决定合并、放行或交人的 jq 代码。
- 为什么：坏分页被静默跳过后 jq 正常退出，只检查了部分资料就判成没有受控文件。
- 这样做是对的：形状规则收成一份函数，每个判定步骤先过它；用一页正常加一页 null 的输入断言零写入，恢复后识别出受控文件。
- Seen 2×: #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7506068730 [scripts/] · #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543164535 [scripts/]

### L640
- 规则：脚本要整份读全的输入文件先一次拷成快照，拷贝失败即退出，编码检查与解析都只读快照，不靠 `read` 返回码区分文件末尾和读错。
- 适用：scripts/ 下读清单文件并据内容输出判定的 shell 命令。
- 为什么：读错与文件末尾返回同一退出码，检查后再次打开还可能读到另一版内容。
- 这样做是对的：验算命令先拷贝清单再校验和解析；用读取出错、传目录、校验后替换原文件三种输入断言结果。
- Seen 1×: #855 https://github.com/GigleAI/cavil-loop/pull/855#issuecomment-7506068730 [scripts/]

### L647
- 规则：按 `gh api` 的结果区分写请求是明确被拒还是结果不明时，用 `-i` 读响应状态行，不在错误文字里搜 HTTP 状态字样；读不到状态行按可能已写处理。
- 适用：scripts/ 下写 GitHub 后按失败种类决定能否重发的代码。
- 为什么：服务器错误的正文里提到另一个 4xx 状态时，会被当成明确拒绝而放行重发。
- 这样做是对的：返工后只认状态行，假 GitHub 造「504 正文提到 404」和「写上了却只拿到连接错误」两种回复，断言不重发。
- Seen 1×: #865 https://github.com/GigleAI/cavil-loop/pull/865#issuecomment-7543164535 [scripts/]

### L649
- 规则：读取 issue / PR 的事件记录时经公共入口 `item_events`，不直接调 REST events 接口，也不在一次 GraphQL 时间线查询里混查多类事件。
- 适用：scripts/ 下凭加摘标签、关闭、重开、合并、指派等事件记录做判断的代码。
- 为什么：REST 与多类混查实测都只给最早约 310 条且不报错，长条目读不到最新授权而一直不派工。
- 这样做是对的：短条目沿用 REST 结果，长条目按事件类型分别补读并与已读记录核对，读不全时明说记录太长并交人。
- Seen 1×: #871 https://github.com/GigleAI/cavil-loop/issues/870 [scripts/]

### L660
- 规则：用 git ls-remote 判断远端分支是否存在时，按返回行的完整引用名核对，不只看退出码。
- 适用：scripts/ 里查询远端分支后决定新建或接续工作目录的代码。
- 为什么：ls-remote 的参数按末尾匹配，只有同尾名的长分支时也返回成功，随后拉取不存在的分支而中断。
- 这样做是对的：复用已有的整名核对函数，并用只含同尾名长分支的真实远端断言从主干新建。
- Seen 1×: #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8279999350 [scripts/]

### L661
- 规则：拼删除类接口地址前，先确认名称编码成功且非空，失败就不发请求。
- 适用：scripts/ 里用标签名等可变路径段调用 GitHub DELETE 接口的代码。
- 为什么：编码步骤失败得到空串，请求地址变成整个标签集合。
- 这样做是对的：让编码步骤单独失败，断言删除请求 0 次、其他标签保留，恢复后只摘指定标签。
- Seen 1×: #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8293276562 [scripts/]

### L664
- 规则：给 agent 会话做失败恢复时，同时覆盖进程退出与停在输入框不退出两种收场，并用存活的假 CLI 经真实轮询验证恢复。
- 适用：scripts/ 下按会话状态判定续接失败、决定停用旧对话或重派的代码。
- 为什么：续接失败的检查只在进程非 0 退出后触发，进程停在输入框时反复催促、重派同一坏对话，数小时后转人工。
- 这样做是对的：轮询时对处理中的条目读对话记录末行认出报错，会话仍活着也停用旧对话并重派；完整路径用例让假 CLI 报错后停着不退出。
- Seen 1×: #970 https://github.com/GigleAI/cavil-loop/issues/969 [scripts/]
