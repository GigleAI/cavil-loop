# 目录经验：`client/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L64
- 规则：给客户端全局快捷键（如 Esc 关闭）写回归时，把焦点所在位置作为变量，至少覆盖外层页面、隔离 iframe 内点击后、输入框三种，并用真实键盘事件；不要只在焦点在外层时测。
- 适用：客户端详情面板等把不可信内容放进隔离 iframe、同时靠外层窗口监听按键的界面。
- 为什么：PR #171 的 Esc 回归在拖宽后按键，焦点仍在外层；点过隔离框里的讨论后按 Esc，外层收不到，详情关不掉，靠复审用真实键盘才发现。
- 这样做是对的：返工后在真实窗口点隔离框内的折叠标题、按 Esc、再点面板标题、再按 Esc，断言面板先留后关，并在 README 写明用法。
- Seen 4×: #171 https://github.com/GigleAI/cavil-loop/pull/171#issuecomment-6676374392 [client/src/renderer/] · #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6824860968 [client/test/e2e/ · client/src/renderer/] · #508 https://github.com/GigleAI/cavil-loop/issues/502#issuecomment-6845205923 [client/src/renderer/] · #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058555129 [client/src/renderer/ · client/test/e2e/]

### L67
- 规则：重构把某段被负对照（mutations.mjs）当作替换原文的代码抽成共享函数或删除时，在同一提交里把对应变异改指向新调用点，并在交付前跑 `node test/mutation/run.mjs --check`；不得靠删掉该条保护消除检查错误。
- 适用：client/test/mutation/ 的负对照清单与被它引用的 client/src/ 代码一起被重构时。
- 为什么：PR #222 抽出共享的里程碑选择函数后，一条旧负对照仍寻找已删除的内联代码，静态检查退出码 1；默认 `npm test` 只跳过负对照，578 条单元测试全绿也发现不了，会让每周发版门禁因准备失败变红。PR #268 改了后端账号名写入的源码结构，两条旧负对照（第 20、89 项）同样失去替换原文，由复审实跑静态检查发现。
- 这样做是对的：PR #222 返工后把变异改到详情里的真实调用点，保留「无同名里程碑则拒绝」的覆盖，静态检查 317 项原文都在（https://github.com/GigleAI/cavil-loop/pull/222#issuecomment-6699647411）。PR #268 返工后两条变异改指向新代码、故障含义不变，静态检查 498 项原文都在，并用 `cargo check` 确认变异后能编译（https://github.com/GigleAI/cavil-loop/pull/268#issuecomment-6715870629）。
- Seen 11×: #222 https://github.com/GigleAI/cavil-loop/pull/222#issuecomment-6699572556 [client/test/mutation/] · #268 https://github.com/GigleAI/cavil-loop/pull/268#issuecomment-6715849560 [client/test/mutation/] · #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6686628999 [client/test/ · client/src/renderer/] · #216 https://github.com/GigleAI/cavil-loop/pull/216#issuecomment-6698958881 [client/src/renderer/ · client/test/] · #227 https://github.com/GigleAI/cavil-loop/pull/227#issuecomment-6701631563 [client/test/ · client/src/renderer/] · #230 https://github.com/GigleAI/cavil-loop/pull/230#issuecomment-6703667231 [client/scripts/ · client/test/] · #240 https://github.com/GigleAI/cavil-loop/pull/240#issuecomment-6707740324 [client/test/] · #288 https://github.com/GigleAI/cavil-loop/pull/288 [client/test/] · #307 https://github.com/GigleAI/cavil-loop/pull/307#issuecomment-6738058352 [client/src/app/ · client/test/] · #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6853572721 [client/test/] · #594 https://github.com/GigleAI/cavil-loop/pull/594#issuecomment-7037019127 [client/src/renderer/]

### L69
- 规则：从 GitHub 渲染后的 HTML 还原代码块要复制的原文时，不得无条件裁掉末尾换行，也不得按 DOM 结构猜来源；以 GitHub 自带的复制内容属性为准，仅当它与显示文字只差末尾一个换行时采用，其余复制显示的全部文字，并把「渲染结果逐字相同的不同作者输入」录成真实样例读回剪贴板比较。
- 适用：client/src/renderer/ 里讨论区代码块的复制脚本与对应真实窗口测试。
- 为什么：PR #386 首版一律去掉末尾换行，带语言且结束围栏前有空行的代码块少一个真实换行；改成按结构判断后，无语言围栏代码块与手写 `<pre><code>` 渲染成相同 HTML，仍无法区分，两轮复审才收口，按钮始终显示复制成功。
- 这样做是对的：PR #386 第 3 轮改用 GitHub 自带复制内容为依据，录 9 个真实讨论区样例加 6 个接口样例，WebKit 与 Chromium 读回完整字符串，并把承诺收窄为与 GitHub 网页复制一致，公开披露手写 `<pre><code>` 末尾换行复制不到的限制。
- Seen 1×: #386 https://github.com/GigleAI/cavil-loop/pull/386#issuecomment-6811825148 [client/src/renderer/ · client/test/e2e/]

### L71
- 规则：客户端给「页面尚未标记主题」这类过渡状态写样式兜底时，要把该状态下的整套颜色令牌与原生控件色彩都对齐目标主题，不只改根节点背景；测试在标记缺失时读取全部令牌和 body 实际绘制底色，与显式标记逐项对拍。
- 适用：client/src/renderer/styles.css 里按 data-theme 标记切换深浅色、且标记由脚本稍后写入的样式。
- 为什么：PR #518 首版只给未标记的根节点补了深色底，body 仍用浅色令牌，深色系统启动时首屏闪白；首版测试没覆盖标记缺失的时刻，靠复审在 Chromium 复现才发现。
- 这样做是对的：PR #518 返工后深色令牌在未标记且系统深色时整套套用，新增真实窗口回归逐项比对令牌、body 底色与控件深浅，在旧样式上变红（自报 45 行不一致），复审复跑 3 项通过。
- Seen 1×: #518 https://github.com/GigleAI/cavil-loop/pull/518#issuecomment-6855074556 [client/src/renderer/ · client/test/e2e/]

### L85
- 规则：给客户端表格单元格的弹层或选择列表加鼠标、指针处理时，枚举全部输入路径（左/右/中键、方向键移动后再点高亮项、同格内弹层外空白、pointercancel、失焦、组件卸载），事件处理限定按键并去重，每条路径配一个真实窗口回归并断言写请求次数。
- 适用：client/src/renderer/TableView.tsx 一类的单元格编辑框、页面内列表与表头拖动。
- 为什么：PR #749 代码复审连续 2 轮各发现遗漏：方向键后点高亮项不保存、点同格空白不收起、拖列被取消后松手仍保存；修复时新加的 mouseup 提交又没限定按键，右键也保存了迭代。
- 这样做是对的：PR #749 返工后每个遗漏各补一个真实窗口回归，换回上一提交的组件即变红（自报，复审亲跑了修复后的通过结果）。
- Seen 1×: #749 https://github.com/GigleAI/cavil-loop/pull/749#issuecomment-7230825160 [client/src/renderer/ · client/test/e2e/]

### L86
- 规则：给客户端「画出来一样就沿用旧画面、不重载」的比较优化，要先列出所有会被旧状态盖住、却不在比较输入里的显式用户操作（如全部展开 / 收起），让它们明确要求重画，并配「先因内容变化重画、再点该操作」的跨状态真实窗口回归。
- 适用：client/src/renderer/DetailPanel.tsx 一类为避免多余重载而与屏幕上旧版逐字比较的讨论区绘制。
- 为什么：PR #794 首版比较时沿用旧的展开状态，它对已知条目的优先级高于「全部展开」，于是新评论重画后点「全部展开」，旧评论仍折叠；原有用例没有覆盖这个状态顺序，靠复审在真实窗口复现。
- 这样做是对的：PR #794 返工后该操作递增重画计数，回归断言重画且每条实际展开 / 收起，换回第 1 版即变红（worker 自报，复审复跑通过结果）。
- Seen 1×: #794 https://github.com/GigleAI/cavil-loop/pull/794#issuecomment-7272718605 [client/src/renderer/ · client/test/e2e/]

### L96
- 规则：客户端里显示可变文字的下拉框等控件不写死像素宽度上限；对应界面测试主动放大字号模拟更宽的字体，并确认退回旧样式会变红。
- 适用：client/src/renderer/ 的控件宽度样式，以及 client/test/e2e/ 里判断文字是否被截的测试。
- 为什么：「合并方式」下拉框上限写死 210px，部分字体下放不下；原测试在字体较窄的机器上只差 1px、落在容差内。缺陷不是 PR #909 引入的，记的是在该 PR 查明并修复。
- 这样做是对的：PR #909 把上限改为所在行宽度，测试用 15px 字号；旧样式变红为作者自报，复审只用 Chromium 复跑了修复后的通过结果。
- Seen 1×: #909 https://github.com/GigleAI/cavil-loop/issues/907 [client/src/renderer/ · client/test/e2e/]

### L165
- 规则：新增界面代码后，确认它没有与已有负对照的替换原文一字不差；重复时区分写法或让变异锚定唯一位置，并单跑受影响项确认变红。
- 适用：client/src/renderer/ 里新增与现有按钮、处理函数相似的代码，且 client/test/mutation/ 按原文做替换时。
- 为什么：新按钮与刷新按钮源码相同，已有负对照改错了按钮而没有变红。
- 这样做是对的：改写新按钮的写法后，单独复跑该项变红。
- Seen 2×: #254 https://github.com/GigleAI/cavil-loop/pull/254 [client/src/renderer/ · client/test/] · #288 https://github.com/GigleAI/cavil-loop/pull/288 [client/test/]

### L237
- 规则：客户端安装说明不抄首次打开的终端放行命令，指向安装包窗口里的说明。
- 适用：client/ 下及 README 里写客户端下载、安装步骤时。
- 为什么：维护者在 PR 上要求不写这条命令（未说明原因），因此多一次返工提交。
- 这样做是对的：第 3 步写「把 App 拖进应用程序，第一次打开照 dmg 窗口里写的办法做」。
- Seen 1×: #347 https://github.com/GigleAI/cavil-loop/pull/347#issuecomment-6764816896 [client/]

### L293
- 规则：写客户端改动的验收或未验证范围时，不把 PR 的 CI 当作 WebKit 界面验证：先核对 .github/workflows/client.yml 的触发条件与本 PR 检查状态，跳过就写明 WebKit 与真实 Mac 窗口未验证。
- 适用：client/ 下改动界面的方案、PR 正文和交付评论，尤其是本机 WebKit 起不来时。
- 为什么：方案、PR 正文和交付评论都写 WebKit 以本 PR 的 CI 为准，实际该任务在 PR 上跳过，代码复审打回。
- 这样做是对的：更正后写明只在本机 Chromium 跑过、PR 的 CI 不运行 WebKit，并把这项限制放在折叠区外。
- Seen 54×: #402 https://github.com/GigleAI/cavil-loop/pull/402#issuecomment-6813272612 [client/] · #406 https://github.com/GigleAI/cavil-loop/pull/406#issuecomment-6814143950 [client/] · #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6814352820 [client/] · #410 https://github.com/GigleAI/cavil-loop/pull/410#issuecomment-6814672886 [client/] · #419 https://github.com/GigleAI/cavil-loop/pull/419 [client/] · #520 https://github.com/GigleAI/cavil-loop/pull/520 [client/] · #425 https://github.com/GigleAI/cavil-loop/pull/425 [client/] · #436 https://github.com/GigleAI/cavil-loop/pull/436 [client/] · #445 https://github.com/GigleAI/cavil-loop/pull/445 [client/] · #446 https://github.com/GigleAI/cavil-loop/pull/446#issuecomment-6824661674 [client/] · #452 https://github.com/GigleAI/cavil-loop/pull/452 [client/] · #454 https://github.com/GigleAI/cavil-loop/pull/454 [client/src/renderer/] · #456 https://github.com/GigleAI/cavil-loop/pull/456 [client/] · #458 https://github.com/GigleAI/cavil-loop/pull/458#issuecomment-6842234781 [client/] · #459 https://github.com/GigleAI/cavil-loop/pull/459 [client/] · #476 https://github.com/GigleAI/cavil-loop/pull/476 [client/] · #486 https://github.com/GigleAI/cavil-loop/pull/486#issuecomment-6844064238 [client/] · #497 https://github.com/GigleAI/cavil-loop/pull/497 [client/] · #498 https://github.com/GigleAI/cavil-loop/pull/498 [client/] · #508 https://github.com/GigleAI/cavil-loop/pull/508 [client/] · #510 https://github.com/GigleAI/cavil-loop/pull/510 [client/] · #517 https://github.com/GigleAI/cavil-loop/pull/517 [client/] · #521 https://github.com/GigleAI/cavil-loop/pull/521#issuecomment-6878136054 [client/] · #528 https://github.com/GigleAI/cavil-loop/pull/528 [client/] · #531 https://github.com/GigleAI/cavil-loop/pull/531 [client/] · #540 https://github.com/GigleAI/cavil-loop/pull/540 [client/] · #557 https://github.com/GigleAI/cavil-loop/pull/557 [client/] · #564 https://github.com/GigleAI/cavil-loop/pull/564 [client/] · #570 https://github.com/GigleAI/cavil-loop/pull/570 [client/] · #573 https://github.com/GigleAI/cavil-loop/pull/573 [client/test/e2e/] · #583 https://github.com/GigleAI/cavil-loop/pull/583 [client/] · #638 https://github.com/GigleAI/cavil-loop/pull/638 [client/] · #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058555129 [client/] · #645 https://github.com/GigleAI/cavil-loop/pull/645 [client/] · #659 https://github.com/GigleAI/cavil-loop/pull/659 [client/] · #696 https://github.com/GigleAI/cavil-loop/pull/696 [client/src/renderer/] · #709 https://github.com/GigleAI/cavil-loop/pull/709 [client/] · #716 https://github.com/GigleAI/cavil-loop/pull/716 [client/] · #727 https://github.com/GigleAI/cavil-loop/pull/727 [client/] · #729 https://github.com/GigleAI/cavil-loop/pull/729 [client/] · #742 https://github.com/GigleAI/cavil-loop/pull/742 [client/] · #756 https://github.com/GigleAI/cavil-loop/pull/756 [client/] · #761 https://github.com/GigleAI/cavil-loop/pull/761 [client/] · #769 https://github.com/GigleAI/cavil-loop/pull/769 [client/] · #770 https://github.com/GigleAI/cavil-loop/pull/770 [client/] · #775 https://github.com/GigleAI/cavil-loop/pull/775 [client/] · #781 https://github.com/GigleAI/cavil-loop/pull/781 [client/] · #810 https://github.com/GigleAI/cavil-loop/pull/810 [client/] · #816 https://github.com/GigleAI/cavil-loop/pull/816 [client/] · #833 https://github.com/GigleAI/cavil-loop/pull/833 [client/] · #835 https://github.com/GigleAI/cavil-loop/pull/835 [client/] · #852 https://github.com/GigleAI/cavil-loop/pull/852 [client/] · #886 https://github.com/GigleAI/cavil-loop/pull/886 [client/] · #888 https://github.com/GigleAI/cavil-loop/pull/888 [client/]

### L294
- 规则：解析 GitHub Release 下载地址时，`releases/download/` 之后最后一段作文件名、中间全部作标签（斜杠可能原样或写成 `%2F`），附件比对用解析结果而非转义文字。
- 适用：client/ 里识别、改写、查询或比对 Release 附件地址的代码及假 GitHub 夹具。
- 为什么：解析只接受单段标签时，`client/v1` 这类标签下的附件图绕过带登录取图，仍是破图。
- 这样做是对的：两种斜杠写法解析成同一标签；假 GitHub 按原始斜杠生成下载地址，端到端用例用带斜杠的标签走到显示。
- Seen 1×: #406 https://github.com/GigleAI/cavil-loop/pull/406#issuecomment-6813408532 [client/src/shared/ · client/test/fake-github/]

### L307
- 规则：指向当前授权的页面地址和应用类型说明，取本次登录绑定的应用，不取供下次登录使用的设置。
- 适用：客户端里打开 GitHub 授权页、按应用类型写说明的界面与后台代码。
- 为什么：登录后改了 Client ID 但没重新登录，授权按钮打开了另一个应用的页面。
- 这样做是对的：后台按登录记录里的 ID 生成地址；界面测试改设置并保存后点按钮，打开的仍是当前登录应用。
- Seen 1×: #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 [client/src/renderer/ · client/src-tauri/crates/core/src/]

### L318
- 规则：给客户端单测指定并发数时运行 `npx vitest run --maxWorkers N`，不用 `npm test -- --maxWorkers N`。
- 适用：client/ 下 worker 或复审按指定并发跑单测并记录结果时。
- 为什么：该参数没有传给 vitest 而是传给后面的 shell 脚本，单测实际按默认并发跑，组合命令退出 2。
- 这样做是对的：复审发现后如实记为默认并发的结果，另用正确命令单独运行 shell 入口。
- Seen 1×: #419 https://github.com/GigleAI/cavil-loop/pull/419#issuecomment-6817031207 [client/]

### L326
- 规则：外壳发给页面的消息不能在仅交出时就当作已处理，须定出页面在接手前、接手后消失时各是什么结果。
- 适用：client/src-tauri/src/ 与 client/src/backend/ 里页面经外壳队列取事件的代码，且页面可能销毁或重载时。
- 为什么：旧页面遗留的请求会取走新页面该收的提醒，而无条件重交又会让点击执行两次。
- 这样做是对的：本次采用查看后按编号认领，并测旧请求先得到回答、新旧请求同时等待、认领后换页面不重做。
- Seen 1×: #955 https://github.com/GigleAI/cavil-loop/issues/954#issuecomment-8198291780 [client/src-tauri/src/ · client/src/backend/]

### L346
- 规则：改讨论区隔离子页面的按键或脚本时，影响面列出实际监听所在的 frameScript.ts，并同步脚本哈希声明与 tauri.conf.json 的 script-src，不放宽脚本执行权限。
- 适用：client/src/renderer/ 的讨论区子页面脚本，以及 client/src-tauri/ 里对应的窗口安全策略。
- 为什么：首版方案把监听写成在嵌入脚本的 detailHtml.ts，也漏了两处许可，照做按键传不到或脚本整段被拦。
- 这样做是对的：修订版改列 frameScript.ts，同步哈希声明和窗口许可，复用现有哈希一致性单测核对实际脚本与两层许可。
- Seen 2×: #436 https://github.com/GigleAI/cavil-loop/issues/433#issuecomment-6818736207 [client/src/renderer/] · #595 https://github.com/GigleAI/cavil-loop/issues/590#issuecomment-7034264147 [client/src/renderer/ · client/src-tauri/]

### L360
- 规则：后台给窗口的报错，把客户端说明（按语言）和外部原话分开，从产生处（钥匙串、数据库等适配层）一直带到显示处，不把拼过固定前缀的字符串当外部原话。
- 适用：client/src-tauri/crates/core/src/ 里生成、转换、组合会显示到窗口的错误时。
- 为什么：登录页连续三轮出现固定中文混进英文界面或被标成系统原话，逐个补上层出口仍漏掉适配层。
- 这样做是对的：#480 返工后适配层返回带空位的消息，上层整个嵌套组合；测试走真实钥匙串适配层和数据库写失败，断言原样标记内恰好等于系统或数据库原话。
- Seen 2×: #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6843807863 [client/src-tauri/crates/core/src/] · #537 https://github.com/GigleAI/cavil-loop/pull/537#issuecomment-6878791240 [client/src/app/ · client/src/data/]

### L398
- 规则：本机缺 Playwright WebKit 系统库时，把依赖包解到临时目录，并在复制出的浏览器启动脚本里补库路径，不只在外层设 LD_LIBRARY_PATH。
- 适用：client/ 下本机跑默认 WebKit 界面测试、缺系统库又不装进系统时。
- 为什么：Playwright 自带启动脚本会覆盖 LD_LIBRARY_PATH；默认 WebKit 起不来时代码复审不放行。
- 这样做是对的：另建浏览器目录（其余用符号链接）、只改启动脚本副本，点名文件 4 项通过；临时环境与 CI 的布局仍可能不同，剩余超时用 CI 对拍。
- Seen 11×: #540 https://github.com/GigleAI/cavil-loop/pull/540#issuecomment-6885198272 [client/] · #542 https://github.com/GigleAI/cavil-loop/pull/542#issuecomment-6886989044 [client/test/e2e/] · #627 https://github.com/GigleAI/cavil-loop/pull/627 [client/test/e2e/] · #681 https://github.com/GigleAI/cavil-loop/pull/681 [client/test/e2e/] · #720 https://github.com/GigleAI/cavil-loop/pull/720 [client/test/e2e/] · #729 https://github.com/GigleAI/cavil-loop/pull/729 [client/] · #766 https://github.com/GigleAI/cavil-loop/pull/766 [client/test/e2e/] · #805 https://github.com/GigleAI/cavil-loop/pull/805#issuecomment-7378024167 [client/] · #818 https://github.com/GigleAI/cavil-loop/pull/818#issuecomment-7393731757 [client/] · #874 https://github.com/GigleAI/cavil-loop/pull/874 [client/] · #883 https://github.com/GigleAI/cavil-loop/pull/883 [client/]

### L446
- 规则：改详情隔离框的沙箱或脚本许可时，搜出界面测试里依赖旧许可的全部断言一起改（含其他功能的用例），并跑全量界面测试。
- 适用：client/src/renderer/ 里讨论区、回复预览隔离框的沙箱与内容安全策略改动。
- 为什么：预览页改为允许一段脚本后，代码块界面用例仍要求不跑脚本，只跑部分用例时没发现。
- 这样做是对的：把旧断言改成恰好一段预览链接脚本、沙箱等于预览沙箱且仍不同源。
- Seen 1×: #595 https://github.com/GigleAI/cavil-loop/pull/595#issuecomment-7038047671 [client/src/renderer/ · client/test/e2e/]

### L593
- 规则：同一工作区里不并发跑两条会重新构建界面产物的界面测试命令；要分组跑就串行，或第二组复用已构建产物且期间不重建。
- 适用：client/ 下 worker 或复审在本机分组运行界面测试时。
- 为什么：复审并发启动两条含前端重建的命令，一条用例停在等页面根节点出现，判断为共享构建目录被重建。
- 这样做是对的：停止重建后用同一提交的现成产物重跑该组全过，并在结论里保留首次失败记录。
- Seen 3×: #789 https://github.com/GigleAI/cavil-loop/pull/789#issuecomment-7267071725 [client/test/e2e/] · #867 https://github.com/GigleAI/cavil-loop/pull/867#issuecomment-7549559613 [client/] · #874 https://github.com/GigleAI/cavil-loop/pull/874#issuecomment-7691485133 [client/]
