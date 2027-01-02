# 目录经验：`client/scripts/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L335
- 规则：计算 GitHub 发版草稿已等待多久时不用 `created_at`（它是所在提交的时间），改用交接动作写入的附件上传完成时间，读不出按未知处理
- 适用：client/scripts/ 里读取 Release 时间做超时或已等时长判断的代码。
- 为什么：建在较早提交上的草稿刚交出就被报超时。
- 这样做是对的：两处计时共用一个函数，取两个 Windows 附件里最后传完的时间，缺文件按约定回退，并用提交早、上传晚的数据做用例。
- Seen 1×: #964 https://github.com/GigleAI/cavil-loop/pull/964 [client/scripts/]

### L343
- 规则：生成发版页更新内容时覆盖上一个已发布版本到本版的整段提交，中间未发布且没写说明、但改了 App 的提交用标题补上。
- 适用：client/scripts/ 里生成开发版发版页更新内容的代码。
- 为什么：打包失败或被取消的合并没有发版页，只取新增说明条目时，这些改动会从更新清单里消失。
- 这样做是对的：#427 在真实 git 仓库里造混合提交、跑真实发版脚本，再用 App 的读取逻辑核对补充标题只列一次，仅测试和 CI 的提交不列。
- Seen 1×: #431 https://github.com/GigleAI/cavil-loop/issues/427#issuecomment-6817970667 [client/scripts/]

### L436
- 规则：判断 Node 脚本是否被直接运行时按 URL 比较，不用 `file://` 拼路径去比；在带空格的目录里真跑脚本，断言出现应有的拒绝。
- 适用：client/scripts/ 里带直接运行入口判断的发版、版本号、验签、体积检查脚本。
- 为什么：Windows 路径或带空格的路径永远比不上，脚本什么都没做就退出 0，版本号没写、验签和体积没查，步骤却全绿。
- 这样做是对的：#581 改为按 URL 比较，单测扫描旧写法，并把五个脚本拷到带空格的目录里运行。
- Seen 1×: #581 https://github.com/GigleAI/cavil-loop/pull/581 [client/scripts/]

### L478
- 规则：判断 GitHub 发版附件是否就绪时不只看文件名：要求名字明确、state 为 uploaded 且 size 大于 0，缺字段按读不出处理、不写。
- 适用：client/scripts/ 里读取发版附件列表决定跳过、补传或报完整的代码。
- 为什么：上传失败会留下同名、大小为 0 的 starter 占位，只看名字会把坏版本当成已发布。
- 这样做是对的：发布、读回、每晚判断和只读核对共用一个判断函数，夹具喂占位、缺状态和大小为 0 的附件。
- Seen 1×: #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7057463376 [client/scripts/]

### L479
- 规则：覆盖草稿发版的附件前先确认它从未公开过：发布时间为空且同名标签确实不存在，任一读不出就不写。
- 适用：client/scripts/ 里补传、续发 GitHub 草稿发版的代码。
- 为什么：公开过的版本改回草稿后 draft 为真，只看草稿标志会覆盖曾公开的文件。
- 这样做是对的：假服务按真实行为在改回草稿后保留发布时间，对拍新草稿、转回的草稿和历史读不出三种输入。
- Seen 2×: #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7060158751 [client/scripts/] · #827 https://github.com/GigleAI/cavil-loop/pull/827#issuecomment-7412761335 [client/scripts/]

### L482
- 规则：Windows 上由 Git Bash 调原生程序时，核对以斜杠开头的参数没有被改写成 Windows 路径，并让 Python 输入输出显式用 UTF-8。
- 适用：client/scripts/ 里在 Windows 任务上运行的 shell 检查脚本。
- 为什么：路径参数被改写、控制台编码打印不了中文，检查脚本自身失败，多跑了几轮远端运行。
- 这样做是对的：传给假服务的路径不带开头斜杠，脚本内 Python 一律用 UTF-8。
- Seen 1×: #630 https://github.com/GigleAI/cavil-loop/pull/630 [client/scripts/]

### L483
- 规则：核对 Windows 静默安装结果时，等目标文件内容稳定后再比对，并以实际安装一次得到的主程序为基准，不以打包目录里那份为基准。
- 适用：client/scripts/ 里验证安装或自动更新结果的 Windows 脚本。
- 为什么：文件刚出现时安装程序还没写完，装进去的主程序也与打包目录里那份不同。
- 这样做是对的：新旧版本各先装一次记下实装文件，更新后等内容稳定再逐字节比较。
- Seen 1×: #630 https://github.com/GigleAI/cavil-loop/pull/630 [client/scripts/]

### L588
- 规则：改开发版交接步骤时，按推送与定时两路运行撞上同一提交推演：证据齐全的「同一提交草稿已交过」或「已完整发出」正常结束且零写入，缺文件、读不出或提交不符仍报错，不假定前面的构建判断已挡住重复。
- 适用：client/scripts/ 里把构建产物交给另一台机器发布的交接代码。
- 为什么：构建判断看不到未公开的草稿，后到的运行在交接时把别人已发出的版本当成错误，每晚运行变红。
- 这样做是对的：先从一次读到的发版列表得出结论再照结论做，已完整发出按整版文件、提交和标签核对，用真实命令加假 gh 断言退出码与写调用。
- Seen 1×: #788 https://github.com/GigleAI/cavil-loop/issues/776#issuecomment-7248939817 [client/scripts/]

### L598
- 规则：按 App Store Connect 状态决定动作时，把版本 READY_FOR_REVIEW 当作已加进草稿但未提交，把审核提交 UNRESOLVED_ISSUES 当作会与版本被拒同时出现；假服务照这两种情形模拟。
- 适用：client/scripts/ 里读取苹果版本与审核提交状态、决定送审或报告被拒的代码。
- 为什么：前者被当成审核中导致中断后永不提交，后者被当成还在走导致拒审不报告。
- 这样做是对的：中断在提交前的下一轮接着提交同一份草稿；版本被拒且审核单有待解决问题时照样开报告、苹果端零写入。
- Seen 1×: #791 https://github.com/GigleAI/cavil-loop/pull/791#issuecomment-7277073147 [client/scripts/]

### L603
- 规则：改 mac-release.sh 与它调用的脚本之间的开关或参数时，按「Mac 上已装的旧拷贝调用主干新脚本」推演并实跑旧脚本
- 适用：client/scripts/ 里发版脚本的设置项、传给 app-store.mjs 等程序的参数
- 为什么：已装拷贝要重新安装才更新，却调用主干上的程序；安装还会立即起一轮。
- 这样做是对的：新程序在旧拷贝没传发布方式时拒绝运行，测试用旧提交上的 mac-release.sh 跑一轮并断言没读发版列表。
- Seen 1×: #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7293692214 [client/scripts/]

### L604
- 规则：写停用 mac-release.sh 的步骤时，不把改设置或停主进程当作停住在跑的一轮；先 uninstall，再等按工作目录查进程什么都不列
- 适用：client/scripts/ 的发版脚本及其文档里的应急、回退步骤
- 为什么：设置在一轮开始时读入，上传与送审由独立子进程执行，主进程退出后仍会继续。
- 这样做是对的：停用后续轮次后反复 pgrep -lf 工作目录直到清空，再看 status，并写明已上传和已送审的内容不会自动撤回。
- Seen 1×: #795 https://github.com/GigleAI/cavil-loop/pull/795#issuecomment-7294481509 [client/scripts/]

### L615
- 规则：按路径识别或清理 cargo 构建产物时，同时覆盖 `build/<包名>-<编号>`（1.99 及以前）与 `build/<包名>/<编号>/`（1.100 起）两种位置，并用真实 cargo 产物分别验证。
- 适用：client/scripts/ 里读取或删除 Rust target 目录产物的脚本及其测试。
- 为什么：远端 cargo 升到 1.100 后产物换了位置，只认旧位置的清理一个也删不掉，本机旧版本测试仍全绿。
- 这样做是对的：测试按 cargo 默认位置跑一遍，默认是旧位置时再用 `-Zbuild-dir-new-layout` 强制新位置跑一遍。
- Seen 1×: #823 https://github.com/GigleAI/cavil-loop/pull/823#issuecomment-7507423314 [client/scripts/]

### L617
- 规则：补传 GitHub 发版附件时把 `--clobber` 当作先删后传：本机重建不出的交接文件只核对不替换，其余只传缺的和内容不同的，并逐个上传。
- 适用：client/scripts/ 里往已有草稿发版补传、续传附件的代码。
- 为什么：覆盖上传中断会留下缺交接文件的草稿，之后无人接手；方案首版在摘要缺失时仍会走到删除原安装包的路径（删除时序按 gh 源码推断）。
- 这样做是对的：#827 三个入口共用上传函数，摘要缺失时下载比对、比不了整轮不写，假 gh 模拟先删后传失败后交接文件仍在、下一轮仍能发布。
- Seen 1×: #827 https://github.com/GigleAI/cavil-loop/issues/826#issuecomment-7412155801 [client/scripts/]
