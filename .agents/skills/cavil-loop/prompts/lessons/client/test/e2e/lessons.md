# 目录经验：`client/test/e2e/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L65
- 规则：客户端界面测试在切换系统深浅色等由事件驱动重绘的状态后，不要立刻读计算样式；先轮询窗口模式和页面上全部相关元素的实际样式达到目标，再做原有断言，不用固定延时，也不放宽阈值。
- 适用：client/test/e2e/ 里用 emulateMedia 切换主题后检查颜色、透明度、对比度的 WebKit/Chromium 界面测试。
- 为什么：PR #188 的深色标签检查在切换后立即读取背景，本机 Chromium 事件发出时已重绘而通过，CI 的 WebKit 有间隙，读到不透明背景而失败。
- 这样做是对的：PR #188 改为轮询模式和每个标签的实际背景，并把详情标签临时改成实心色验证测试仍会变红（https://github.com/GigleAI/cavil-loop/pull/188#issuecomment-6685860398）。
- Seen 1×: #188 https://github.com/GigleAI/cavil-loop/pull/188#issuecomment-6684911159 [client/test/e2e/]

### L84
- 规则：WebKit 下界面测试在导航前，若页面上有内容会随异步读取变长的卡片（如本机 daemon 状态卡），要先等该卡片读完（不再显示「读取中」）再触发依赖整页滚动到位的操作，不要假定页面平滑滚动过程中页面长度不会变化。
- 适用：client/test/e2e/ 里依赖滚动到目标元素才能点击、且页面上存在异步加载后变长的卡片的 WebKit 界面测试。
- 为什么：PR #702 的验收运行中，「设置页点目录里的快捷键」在 WebKit 上连续两次失败（目标卡片完全不在屏幕上），本机 Chromium 和此前一次 CI 运行均通过；worker 推测是「本机 daemon」卡片在页面画出后才读到状态并变长，导致 WebKit 的平滑滚动途中页面长度变化而提前停止——这一机制是推理，未在本机 WebKit 复现验证，但改为先等该卡片读完再点目录后，WebKit 运行转为通过。
- Seen 2×: #702 https://github.com/GigleAI/cavil-loop/pull/702#issuecomment-7158628222 [client/test/e2e/] · #521 https://github.com/GigleAI/cavil-loop/pull/521#issuecomment-6877038099 [client/test/e2e/]

### L94
- 规则：界面测试的短时限只计被断言的行为：先等首次同步结束、目标卡片进入最终列、场景依赖的真实读取已到达假服务，再点击并计时；用人为扣住读取的确定性对照验证。
- 适用：client/test/e2e/ 里用假 GitHub 扣住部分读取、点击卡片按钮后限时断言的用例。
- 为什么：PR #901 复审复跑 WebKit 得到 14 通过 1 失败，2 秒时限同时包含读取到达与界面判定；这组用例在该 PR 之前就有。排查还见到同步未完时按钮在屏幕外（只在高负载留下现场，未稳定复现）。
- 这样做是对的：返工后抽共用等待、保留「成功读取一次」的正向断言；读取扣 3.5 秒的对照旧版 2 次失败、新版 2 次通过（worker 自报，复审未复做对照，只复跑该用例通过）。
- Seen 2×: #901 https://github.com/GigleAI/cavil-loop/pull/901#issuecomment-7937885827 [client/test/e2e/] · #520 https://github.com/GigleAI/cavil-loop/pull/520#issuecomment-6857102790 [client/test/e2e/]

### L100
- 规则：客户端界面测试靠重启客户端验证设置仍在时，重启前先读真实后端，等最后一次改动确实存下（来回切换的中间值也先等到）；不能以界面已切换为准。
- 适用：client/test/e2e/ 里「改设置 → 重启 → 核对」的用例。
- 为什么：界面先切换、设置稍后逐条存盘，机器忙时立刻重启会读到旧值；PR #924 复审跑出两条这类旧用例失败。问题不是该 PR 引入的，记的是在该 PR 查明并修复。
- 这样做是对的：PR #924 把同一文件四处重启一次补齐（含没红过的一条），只改测试并保留重启后的原断言；复审独立复跑 28 项通过。
- Seen 6×: #924 https://github.com/GigleAI/cavil-loop/pull/924#issuecomment-8030765146 [client/test/e2e/] · #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6814761774 [client/test/e2e/] · #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6845007890 [client/test/e2e/] · #500 https://github.com/GigleAI/cavil-loop/pull/500#issuecomment-6845173247 [client/test/e2e/] · #531 https://github.com/GigleAI/cavil-loop/pull/531 [client/test/e2e/] · #895 https://github.com/GigleAI/cavil-loop/pull/895#issuecomment-7878239237 [client/test/e2e/]

### L123
- 规则：开着详情面板的窗口测试要操作面板外控件、后续步骤又依赖详情时，用键盘激活该控件，保留原断言。
- 适用：client/test/e2e/ 里详情打开状态下点顶栏等面板外控件的用例。
- 为什么：鼠标点面板外会收起详情，后续对详情内元素的断言因找不到元素而失败。
- 这样做是对的：#199 合主干后离线勾选框用例改用回车触发「刷新」，禁用与写请求断言不变。
- Seen 1×: #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6697933401 [client/test/e2e/]

### L162
- 规则：后台写操作的界面测试不以对话框关闭当作请求已到达，断言请求内容前先轮询假 GitHub 收到该请求。
- 适用：client/test/e2e/ 里新建 issue 等先关对话框、后台再发写请求的用例。
- 为什么：新建改为后台进行后，对话框关掉时假 GitHub 还没收到请求，合入主干后新用例因断言过早而失败。
- 这样做是对的：#249 改成等创建请求到达后再断言，单跑 3 次、全量 1 次通过。
- Seen 1×: #249 https://github.com/GigleAI/cavil-loop/pull/249 [client/test/e2e/]

### L176
- 规则：给表格视图写「详情开着时点面板外」的界面步骤前，先确认目标没被详情面板盖住；被盖住时改点面板外仍可见的元素（如左侧仓库列表标题）。
- 适用：client/test/e2e/ 里在表格视图下验证点外部收起详情的用例。
- 为什么：方案指定点不可编辑列来收起详情，实现时发现除标题格外的列在详情打开时都被盖住。
- 这样做是对的：改为点左侧仓库列表标题收起，并保留「收起后点不可编辑格子不打开详情」的断言。
- Seen 3×: #262 https://github.com/GigleAI/cavil-loop/pull/262 [client/test/e2e/] · #371 https://github.com/GigleAI/cavil-loop/pull/371 [client/test/e2e/] · #895 https://github.com/GigleAI/cavil-loop/pull/895#issuecomment-7878136962 [client/test/e2e/]

### L186
- 规则：客户端界面测试要验证 HTTP 跳转时，不用 Playwright 请求拦截当假网络；改用本机代理加本机 TLS 服务应答 302，断言起始与目标请求都到达该服务、同一元素最终呈现，且没有请求出本机。
- 适用：client/test/e2e/ 里涉及资源或链接跳转的用例。
- 为什么：请求拦截只拦跳转的第一个地址，目标会发往真实网络；首版因此撤掉跳转测试，被复审打回。
- 这样做是对的：image-redirect.spec.ts 让起始地址回 302，仿冒目标零请求，并以成功跳转作正向对照。
- Seen 1×: #271 https://github.com/GigleAI/cavil-loop/pull/271 [client/test/e2e/]

### L190
- 规则：重开详情面板后要量版面位置时，先等缓存副本的读取时间提示行消失，再执行位置断言。
- 适用：client/test/e2e/ 里重开详情后比较元素坐标的用例。
- 为什么：新读取落地前缓存副本上方多一行提示，位置偏移使测试偶发失败。
- 这样做是对的：人为压后新读取让旧测试稳定复现偏移，改为先等提示消失，原比较值不放宽。
- Seen 1×: #272 https://github.com/GigleAI/cavil-loop/pull/272#issuecomment-6717927223 [client/test/e2e/]

### L304
- 规则：客户端界面测试做拖放时，移到目标后先在目标上停留移动，让目标收到拖过事件再松手。
- 适用：client/test/e2e/ 里用鼠标拖动触发放下的用例，尤其是在 WebKit 上运行时。
- 为什么：WebKit 只在最后一次拖过被接受的元素上放下，移到即松手可能什么都没放下。
- 这样做是对的：#412 松手前在目标上多停两步，表格行拖到另一组的用例在 CI 的 WebKit 上通过。
- Seen 1×: #412 https://github.com/GigleAI/cavil-loop/pull/412 [client/test/e2e/]

### L305
- 规则：依赖文本框原生拖角的界面测试，代设高度只限 Linux WebKit 并先断言拖动没改高度，其他引擎必须靠真实拖动。
- 适用：client/test/e2e/ 里拖动回复框等文本框右下角改尺寸的用例。
- 为什么：CI 的 Linux WebKit 不画拖角；按高度没变来触发代设，会盖掉 Chromium 上的真实失效。
- 这样做是对的：#412 按运行平台和浏览器类型限定代设；Linux WebKit 上只验证高度变化后应用的处理。
- Seen 1×: #412 https://github.com/GigleAI/cavil-loop/pull/412#issuecomment-6814948480 [client/test/e2e/]

### L350
- 规则：界面测试为每次运行新建的 `cavil-e2e-*` 临时目录要在结束时清理；本机大批用例异常失败时先用 `df -i` 查 inode，环境故障的那次不作产品结论。
- 适用：client/test/e2e/ 里启动应用与后端时建临时目录的测试夹具。
- 为什么：临时目录从不清理，本机 inode 用尽，全量单测与界面回归大批报错、结果作废。
- 这样做是对的：复审写明首次全量因 ENOSPC 无效，只清理可确认属于测试的目录后重跑，并按重跑范围记数；夹具自动清理在本 PR 未实现。
- Seen 1×: #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6826377153 [client/test/e2e/]

### L361
- 规则：界面测试另开连接改后台正在用的 SQLite（如装、拆故障触发器）时，给连接设有界等锁，无论成败都关闭，改后读回确认已生效。
- 适用：client/test/e2e/ 里直接操作应用数据库文件制造故障的用例。
- 为什么：后台仍占锁时建触发器直接报数据库锁，用例随机失败，走不到要验证的保存失败步骤。
- 这样做是对的：#480 返工后用一次性连接最多等 10 秒锁，装拆后查触发器是否存在，两条故障用例各连跑 8 次通过。
- Seen 1×: #480 https://github.com/GigleAI/cavil-loop/pull/480#issuecomment-6844905607 [client/test/e2e/]

### L365
- 规则：界面测试记录条目总数作基线前，等每个来源都已完整读取过且当前没有同步，不以同步按钮空闲代替。
- 适用：client/test/e2e/ 里添加多个来源后，用总数比较隐藏、重启、恢复结果的用例。
- 为什么：首轮同步可能只读完一个来源就停下，基线少记条目，重启读全后恢复断言对不上。
- 这样做是对的：读界面同步状态里各来源的完整读取时间，两个来源都读过且无同步时再取基线，原行为断言不变。
- Seen 1×: #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6843215441 [client/test/e2e/]

### L366
- 规则：界面测试靠单次定时同步推进状态时，发请求前等当前无同步，发出后核对假服务确实收到本次应有的读取；同文件的同类调用一并处理。
- 适用：client/test/e2e/ 里改假服务数据后只触发一次同步、再等界面状态变化的用例。
- 为什么：同步进行中收到的定时请求会被吞掉且不补跑，测试没有下一次请求，状态一直不变。
- 这样做是对的：单次请求统一走一个先等空闲再核对仓库列表读取的辅助函数；读取失败退避的用例改用逐轮单项读取次数作证据。
- Seen 2×: #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6846018945 [client/test/e2e/] · #531 https://github.com/GigleAI/cavil-loop/pull/531 [client/test/e2e/]

### L367
- 规则：合入主干或改了渲染层后跑界面测试，用自带构建的 `npm run test:e2e`；直接跑 `npx playwright test` 前先重新构建测试用窗口产物。
- 适用：client/test/e2e/ 在本机复跑界面测试时。
- 为什么：沿用合入前的测试构建，与新脚本校验值对不上，查找和标签页用例出现与代码无关的失败。
- 这样做是对的：发现一批失败来自旧的 `dist/renderer-test` 后重新构建再跑，只剩一条确属主干既有的失败。
- Seen 1×: #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6847662522 [client/test/e2e/]

### L392
- 规则：界面测试用可控时钟断言定时行为（如几秒后自动收起）时，进入计时段前停住时钟、只靠快进推进，该段结束后再恢复走动。
- 适用：client/test/e2e/ 里安装了 page.clock 又要断言「此时仍在 / 此时已消失」的用例。
- 为什么：安装后时间仍按真实速度走，负载高时截图和断言耗掉的时间叠加快进量，提示提前收起。
- 这样做是对的：通知颜色用例在鼠标移开前停住窗口时钟，之后只快进，断言的时长不变。
- Seen 1×: #531 https://github.com/GigleAI/cavil-loop/pull/531 [client/test/e2e/]

### L393
- 规则：核对假服务或脚本的调用记录时，按本次动作定位目标请求及其后续，不假定它是末尾几条或最后一次读取。
- 适用：client/test/e2e/ 里动作之后还会有状态读取、同步轮等后续请求的用例。
- 为什么：后续读取紧接着到达后，末尾两条或「最后一次读取」不再是被测请求，条件可能永远等不到。
- 这样做是对的：撤销失败用例从最后一次撤销起取调用序列；离开再返回用例直接确认刷新发出的那次读取已被扣住。
- Seen 1×: #531 https://github.com/GigleAI/cavil-loop/pull/531 [client/test/e2e/]

### L394
- 规则：界面测试触发重读后，只等旧画面和「读取中」状态都满足不了、只有新结果才满足的条件。
- 适用：client/test/e2e/ 里点重新读取、刷新后继续断言结果的用例。
- 为什么：新请求尚未发出时，旧页面或读取中状态就让几个等待提前通过，后续断言读到旧结果。
- 这样做是对的：重新读取用例改为只等目标组织分组出现且其中没有失败提示。
- Seen 2×: #531 https://github.com/GigleAI/cavil-loop/pull/531 [client/test/e2e/] · #818 https://github.com/GigleAI/cavil-loop/issues/815#issuecomment-7392820483 [client/test/e2e/]

### L438
- 规则：改详情浮层默认宽度等默认布局尺寸时，跑全量窗口测试；不测默认尺寸、但依赖点击目标或整张卡片不被浮层盖住的用例，在开头显式设定尺寸。
- 适用：client/test/e2e/ 里默认布局尺寸改变时，依赖浮层左侧可见内容的既有用例。
- 为什么：默认宽度从固定值改成跟窗口走后，8 条其他功能的旧用例因目标被盖住而失败。
- 这样做是对的：8 条旧用例开头固定为原宽度后通过，新的默认宽度由专门用例断言详情左缘位置。
- Seen 1×: #583 https://github.com/GigleAI/cavil-loop/pull/583 [client/test/e2e/]

### L474
- 规则：看板或表格新增一种不算命中却会显示的条目时，搜出窗口测试里用缺少某个标记代表命中、或按卡片文字匹配的断言一起改，并跑全量窗口测试。
- 适用：client/test/e2e/ 里区分命中行与带出行、或按卡片文字定位的用例。
- 为什么：原断言用没有某一种带出标记代表命中；新增另一种带出条目后口径失效，只搜一个 PR 编号的徽章用例也因卡片前缀变化而失败。
- 这样做是对的：几处命中行断言同时排除新旧两种带出标记，徽章用例放宽为可带层级前缀，随后整份应用窗口用例通过。
- Seen 1×: #627 https://github.com/GigleAI/cavil-loop/pull/627 [client/test/e2e/]

### L545
- 规则：给 `scripts/config-fields.txt` 增删登记项时，同一提交更新 `client/test/e2e/settings-layout.spec.ts` 里的设置总数（标题与断言），并跑 `npm run test:e2e -- settings-layout`。
- 适用：client/test/e2e/ 里核对项目设置总数的完整界面测试，在项目配置登记表增删项时。
- 为什么：完整界面测试在 PR 检查里按设计跳过，漏改固定总数会到客户端发版时才变红。
- 这样做是对的：#707 实际登记 87 项而断言仍为 86，同步标题与断言后相关界面测试 5 项通过，并保留固定总数作新增项提醒。
- Seen 1×: #707 https://github.com/GigleAI/cavil-loop/pull/707 [client/test/e2e/]

### L552
- 规则：给客户端快捷键表增删动作时，同一提交更新 `client/test/e2e/app.spec.ts` 里快捷键一览的期望列表，并实跑该用例。
- 适用：client/ 下快捷键表新增、删除或改名动作时。
- 为什么：新增的快捷键没写进一览测试的期望列表，主干该用例变红，后续无关 PR 的界面回归跟着失败（原因为 worker 说明，未经独立复核）。
- Seen 1×: #720 https://github.com/GigleAI/cavil-loop/pull/720 [client/test/e2e/]

### L556
- 规则：客户端界面测试验证触屏行为时，用启用触屏的测试窗口（launchApp 带 touch: true）和 page.touchscreen.tap 点被测控件，不用 dispatchEvent 拼点按或离开。
- 适用：client/test/e2e/ 里验证触屏与鼠标行为不同的控件时。
- 为什么：手工派发的事件可能发到无关控件，也不能代表浏览器触屏点按的完整事件序列。
- 这样做是对的：点「只看我的」本身，断言触屏进出事件到达组件外层后面板仍开着，再用同一位置鼠标移开应收起作对照。
- Seen 2×: #729 https://github.com/GigleAI/cavil-loop/pull/729#issuecomment-7191004324 [client/test/e2e/] · #781 https://github.com/GigleAI/cavil-loop/pull/781#issuecomment-7249835740 [client/test/e2e/]

### L586
- 规则：界面测试模拟手机时启用移动端模拟（isMobile），页面保留 width=device-width 的 viewport 声明，并断言实际呈现为窄布局
- 适用：client/test/e2e/ 里按手机或平板设备跑的用例，以及改动页面 viewport 声明时。
- 为什么：页面缺该声明时 iOS 按 980 点宽排版成桌面布局，未启用移动端模拟的界面测试查不出。
- 这样做是对的：#782 模拟器实跑发现后补上声明，并把带设备的界面用例改为按手机浏览器模拟。
- Seen 1×: #782 https://github.com/GigleAI/cavil-loop/pull/782 [client/test/e2e/]

### L589
- 规则：在会滚动、会重排的看板列里做拖放用例，先等卡片停稳、确认按点命中目标卡，并按写请求核对被拖的是该条目。
- 适用：client/test/e2e/ 里在长列或重排中的列表上拖卡片的用例。
- 为什么：测试工具自带的拖拽在按下后先滚动页面，按住位置下换成旁边的卡，两种浏览器都拖错。
- 这样做是对的：只滚目标列自己的列表后用鼠标拖动，写入记录里的条目由旁边那张变为目标条目。
- Seen 1×: #789 https://github.com/GigleAI/cavil-loop/pull/789 [client/test/e2e/]

### L590
- 规则：WebKit 下点原生列表框的某一项时，不直接用定位器点选项，按列表自身位置和行高（分组标题占行）算出点位，确认命中该项后用鼠标点。
- 适用：client/test/e2e/ 里在列表框中选选项、且要在 WebKit 上运行的用例。
- 为什么：WebKit 不给列表选项单独的位置，定位器一直判为不可见直到超时；只在 Chromium 跑过时发现不了。
- 这样做是对的：先把该行滚到可见，确认该点就是目标选项，点击后再核对写入次数。
- Seen 1×: #789 https://github.com/GigleAI/cavil-loop/pull/789 [client/test/e2e/]

### L591
- 规则：点「空白处」的用例用命中检测找实际点中背景且不在浮层内的坐标，不用相对某按钮的固定偏移或固定区域，找不到时报出相关元素位置。
- 适用：client/test/e2e/ 里点顶栏、画布等空白处收起浮层或取消选中的用例。
- 为什么：顶栏加开关、依赖图节点变多后，固定落点进了面板内或画布左下没有空位，用例变红。
- 这样做是对的：先在原区域找空白点，找不到再扫整张画布；顶栏逐点核对命中的是顶栏本身。
- Seen 2×: #789 https://github.com/GigleAI/cavil-loop/pull/789 [client/test/e2e/] · #895 https://github.com/GigleAI/cavil-loop/issues/894#issuecomment-7877233151 [client/test/e2e/]

### L605
- 规则：重启客户端后要让迟到结果落地再点「再查一次」的界面测试，先扣住启动同步触发的自动核对读取，放行并等它回「还没查到」，再落地点击，并断言核对读取次数。
- 适用：client/test/e2e/ 里重启应用后验证不确定发送的手动核对时。
- 为什么：启动后的同步会自动核对，先查到迟到评论就撤掉按钮，测试等到超时；通知上的核对次数会受重启前在途核对影响，不能当完成信号。
- 这样做是对的：#797 重启前扣住该读取，见它发出且通知在查证后放行，未查到后才让评论落地、点击，并断言重启后读取恰好两次。
- Seen 1×: #797 https://github.com/GigleAI/cavil-loop/issues/796#issuecomment-7297509894 [client/test/e2e/]

### L612
- 规则：界面测试断言受面板剩余空间限制的高度时，先在当前窗口量出上限再比较，不写死像素；要求全部显示的样本在各引擎下实测低于上限。
- 适用：client/test/e2e/ 里断言回复框等高度随容器剩余空间封顶的元素时。
- 为什么：用例假定十行文字能全部显示、长文本能超过 200px，而 WebKit 下上限是 196px，每晚运行必红。
- 这样做是对的：先填满量出上限，短文本断言长高、低于上限且全部显示，长文本断言等于上限，换行样本在宽窄两种宽度下都不撞上限。
- Seen 1×: #818 https://github.com/GigleAI/cavil-loop/pull/818 [client/test/e2e/]

### L646
- 规则：界面测试写入一次后重开同一编辑控件操作前，先断言控件已恢复可用（如 `toBeEnabled()`），不以写请求已发出代替保存完成。
- 适用：client/test/e2e/ 里保存期间会禁用编辑控件、且同一用例连续多次编辑时。
- 为什么：保存未返回时按键和点选都不起作用，假服务回应慢一点用例就变红。
- 这样做是对的：迭代列表用例在每次重新点开格子后先等列表可用再按键或点选，并用延迟写回应的临时测试确认仍通过。
- Seen 1×: #863 https://github.com/GigleAI/cavil-loop/pull/863 [client/test/e2e/]

### L648
- 规则：界面测试在写操作之后点看板卡片或重启客户端前，等窗口里该操作结清、受影响卡片呈现最终标签，不以假 GitHub 收到写请求代替。
- 适用：client/test/e2e/ 里写操作会改变看板布局或留下待回读确认状态，且用例紧接着继续点击或重启时。
- 为什么：服务端收到请求时窗口可能还没更新完，卡片随后移位会让点击落到别处，过早重启会留下未结清的操作。
- 这样做是对的：#867 点另一张卡片和重启前共用一个等待函数，核对操作提示已结清、卡片标签为最终值，再收起提示与面板后点击。
- Seen 1×: #867 https://github.com/GigleAI/cavil-loop/pull/867 [client/test/e2e/]

### L663
- 规则：界面测试断言受文字换行影响的尺寸时，用在各字体下换行数一致的样本并断言行数，不靠本机字体恰好折出的行数。
- 适用：client/test/e2e/ 里高度、占比等结果取决于标题或正文折几行的用例。
- 为什么：测试机字体更宽，同一标题在测试机折 3 行、开发机折 2 行，本机一直绿而每晚红。
- 这样做是对的：#967 把标题换成全角中文并断言正好 3 行，Linux 本机默认改用与测试机一致的字体配置。
- Seen 1×: #968 https://github.com/GigleAI/cavil-loop/pull/968 [client/test/e2e/]
