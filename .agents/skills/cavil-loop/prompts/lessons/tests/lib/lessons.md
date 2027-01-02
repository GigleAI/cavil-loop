# 目录经验：`tests/lib/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L73
- 规则：检查器解析链接地址时，先排除外部地址，再在未解码文本上按首个 `#`、`?` 拆出锚点与查询参数，最后才分别解码路径和锚点；单条地址解析失败只报该条并继续检查同篇其余链接。
- 适用：tests/lib/ 下的文档链接检查器及其整篇、限定范围两个入口。
- 为什么：PR #620 换成熟解析器后，地址处理连出三个变体：先解码使文件名里的 `%23` 被当成锚点分隔符，`?plain=1` 被当成文件名一部分，外部地址让 `urlsplit` 抛异常而中断整篇检查。
- 这样做是对的：PR #620 最终把空、绝对、相对三种情况和单条出错收进一个函数，两个入口各有断言，旧样例全部保留（https://github.com/GigleAI/cavil-loop/pull/620#issuecomment-7055350739）。
- Seen 1×: #620 https://github.com/GigleAI/cavil-loop/pull/620#issuecomment-7055263896 [tests/lib/]

### L140
- 规则：用常驻进程代替每次新启动的 Python 时，调用方的启动相关设置不一致就在执行前退回原方式，异常栈从原脚本帧开始打印。
- 适用：tests/lib/ 下以 fork 常驻服务执行假外部命令的转发器。
- 为什么：启动后改环境变量不会改输出编码，直接打印完整异常栈会带出服务自身帧，两者都使结果与直接执行不同。
- 这样做是对的：用多种编码与区域设置对拍两条路径，正常与抛异常输入都比较 stdout、stderr、退出码，并用服务计数确认实际走的路径。
- Seen 1×: #221 https://github.com/GigleAI/cavil-loop/pull/221#issuecomment-6700111802 [tests/lib/]

### L315
- 规则：为 shell 脚本写禁写法守卫时，先评估逐字匹配的误报代价；可接受就不手写引号、下标、here-doc 解析，也不配自动改写。
- 适用：tests/lib/ 下扫描 shell 源码、判断某种写法是否允许的检查器。
- 为什么：区分是否展开的手写解析连续三轮漏判或误判，自动修复还会改坏原样文字。
- 这样做是对的：改为只读的逐字匹配，并保留历轮反例，逐例用真 bash 核对「报错的输入必须被检查报出」。
- Seen 2×: #417 https://github.com/GigleAI/cavil-loop/pull/417#issuecomment-6816153644 [tests/lib/] · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7060307267 [tests/lib/]

### L341
- 规则：向会检查调用方标准输出等描述符的常驻服务发请求时，带重定向的 shell 内置写入放进子 shell，不让调用方进程的描述符在发送瞬间改变。
- 适用：tests/lib/ 下与常驻假服务通信的 bash 客户端。
- 为什么：bash 执行带重定向的内置命令时会临时改自身标准输出，忙时服务看到连接而非管道便退回旧方式，计数断言间歇变红。
- 这样做是对的：发送行放进子 shell 后，40 份并行跑 3 轮由 31/120 红降到 0/120（worker 实测，复审未独立复跑压力对比）。
- Seen 1×: #430 https://github.com/GigleAI/cavil-loop/pull/430#issuecomment-6819516620 [tests/lib/]

### L493
- 规则：测试里给旧版脚本打文本补丁时按字面匹配，并断言补丁确实生效。
- 适用：tests/lib/ 下用 awk 等工具改写旧版脚本再做新旧对拍的辅助函数。
- 为什么：带正则转义的 awk 在本机 mawk 下匹配、在 CI 的 gawk 下一行没匹配上，多项对拍在 CI 全红。
- 这样做是对的：返工改为经环境变量传参、按字面查找，并以 CI 实跑全部分片通过为证据。
- Seen 1×: #639 https://github.com/GigleAI/cavil-loop/pull/639#issuecomment-7059682155 [tests/lib/]

### L513
- 规则：常驻 Python 服务代跑前，两侧用同一时点的原始环境（/proc/<pid>/environ）判断启动设置，执行环境另补解释器启动时自己改的变量，不拿改写后的 os.environ 比原始值。
- 适用：tests/lib/ 下以常驻 Python 进程代替每次新启动解释器的假命令服务。
- 为什么：未设区域变量时 Python 自补 LC_CTYPE，服务拿补过的值比调用方原始值，直接调用全部退回；只改判据又会让假脚本丢掉该变量。
- 这样做是对的：用同一解释器加 -S 的参照运行量出自身改写，清空与设置区域变量下断言接手次数，并对拍假脚本与子进程看到的变量。
- Seen 1×: #657 https://github.com/GigleAI/cavil-loop/issues/648#issuecomment-7070116123 [tests/lib/]
