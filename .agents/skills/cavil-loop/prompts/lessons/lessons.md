# 目录经验：跨目录或没写目录的

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L102
- 规则：在 `||`、`&&`、`if` 条件里调用含多步写入或删除的 shell 函数时，不依赖 `set -e` 中止；函数内逐步检查返回值，并注入前一步失败验证后一步没有执行。
- 适用：scripts/ 下复用带副作用的 shell 函数、并在调用处自行处理返回值时。
- 为什么：这类调用上下文里函数内部的失败不会中止执行，退役名单写失败后仍删掉了当前对话登记。
- 这样做是对的：返工后改用逐步检查返回值并读回确认的退役函数，名单写不进时返回失败、登记原样保留。
- Seen 5×: #740 https://github.com/GigleAI/cavil-loop/pull/740#issuecomment-7215051943 [scripts/] · #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7042838696 [scripts/] · #660 https://github.com/GigleAI/cavil-loop/pull/660#issuecomment-7071976459 [tests/lib/] · #828 https://github.com/GigleAI/cavil-loop/pull/828 [client/scripts/] · #858 https://github.com/GigleAI/cavil-loop/pull/858#issuecomment-7514008182 [scripts/]

### L223
- 规则：打标签或建发布页前读远端标签，核对它存在且仍指向受测提交，不认本地残留引用；`gh release create` 带 `--verify-tag`。
- 适用：.github/workflows/ 与 scripts/ 里补建发布页、按既有标签发版的代码。
- 为什么：普通 fetch 不清掉远端已删的本地标签；远端缺标签时 `gh release create` 默认从默认分支新建，可能发出未经门禁的提交。
- 这样做是对的：在真实裸远端于签出后删除或挪动标签，断言步骤失败、零页面、远端未被重建，并配标签未变时补页成功的对照。
- Seen 2×: #316 https://github.com/GigleAI/cavil-loop/pull/316#issuecomment-6739657485 [.github/workflows/ · scripts/] · #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7060407019 [client/scripts/]

### L226
- 规则：改客户端测试会真实执行的 daemon 脚本或假调度器夹具时，本机在 client 目录跑 `npm test`，不以客户端 CI 未触发当作通过。
- 适用：scripts/ 下状态、断开、换新等被客户端调用的脚本，以及 tests/fixtures/install-fakes.sh。
- 为什么：客户端测试的触发条件只看 client/，只改脚本的 PR 要到每周定时运行才会发现联动回归。
- Seen 1×: #318 https://github.com/GigleAI/cavil-loop/pull/318 [scripts/ · tests/]

### L276
- 规则：给 daemon 在状态目录新增落盘文件时，搜出所有按状态目录文件清单与改动前对拍的测试，同步处理并在干净环境实跑。
- 适用：scripts/ 新增状态文件，且 tests/ 有状态目录清单对拍时。
- 为什么：只改了一份对拍的排除清单，另一份在 CI 一直红。
- 这样做是对的：两份清单对拍用同样规则排除扫描状态文件，其他调用与状态对比保留，复跑都通过。
- Seen 3×: #389 https://github.com/GigleAI/cavil-loop/pull/389#issuecomment-6812421686 [tests/] · #612 https://github.com/GigleAI/cavil-loop/pull/612#issuecomment-7057300926 [scripts/ · tests/] · #966 https://github.com/GigleAI/cavil-loop/pull/966 [scripts/ · tests/]

### L285
- 规则：能对外写入的子进程链留在同一进程组，由启动方整组停掉并等清空；子层不另开会话，回收不依赖被停程序运行清理。
- 适用：scripts/ 下给子进程设时限、处理停止信号或调起 gh 的 daemon 代码。
- 为什么：超时、人工停止、强制结束三条路径先后留下后代进程，在入口返回后仍开了报告。
- 这样做是对的：主轮询与人工入口共用一个整组停止函数；让后代延迟发请求并冻住检查程序，停入口后请求数不变。
- Seen 3×: #393 https://github.com/GigleAI/cavil-loop/pull/393#issuecomment-6814598749 [scripts/] · #409 https://github.com/GigleAI/cavil-loop/pull/409#issuecomment-6814477833 [scripts/] · #670 https://github.com/GigleAI/cavil-loop/issues/649#issuecomment-7070351422 [client/test/]

### L329
- 规则：给派工说明加例外或覆盖规则时，在拼装成品里找出所有要求相反动作的步骤和声明以本段为准的后置段落，逐处注明优先级
- 适用：prompts/ 的派工、复审说明，以及 scripts/ 里拼接项目附加要求的代码
- 为什么：首版方案只在公共段写例外，后置的项目附加要求和修 bug 步骤仍给出相反指令，方案复审打回
- 这样做是对的：优先级表只留一份，附加要求开头与开发、复审步骤引用它，并用带项目附加要求的各入口成品核对
- Seen 3×: #958 https://github.com/GigleAI/cavil-loop/issues/956#issuecomment-8205344103 [prompts/ · scripts/] · #671 https://github.com/GigleAI/cavil-loop/issues/654#issuecomment-7071210679 [prompts/] · #881 https://github.com/GigleAI/cavil-loop/issues/880#issuecomment-7729556654 [prompts/ · .agents/skills/cavil-loop/prompts/]

### L356
- 规则：凭 issue 事件记录判断标签或开关状态时，按记录内顺序推出最终状态（加上或摘掉、关闭或重开），与当前读到的标签和开关逐项核对，对不上按未知处理、不写。
- 适用：scripts/ 下读 issue 事件记录决定是否写标签或收尾的 daemon 代码。
- 为什么：只取最后一次关闭或加上的事件编号，矛盾响应与重开过的 issue 仍被收尾。
- 这样做是对的：一个读取函数同时给出开关与提醒的最终状态，清扫和交接用同一批矛盾输入各验一次，并配一致输入能收敛的对照。
- Seen 4×: #478 https://github.com/GigleAI/cavil-loop/pull/478#issuecomment-6844319744 [scripts/] · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7073139188 [docs/] · #674 https://github.com/GigleAI/cavil-loop/pull/674#issuecomment-7076964500 [scripts/] · #845 https://github.com/GigleAI/cavil-loop/issues/839#issuecomment-7497531459 [scripts/]

### L407
- 规则：凭 GitHub 更新时间跳过重读前，确认该版本已被上次读取读稳；看板条目与 issue 的时间分别取证，同秒、缺时间按未知处理并留回退读取。
- 适用：client/src/data/ 里判断条目有没有变化、决定是否重读的代码。
- 为什么：更新时间只到秒，且看板条目时间不一定跟随 issue 改动，单看时间相等或单一路径会漏读。
- 这样做是对的：看板与仓库两路一起找变化，刚改完就读到的条目下一轮再确认，缺时间的来源整个退回整份读取。
- Seen 3×: #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888602349 [client/src/data/] · #561 https://github.com/GigleAI/cavil-loop/pull/561#issuecomment-6916852817 [client/src/data/] · #845 https://github.com/GigleAI/cavil-loop/pull/845#issuecomment-7499464155 [scripts/]

### L459
- 规则：改步骤脚本的结果或模板里的读取规则时，验证旧版提示词调用新版脚本：合法结果认得出，缺旧流程依赖的数据时按结果未知处理。
- 适用：scripts/ 下经长期入口运行的步骤脚本，以及 prompts/ 里随派工渲染的结果读取规则。
- 为什么：提示词在派工时定版、脚本随发布切换，复制规则文件、内联当前表、只做最小核对先后都留下缺口。
- 这样做是对的：部署测试用发布 A 渲染调用函数、切到结果多一个字段的发布 B 执行，确认请求发出且读到完成；另测缺评论列表和缺目标分支判未知。
- Seen 1×: #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7043480345 [scripts/ · prompts/]

### L460
- 规则：改脚本或模板里的 jq 判定表达式时，给组合条件的每一段加括号，并在 CI 实际使用的 jq 版本和本机版本上对拍同一批输入。
- 适用：scripts/、prompts/、tests/fixtures/ 里内联或单独存放的 jq 判定规则。
- 为什么：CI 的 jq 1.8 与本机 jq 1.7 解析结果不同，CI 上所有步骤结果被拒，本机测试与复审复跑却全绿。
- 这样做是对的：改写括号后用同一批 7 个结果在 jq 1.6、1.7、1.7.1、1.8.1 上对拍一致，再确认 CI 通过。
- Seen 1×: #607 https://github.com/GigleAI/cavil-loop/pull/607#issuecomment-7052218906 [scripts/ · prompts/ · tests/fixtures/]

### L465
- 规则：首页或文档引用、重拍客户端截图前，打开成图，把标签颜色与仓库现在的标签逐个核对；录制数据过期就在截图脚本的换色表里改，不手改录制数据。
- 适用：docs/client-screens/ 的截图，以及 client/test/e2e/doc-screenshots.spec.ts 用录制数据生成它们时。
- 为什么：首版方案原样复用旧图，标签仍是旧配色，人指出后方案返工。
- 这样做是对的：#618 截图脚本在喂给假 GitHub 前按注明出处与读取日期的颜色表换色，看板与依赖图两条取数路径共用，复审重拍后对拍像素计数一致。
- Seen 1×: #618 https://github.com/GigleAI/cavil-loop/issues/609#issuecomment-7052919294 [client/test/e2e/ · docs/client-screens/]

### L468
- 规则：按评论线程认 agent 交付时，把首次开 PR、交付只写在正文且没有任何评论也当成一种交付依据，给出读取标记和发布结果，并用零评论线程走读取到发结论。
- 适用：scripts/ 与 prompts/ 里从评论线程确定最新交付或复审依据的代码和说明。
- 为什么：读取成功却没给出所审依据，首次打回按提示词只能停下，条目停在派工中。
- 这样做是对的：返工后读取标出正文本身作依据，跨轮用例覆盖打回发布以及之后旧结论过期。
- Seen 3×: #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7056022365 [scripts/ · prompts/] · #639 https://github.com/GigleAI/cavil-loop/issues/614#issuecomment-7056774139 [scripts/ · prompts/] · #652 https://github.com/GigleAI/cavil-loop/pull/652#issuecomment-7074153337 [docs/]

### L469
- 规则：向复审提供轮次材料时，只数往返记录的复审节和 loop 账号首行整行是轮次标记的评论，其余评论带作者照列，全历史总数不当当前轮次。
- 适用：scripts/ 生成复审轮次材料，以及 prompts/ 指示复审数轮次时。
- 为什么：按开头匹配会把讨论里贴的标记示例算成复审，直接数总数会把人工重派前的轮次累加进来。
- 这样做是对的：用同一线程放真实复审、标记示例、半截写法和维护者重派，断言只计真实复审且重置点可见。
- Seen 1×: #625 https://github.com/GigleAI/cavil-loop/pull/625#issuecomment-7056432729 [scripts/ · prompts/]

### L492
- 规则：派工说明要求 agent 按时间、顺序、身份或原决定全文判断时，逐项核对同一份读取输出确实给出这些字段。
- 适用：scripts/ 里给 agent 提供读取结果的脚本，以及 prompts/ 里依据该结果分流的说明。
- 为什么：输出缺发表时间、最新答复和绑定记录全文，agent 判不了本轮反馈，也恢复不了原来的工作。
- 这样做是对的：返工后同一次读取给出时间、顺序、角色、绑定记录全文和最新答复，并补历史要求加本轮提问等用例。
- Seen 2×: #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7058294085 [scripts/ · prompts/] · #671 https://github.com/GigleAI/cavil-loop/pull/671#issuecomment-7074202092 [prompts/]

### L510
- 规则：Python 与 JavaScript 读同一种机器记录时，两端显式写定同一套空白、分隔和数值范围，不用默认的 strip、trim、split、\s、. 语义，并按字符与位置组合对拍。
- 适用：scripts/ 写入、client/src/shared/ 读取的用量记录与往返记录标记。
- 为什么：两种语言认的 Unicode 空白和整数范围不同，同一节在内层标题有时长、外层却算缺失，超长数字还会让写入端抛异常。
- 这样做是对的：两端只认 6 个 ASCII 空白和 0 到 2^53−1 的整数，同一批输入对拍秒数、折叠标题与合计。
- Seen 1×: #655 https://github.com/GigleAI/cavil-loop/pull/655#issuecomment-7071274252 [client/src/shared/ · scripts/]

### L547
- 规则：给派工脚本新增开工前置条件时，搜出 tests/ 下全部直接调派工脚本的用例，按真实派工状态准备夹具并实跑，逐次断言派工退出码。
- 适用：scripts/ 下派工脚本新增认领、核对等会提前退出的条件，且 tests/ 有用例直接调用它们时。
- 为什么：提交署名测试没挂触发标签，派工在认领前就停下，署名断言照样通过，只有到达性断言在 CI 变红。
- 这样做是对的：三个派工包装每次调用前挂上触发标签，保留到达性断言，并追加本文件全部派工退出码为 0 的断言。
- Seen 3×: #710 https://github.com/GigleAI/cavil-loop/pull/710#issuecomment-7178990889 [tests/] · #734 https://github.com/GigleAI/cavil-loop/pull/734#issuecomment-7197692276 [tests/] · #745 https://github.com/GigleAI/cavil-loop/pull/745#issuecomment-7231188598 [scripts/drivers/ · tests/]

### L569
- 规则：读取 gh 保存的登录前，清掉 `GH_TOKEN`、`GITHUB_TOKEN`、`GH_ENTERPRISE_TOKEN`、`GITHUB_ENTERPRISE_TOKEN`，假 gh 按同样的取值先后实现。
- 适用：scripts/ 下用 `gh auth token` 取本机登录作凭据或判断是否已登录的代码。
- 为什么：只清一个变量时，没有保存过登录的机器把环境里的临时令牌当成本机登录交给 worker。
- 这样做是对的：用「只有环境令牌应拒绝」与「保存登录和环境令牌并存取保存的那把」两条经真实入口对照。
- Seen 1×: #743 https://github.com/GigleAI/cavil-loop/pull/743#issuecomment-7216543971 [scripts/ · tests/fixtures/]

### L570
- 规则：改公共脚本库的报错输出行为时，搜出 tests/ 下合并标准输出与报错输出后整段对拍或数行的测试，并本机实跑。
- 适用：scripts/ 公共库让更多内容写到 stderr 或改变重定向，且 tests/ 有 `2>&1` 整段断言时。
- 为什么：恢复报错输出后，原本看不到的权限提醒进了合并输出，新旧逐字节对拍在 CI 变红。
- 这样做是对的：按读取命令本身的输出分开断言，夹具配置收紧权限后对拍通过。
- Seen 1×: #743 https://github.com/GigleAI/cavil-loop/pull/743#issuecomment-7228741745 [scripts/ · tests/]

### L659
- 规则：读、拉、推、签出分支都写完整引用（refs/…），并用同名分支、同名标签、只跟踪别的分支三种仓库验证。
- 适用：scripts/ 与 prompts/ 里操作主干或任务分支的 git 命令。
- 为什么：短名在同名分支或标签时认错对象，只跟踪别的分支时远端跟踪引用不更新，读到旧模板、空清单或旧提交。
- 这样做是对的：拉取写明目标引用并读同一引用；先按完整远端引用建本地任务分支再签出；长期用例同时放同名分支与标签。
- Seen 1×: #966 https://github.com/GigleAI/cavil-loop/pull/966#issuecomment-8277413900 [scripts/ · prompts/]
