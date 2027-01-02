# 目录经验：`client/src/renderer/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L66
- 规则：客户端顶栏等数量由用户数据决定的区域（来源、标签）不得用不可滚动的裁剪容器，也不能靠收缩子项让内容消失；界面测试用超过可视宽度的数据（如 20 个来源）在 1024 与常规宽度下，用真实滚轮和点击访问末尾项并断言选择生效，不只断言外层不溢出。
- 适用：client/src/renderer/ 里顶栏、工具条等数量可变的横向布局。
- 为什么：PR #188 把来源区设为不换行、可收缩且 overflow:hidden，20 个来源时末尾复选框落在裁切区外，其中心实际命中搜索框；原有的顶栏宽度检查只测外层容器，示例只有 2 个来源，没有拦下。
- 这样做是对的：PR #188 返工后来源条可横向滚动、胶囊不收缩，新测试 20→19→20，套到旧样式上变红（https://github.com/GigleAI/cavil-loop/pull/188#issuecomment-6684794762）。
- Seen 2×: #188 https://github.com/GigleAI/cavil-loop/pull/188#issuecomment-6684429031 [client/src/renderer/] · #410 https://github.com/GigleAI/cavil-loop/pull/410#issuecomment-6814559633 [client/src/renderer/]

### L68
- 规则：给客户端快捷键表里已有动作再追加一个带修饰键的触发键时，输入框内是否放行要按本次实际匹配的键判断，不能按动作整体判断；单元测试逐项列举「动作 × 键 × 光标位置」，窗口测试在搜索、回复、设置三类输入框打字确认文字完整且不触发动作。
- 适用：client/src/renderer/shortcuts.ts 一类的快捷键表与放行判断。
- 为什么：PR #379 首版方案给「新建」再挂 ⌘N 后，原判断按动作里是否含带修饰键的键放行整个动作，输入框里打普通 C 也会触发新建；复审在判断函数层面复现，方案改为按实际匹配键判断。
- 这样做是对的：PR #379 最终实现按实际键判断，并补三类输入框打字与修饰键新建的窗口测试；作者手动改回旧写法后单元测试 3 项和窗口测试变红（该结果来自 PR 正文自述，非仓库登记负对照）。
- Seen 1×: #379 https://github.com/GigleAI/cavil-loop/issues/372#issuecomment-6808838871 [client/src/renderer/]

### L121
- 规则：判断一次点击的起止位置时分别取 pointerdown 与 pointerup 的实际目标，不用 click 的目标代替松开点；用真实鼠标在边界两侧按下松开，正反各测。
- 适用：client/src/renderer/ 里点外部收起、拖选保护这类按起止位置判定的交互。
- 为什么：按下与松开落在不同元素时浏览器把 click 发给共同父元素，面板内松开会被判成面板外。
- 这样做是对的：#199 返工后松开点取 pointerup，恢复取 click 目标的负对照变红。
- Seen 1×: #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6686308314 [client/src/renderer/]

### L122
- 规则：新增带遮罩的弹层（含合主干带进来的）时，给遮罩带上公共弹窗标记，并补「点遮罩只关弹层、详情仍在，再点外部才收起」的窗口用例。
- 适用：client/src/renderer/ 里不经公共确认框组件实现的弹层。
- 为什么：点面板外收起详情靠这个标记认弹窗，缺标记的弹层会让详情被顺带收起。
- 这样做是对的：#199 合主干后给快捷键列表的遮罩补同一标记，并用真实按键和点击验证。
- Seen 1×: #199 https://github.com/GigleAI/cavil-loop/pull/199#issuecomment-6698393135 [client/src/renderer/]

### L124
- 规则：要在所有已登录页面生效的按键监听挂在不随页面切换卸载的应用层；依赖看板的动作先切回看板，再用消费后即清除的一次性请求执行。
- 适用：client/src/renderer/ 里新增或改动跨页面的全局快捷键。
- 为什么：进设置页时看板会卸载，挂在看板里的监听在该页不响应；首版方案因此被打回。
- 这样做是对的：监听放在 App.tsx，窗口测试在设置页和说明页按键，并确认回到看板后请求不重复执行。
- Seen 1×: #200 https://github.com/GigleAI/cavil-loop/issues/192#issuecomment-6685196786 [client/src/renderer/]

### L125
- 规则：新增或改动能收起详情面板的键盘路径时，有未发送回复就不收起并给出提示；窗口测试连按该键，逐步断言焦点、面板和文字。
- 适用：client/src/renderer/ 里详情面板的回复框与 Esc 等收起按键。
- 为什么：回复文字只存在当前面板的本地状态里，面板一收起就丢失，只挡住输入框聚焦时的第一次按键不够。
- 这样做是对的：第一次 Esc 离开回复框，之后再按仍保留面板和文字并显示提示，清空后才收起。
- Seen 1×: #200 https://github.com/GigleAI/cavil-loop/issues/192#issuecomment-6685196786 [client/src/renderer/]

### L137
- 规则：表格单元格的编辑位置按行身份（条目加所在分组）记录，写入目标仍用条目身份；让同一条目出现在两组，点任一行都断言只打开一个编辑器且恰好写一次。
- 适用：client/src/renderer/ 里同一条目可在多个分组重复出现的表格视图。
- 为什么：只按条目和列识别时两行同时打开选择器，另一个把点选项当成点外部而关闭，写入为零。
- 这样做是对的：返工后四个可编辑列共用行身份判断，用两张看板造出两行做真实鼠标回归，改回旧判断即变红。
- Seen 1×: #220 https://github.com/GigleAI/cavil-loop/pull/220#issuecomment-6699618451 [client/src/renderer/]

### L173
- 规则：依赖窗口焦点、可见性的界面行为，新挂载的组件要取得当前实际状态，不假设默认在前台；回归覆盖「先失焦、后挂载」。
- 适用：client/src/renderer/ 里按窗口前台状态暂停或触发动作的计时与组件。
- 为什么：只靠挂载后收到的事件时，失焦后才出现的提示照样倒计时，人没回到应用就被收掉。
- 这样做是对的：全窗口记录一份前台状态、启动时读实际焦点与隐藏状态，界面测试先失焦再让提示出现并断言仍保留。
- Seen 1×: #259 https://github.com/GigleAI/cavil-loop/pull/259#issuecomment-6714687000 [client/src/renderer/]

### L183
- 规则：靠父页面鼠标事件做「点外面收起」的浮层，要另外覆盖点进隔离正文 iframe 的情况，并用框内真实点击做回归。
- 适用：client/src/renderer/ 里详情面板等与隔离正文框并存的浮层。
- 为什么：iframe 里的点击不冒泡到父页面，点讨论正文时提示浮层一直开着，而点回复框的测试是绿的。
- 这样做是对的：把焦点从窗口转进嵌入框也当作点在浮层外，不放宽隔离与安全策略，并确认浮层内按钮仍可用。
- Seen 1×: #269 https://github.com/GigleAI/cavil-loop/pull/269#issuecomment-6716113904 [client/src/renderer/]

### L184
- 规则：往详情标题栏加控件或挂浮层时，在面板最小支持宽度下用真实元素边界断言按钮与浮层都在面板内、无横向溢出且可点击。
- 适用：client/src/renderer/ 里详情面板标题栏及其浮层的样式。
- 为什么：禁止折行且子项不可收缩后，360px 面板的收起按钮跑到窗口外，浮层左侧被裁掉，宽面板测试查不出。
- 这样做是对的：标题栏分成可截断的信息组与可整体换行的按钮组，浮层相对标题栏限宽，在 360px 下实际点击收起。
- Seen 1×: #269 https://github.com/GigleAI/cavil-loop/pull/269#issuecomment-6716113904 [client/src/renderer/]

### L193
- 规则：按仓库分区的列表把行标识简写成 `#编号` 前，比较条目实际所属仓库与分区仓库；跨仓库挂进来的条目保留仓库名。
- 适用：client/src/renderer/ 里按仓库分区、且条目可能跟随宿主进入别仓分区的表格与列表。
- 为什么：只按是否处于分区来简写，跨仓库跟进来的 PR 可能与本仓同号 PR 无法区分。
- 这样做是对的：返工后仅在所属仓库等于分区仓库时简写，并用两个仓库的同号条目做真实组件渲染断言。
- Seen 1×: #278 https://github.com/GigleAI/cavil-loop/pull/278#issuecomment-6731542605 [client/src/renderer/]

### L207
- 规则：按剩余空间限制区域高度时，固定最小高度不得挤掉承诺可见的内容；在最小窗口叠加全部提示条时断言元素实际边界。
- 适用：client/src/renderer/ 里看板、泳道等高度受顶部工具条和提示条影响的布局。
- 为什么：列高保留 160px 下限，三条提示把看板压到 191px 后，下一个仓库标题落到屏幕外。
- 这样做是对的：从页面实测标题、间距和滚动条后计算列高，并在 720×480 加三条提示下断言下一标题底边不超过看板底边。
- Seen 1×: #300 https://github.com/GigleAI/cavil-loop/pull/300#issuecomment-6737545508 [client/src/renderer/]

### L217
- 规则：详情面板里做写前比对的原值优先取本次打开读到的详情，没有时才用看板缓存，并用「写入被拒后立刻重试」的窗口用例验证。
- 适用：client/src/renderer/ 里详情面板中带「被别人改过就拒绝」检查的编辑入口。
- 为什么：被拒后看板缓存要等下一轮同步才更新，沿用缓存里的旧值会让重试继续被拒。
- 这样做是对的：标题编辑改用详情读到的标题，界面测试覆盖网页改名后被拒、再从新标题保存成功；改回缓存值时该步变红（自报）。
- Seen 1×: #307 https://github.com/GigleAI/cavil-loop/pull/307 [client/src/renderer/]

### L219
- 规则：给吸顶标题加拖动插入线等样式时，不追加会覆盖 position: sticky 的定位声明。
- 适用：client/src/renderer/styles.css 里看板泳道标题等吸顶元素。
- 为什么：主干把泳道标题改为吸顶后，本 PR 先前给它加的 position: relative 会让它不再吸顶。
- 这样做是对的：合入主干时删掉该定位声明，同步把界面测试选择器改到新类名并重跑测试。
- Seen 1×: #308 https://github.com/GigleAI/cavil-loop/pull/308 [client/src/renderer/]

### L230
- 规则：客户端按面板等容器尺寸算出并写到元素上的高度，要在文字、条目和容器尺寸任一变化时重算；人手动调整只凭实际拖动手势认定，不用高度对不上推断。
- 适用：client/src/renderer/ 里用脚本设置输入框等元素尺寸、且上限随面板变化的代码。
- 为什么：回复框只在文字或条目变化时重算，窗口缩小后仍保留旧高度，超过面板比例上限。
- 这样做是对的：返工后面板尺寸观察与内容变化共用同一个计算函数，真实窗口里缩小、恢复、缩窄和拖动后输入各有断言。
- Seen 1×: #325 https://github.com/GigleAI/cavil-loop/pull/325#issuecomment-6755142027 [client/src/renderer/]

### L238
- 规则：弹层的打开状态绑定打开时那份数据的身份，数据清空或换成另一份时关闭，不能只靠暂时不渲染来隐藏。
- 适用：client/src/renderer/ 里内容来自后台状态、可能被清空后又到达新数据的弹层或展开区。
- 为什么：组件仍挂载时打开状态一直留着，下一轮清单到达后弹窗不点自开。
- 这样做是对的：记下打开的是哪个版本区间，不一致即关闭；窗口用例覆盖清空后再来、同版本重来、换渠道，并断言同一轮进度变化时保持打开。
- Seen 2×: #351 https://github.com/GigleAI/cavil-loop/pull/351#issuecomment-6765832799 [client/src/renderer/] · #458 https://github.com/GigleAI/cavil-loop/pull/458#issuecomment-6839021477 [client/src/renderer/]

### L254
- 规则：在会裁切内容的画布里放锚定浮层时，按浮层实际高度定位、放不下时限高并内部滚动，操作按钮与画布原有工具栏都须可点。
- 适用：client/src/renderer/ 里依赖图等可平移画布上的节点摘要、浮卡。
- 为什么：只给底部预留固定高度，节点靠下时摘要的操作按钮落到画布外点不到，摘要还会盖住缩放按钮。
- 这样做是对的：返工后在节点靠下和 340 高的矮窗口里做按钮中心命中检测，并点「打开详情」确认打开了对应条目。
- Seen 1×: #367 https://github.com/GigleAI/cavil-loop/pull/367#issuecomment-6771213161 [client/src/renderer/]

### L291
- 规则：界面写操作失败的提示与列表读取错误分开保存，只在该操作确认成功后清除，随后的重读成功不得抹掉它。
- 适用：client/src/renderer/ 里执行撤销、移除等操作后立即重读列表的区域。
- 为什么：撤销和移除失败后提示被重读或无条件清理抹掉，记录还在却看不到原因。
- 这样做是对的：用真实窗口制造写入失败，等重读结束后断言提示仍在，解除故障后重试成功。
- Seen 1×: #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6816440647 [client/src/renderer/]

### L302
- 规则：在新建 issue 窗口里新增需要键盘操作的按钮时，单独接普通回车（窗口默认拦掉所有按钮上的回车），并用真实键盘断言回车与空格生效且不提交表单。
- 适用：client/src/renderer/NewIssueDialog.tsx 里的按钮与折叠标题行。
- 为什么：窗口为防误提交而拦掉按钮上的普通回车，新按钮不会自动支持回车操作。
- 这样做是对的：折叠标题行单独处理回车，其他按钮规则不变，端到端测试用回车展开、空格收起。
- Seen 1×: #410 https://github.com/GigleAI/cavil-loop/pull/410 [client/src/renderer/]

### L308
- 规则：按当前时间决定按钮可否点击时，在到期时刻主动刷新界面，并在真实窗口不做任何操作地验证按钮恢复。
- 适用：client/src/renderer/ 里限流等待等随时间解除的禁用状态。
- 为什么：渲染时读一次当前时间，等待结束后重读按钮仍然禁用，而纯函数测试照样通过。
- 这样做是对的：到点定时刷新一次；界面测试等待超过限流时间后断言按钮可点，点击后请求数加一。
- Seen 1×: #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 [client/src/renderer/]

### L312
- 规则：客户端窗口内按条目保存的账号相关状态（草稿、当前项、确认框、打开意图）要随退出登录和换账号清掉，并丢弃旧会话的迟到回调。
- 适用：client/src/renderer/ 里在应用层按条目键保存、生命周期长于单个面板的状态。
- 为什么：控制层清了标签清单，窗口里的草稿表没清，旧账号未发送的文字出现在新账号的回复框。
- 这样做是对的：按账号代数替换草稿表并复位打开状态，用同账号重登、A→B→A 和同账号内切换保留三种真实窗口用例验证。
- Seen 1×: #415 https://github.com/GigleAI/cavil-loop/pull/415#issuecomment-6815730119 [client/src/renderer/]

### L323
- 规则：改动会让讨论区重画的状态或数据时，保住正在看的条目位置和评论内手动展开的折叠块；只有控件状态变化时不让内容因重载而移位。
- 适用：client/src/renderer/ 里详情讨论区的绘制、重载判断与视图恢复。
- 为什么：勾一次选项整页重载两次，只恢复条目展开和滚动像素，内层折叠块合上后阅读位置丢失。
- 这样做是对的：在上方有展开折叠块、目标在折叠块内两种布局下，用真实页面读勾选框位置与开合状态；另用新评论到达覆盖必须重载的路径。
- Seen 1×: #951 https://github.com/GigleAI/cavil-loop/issues/949#issuecomment-8172468295 [client/src/renderer/]

### L346
- 规则：改讨论区隔离子页面的按键或脚本时，影响面列出实际监听所在的 frameScript.ts，并同步脚本哈希声明与 tauri.conf.json 的 script-src，不放宽脚本执行权限。
- 适用：client/src/renderer/ 的讨论区子页面脚本，以及 client/src-tauri/ 里对应的窗口安全策略。
- 为什么：首版方案把监听写成在嵌入脚本的 detailHtml.ts，也漏了两处许可，照做按键传不到或脚本整段被拦。
- 这样做是对的：修订版改列 frameScript.ts，同步哈希声明和窗口许可，复用现有哈希一致性单测核对实际脚本与两层许可。
- Seen 1×: #436 https://github.com/GigleAI/cavil-loop/issues/433#issuecomment-6818736207 [client/src/renderer/]

### L349
- 规则：讨论区把按键转给窗口时，`key` 与 `code` 原样转交（含命名键、非数字键位、空值），预筛和接收校验不得比窗口判定更严，并用同一组输入加真实 `keyboard.press`（含小键盘）对拍两处结果。
- 适用：client/src/renderer/ 里讨论区子页面按键的预筛、转发与接收校验。
- 为什么：丢掉非数字键位、接收端只认单个字符，先后让同一按键在窗口和讨论区结果不同。
- 这样做是对的：返工后讨论区只挑候选、判断只留窗口一处，矩阵比对两处最后激活的标签页，并实按 Ctrl+小键盘 1（浏览器报 End）。
- Seen 1×: #445 https://github.com/GigleAI/cavil-loop/pull/445#issuecomment-6825964571 [client/src/renderer/]

### L353
- 规则：客户端里要在切到任何页面后仍让人看到的操作结果提示，放在所有页面之上的窗口层，不放在首页看板内；验收断言提示实际可见并核对当前在前的页面。
- 适用：client/src/renderer/ 里操作完成后会收起详情或切换标签页、且结果提示仍需被看到的界面。
- 为什么：首页不在前台时被设为不可见，而提示自动收起的计时只看窗口是否在前台、不看所在页面，提示可能没被看到就消失（计时部分为源码推导，未实跑复现）。
- 这样做是对的：#454 的方案打回后改放标签栏下方的公共提示区，看板排除重复项，端到端断言提示实际可见与当前前台页面。
- Seen 1×: #454 https://github.com/GigleAI/cavil-loop/issues/447#issuecomment-6836890740 [client/src/renderer/]

### L354
- 规则：在对话框上叠确认框时，让下层整体不可聚焦和操作、快捷键与提交入口都拒绝，焦点只在确认框内循环、关闭后交回；用真实按键测刚打开即按 Shift+Tab、空格。
- 适用：client/src/renderer/ 里新增或改动叠在另一个对话框上的确认框。
- 为什么：确认框只把初始焦点移进来时，按 Shift+Tab、空格激活了被遮住的「创建」，建出没有派工标签的 issue。
- 这样做是对的：确认框内循环焦点、下层设 inert、创建入口只放行确认框发出的那次；用例断言请求数与焦点位置，并配取消后和确认后的正向创建。
- Seen 1×: #459 https://github.com/GigleAI/cavil-loop/pull/459#issuecomment-6839211495 [client/src/renderer/]
