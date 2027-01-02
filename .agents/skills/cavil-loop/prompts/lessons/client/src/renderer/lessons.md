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
- Seen 2×: #269 https://github.com/GigleAI/cavil-loop/pull/269#issuecomment-6716113904 [client/src/renderer/] · #874 https://github.com/GigleAI/cavil-loop/pull/874#issuecomment-7690807131 [client/src/renderer/]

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
- Seen 2×: #325 https://github.com/GigleAI/cavil-loop/pull/325#issuecomment-6755142027 [client/src/renderer/] · #805 https://github.com/GigleAI/cavil-loop/issues/804#issuecomment-7354822381 [client/src/renderer/]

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

### L355
- 规则：新增或改动客户端快捷键提示时，逐个核对目标系统默认占用的组合，会被系统截走的组合不作为提示里的可用键。
- 适用：client/src/renderer/ 里快捷键表、按钮提示和快捷键一览。
- 为什么：Mac 上依赖图提示把默认用于整屏截图的 ⌘⇧3 排在最前，人照着按只会截图、视图不切（系统占用依据官方说明，未在实机复现）。
- 这样做是对的：Mac 上只在显示层隐藏 ⌘⇧3、先写 ⌥⌘3，事件真送达时仍响应，其他平台不变。
- Seen 1×: #470 https://github.com/GigleAI/cavil-loop/issues/465#issuecomment-6841188306 [client/src/renderer/]

### L364
- 规则：窗口常驻层的输入框因打字触发页面或标签页切换时，不沿用切页清焦点的默认行为；用真实键盘逐字输入，逐字断言值、焦点和展开状态。
- 适用：client/src/renderer/ 里把页面内控件移到窗口顶行等常驻层，且其输入会触发切页时。
- 为什么：详情页里往顶行搜索框打第一个字就切回首页并清掉焦点，后续字符打不进去，只查终点状态的测试照样通过。
- 这样做是对的：切换入口默认行为不变，仅搜索输入传入保留焦点参数；回归从详情页逐字输入完整标题，再核对普通切换仍清焦点。
- Seen 1×: #484 https://github.com/GigleAI/cavil-loop/pull/484#issuecomment-6842831809 [client/src/renderer/]

### L373
- 规则：在详情浮窗之外新增常驻可点区域时，把它排除出「点外面收起」的判定（与标签栏同样处理），并在真实窗口点其中按钮断言浮窗仍开着。
- 适用：client/src/renderer/ 里通知区、工具条等与详情浮窗并存的窗口层区域。
- 为什么：点通知区里的按钮曾被当成点在浮窗外，浮窗被收起。
- 这样做是对的：通知区按标签栏同样处理，不算浮窗外部，新界面用例里带断言。
- Seen 1×: #497 https://github.com/GigleAI/cavil-loop/pull/497 [client/src/renderer/]

### L374
- 规则：从看板数据按条目汇总提示或列表时按条目身份去重，并用同一条目出现在两个迭代或两个看板的数据断言只列一次。
- 适用：client/src/renderer/ 里通知区等按看板快照逐项生成提示的代码。
- 为什么：同一条目在看板上出现两次时，它没保存上的改动在通知区被列了两遍。
- 这样做是对的：把通知区的重复条目筛选集中到一个函数，每条只列一次。
- Seen 1×: #497 https://github.com/GigleAI/cavil-loop/pull/497#issuecomment-6845627173 [client/src/renderer/]

### L386
- 规则：客户端新写或搬动的可见文字一律走翻译函数并补英文条目，所在区块还没整体做中英切换也一样；在英文界面断言这些位置显示英文且不含中文。
- 适用：client/src/renderer/ 里改动设置页等界面文字时。
- 为什么：快捷键、更新、daemon 几块的新短句直接写死中文，切到英文仍显示中文，代码复审打回。
- 这样做是对的：返工后接入翻译函数并补英文对照，界面测试在真实窗口切到英文逐块核对。
- Seen 2×: #519 https://github.com/GigleAI/cavil-loop/pull/519#issuecomment-6855955706 [client/src/renderer/] · #769 https://github.com/GigleAI/cavil-loop/pull/769 [client/src/renderer/]

### L387
- 规则：看板顶栏这一行新增数字或控件时，在看板布局、1280 宽、两位数计数下断言整行单行且留有余量，中英文界面都量。
- 适用：client/src/renderer/ 里改动顶栏计数或看板工具行时。
- 为什么：顶栏从四个数增到五个后，两位数计数使整行超出 1 像素而折行，看板下移，拖卡测试抓错卡。
- 这样做是对的：收紧数字间距后加单行且至少剩 30 像素的界面检查；英文界面未核对时在限制里写明。
- Seen 1×: #519 https://github.com/GigleAI/cavil-loop/pull/519 [client/src/renderer/]

### L395
- 规则：提交动作要先等在途读取时，定下提交内容的时点，等待期间所有增删与勾选入口一并禁用（或一致纳入提交），失败后恢复，并扣住读取实测等待期间改选。
- 适用：client/src/renderer/ 里提交前需要等待异步加入项的对话框。
- 为什么：只等点击那一刻的在途读取而仍允许继续选，新选的项不在等待范围内，会漏进登记。
- 这样做是对的：从点下到出结果冻结搜索框、候选项、移除按钮和勾选框，用例断言登记内容正好是点下时的项，读取失败后控件恢复。
- Seen 1×: #531 https://github.com/GigleAI/cavil-loop/pull/531#issuecomment-6871225454 [client/src/renderer/]

### L400
- 规则：后台用 visibility: hidden 保留的页面回到前台并在同一次更新里重新挂载子面板时，在前台条件下给子面板写明 visibility: visible，并在默认 WebKit 里断言面板可见。
- 适用：client/src/renderer/ 里标签页等靠 visibility 隐藏而不卸载的页面及其重新挂载的浮层、面板。
- 为什么：WebKit 会让重新插入的面板沿用旧的隐藏值且不再重算，画面正常但读出来是隐藏，Chromium 上发现不了。
- 这样做是对的：样式限定在首页 data-front 为 yes 时写明浮动面板可见，回到首页后先断言可见，再做点击。
- Seen 1×: #542 https://github.com/GigleAI/cavil-loop/issues/541#issuecomment-6886283133 [client/src/renderer/]

### L416
- 规则：对话框里发起的写操作，失败或结果未知时需要的处理按钮要放在对话框内，不能只放在通知区。
- 适用：client/src/renderer/ 里模态对话框发起、结果写到窗口顶部通知区的操作。
- 为什么：对话框开着时通知区按钮被盖住点不到，人只能看到重发入口，做不了只读核查。
- 这样做是对的：结果未知时在对话框的说明框里给只读的「再查一次」，并在真实窗口不关对话框点它验证。
- Seen 1×: #564 https://github.com/GigleAI/cavil-loop/pull/564#issuecomment-6917102041 [client/src/renderer/]

### L449
- 规则：浮层能由悬停、键盘焦点、点击固定多种来源打开时，显式关闭要清掉全部打开理由，只让新的事件重新打开；测试组合打开与关闭方式，关闭后先不加别的动作就断言已收起。
- 适用：client/src/renderer/ 里说明气泡等多来源开合的浮层。
- 为什么：只取消点击固定或只设可撤销的关闭标记时，残留的悬停或焦点会让浮层不收起或自己重开。
- 这样做是对的：#591 改为每个打开理由只由自己的新事件设置、Esc 与再点一次一并清掉，真实窗口逐组合断言收起后只移开鼠标仍收起。
- Seen 1×: #596 https://github.com/GigleAI/cavil-loop/pull/596#issuecomment-7038575187 [client/src/renderer/]

### L490
- 规则：判断回复框里的字是否就是随某次操作交出的那份时，按草稿编号或版本认定，不比较文字。
- 适用：client/src/renderer/ 里操作受理后清理回复框、判断还有没有未发送文字的代码。
- 为什么：清空后重打或粘贴同一句话是新草稿，按文字相等会当成旧稿丢掉。
- 这样做是对的：回复框每次改动记一个草稿编号并随草稿保存，界面测试扣住应答期间清空再打同样的字，断言文字保留且评论只发一次。
- Seen 1×: #638 https://github.com/GigleAI/cavil-loop/issues/633#issuecomment-7057758308 [client/src/renderer/]

### L494
- 规则：客户端浮层支持 Esc 关闭时，用真实按键验收两种情形：鼠标点开但按钮没拿到焦点时能关闭；所在页面切到后台仍挂载时不消费前台页面的 Esc。
- 适用：client/src/renderer/ 里顶栏、看板等页面内由按钮打开的非模态浮层。
- 为什么：WebKit 点按钮不给焦点，后台页面用 visibility 隐藏仍挂载，接连出现关不掉面板和吃掉详情页 Esc。
- 这样做是对的：打开时焦点不在浮层内就移到触发按钮，焦点离开即收起；鼠标无焦点打开和后台切页各有真实窗口断言（WebKit 实机未验）。
- Seen 1×: #640 https://github.com/GigleAI/cavil-loop/pull/640#issuecomment-7058876065 [client/src/renderer/]

### L498
- 规则：给依赖图节点加徽标或摘要行时，不在来源里、只凭关系画出的节点也要显示同样信息，并在真实窗口点开这种节点断言。
- 适用：client/src/renderer/ 里依赖图的节点卡片与点开的摘要。
- 为什么：整段摘要只在节点有来源条目时渲染，卡片标了受阻而点开看不到是哪个 PR。
- 这样做是对的：摘要与徽标读同一份受阻 PR 列表，保留「不在当前来源中」提示，用跨仓库节点做单测和界面用例。
- Seen 1×: #641 https://github.com/GigleAI/cavil-loop/pull/641#issuecomment-7058552797 [client/src/renderer/]

### L517
- 规则：给回复框新增程序写字入口时与打字走同一改字函数作废在途预览，并扣住预览应答验收。
- 适用：client/src/renderer/ 里引用、插入等不经键盘修改回复草稿的代码。
- 为什么：只填字并收起已显示的预览时，先发出的旧预览迟到仍会盖回编辑框。
- 这样做是对的：扣住预览应答后分别走按钮和快捷键引用，再放行，断言焦点与新引用保留、旧预览不出现。
- Seen 1×: #659 https://github.com/GigleAI/cavil-loop/issues/653#issuecomment-7071025445 [client/src/renderer/]

### L546
- 规则：默认隐藏一类条目时，逐个列出看板、表格、依赖图里按关系把条目带回来的路径，各写明过滤还是保留为关系节点，并逐条验证。
- 适用：client/src/renderer/ 里向看板、表格、依赖图分发筛选列表与全部条目的代码，新增默认隐藏或过滤时。
- 为什么：首版方案只过滤共用列表，子 issue 和 PR 关联的 issue 会从全部数据带回来，开着「只看我的」时不搜索也会发生。
- 这样做是对的：#709 列表与看板、表格的关联数据共用一份隐藏集合，依赖图保留完整数据以维持受阻计数，并用暂缓子项、暂缓前置、本人 PR 三种场景走真实窗口。
- Seen 1×: #709 https://github.com/GigleAI/cavil-loop/issues/708#issuecomment-7176912896 [client/src/renderer/]

### L548
- 规则：靠「焦点离开就收起」的浮层，验收时模拟按下按钮不给焦点，用真实鼠标走框内各类项目点击与再点触发按钮关闭，断言点击生效。
- 适用：client/src/renderer/ 里以失焦判定收起的折叠区、下拉与菜单。
- 为什么：按下时焦点丢失会先收起浮层、点击落空；Linux WebKit 点按钮给焦点，原界面测试没发现（Mac 行为为模拟复现，未经真机验证）。
- 这样做是对的：普通点击与模拟点击各测一遍，模拟只对页面未阻止默认动作的按下生效；旧组件在模拟下变红，修复后通过。
- Seen 1×: #714 https://github.com/GigleAI/cavil-loop/pull/714 [client/src/renderer/]

### L564
- 规则：顶栏新增故障类提示时，显示条件不依赖「上次检查」时间存在，并在真实窗口验收首次同步、还没有任何成功检查的状态。
- 适用：client/src/renderer/ 里看板顶栏的同步状态文字、状态点与悬停说明。
- 为什么：整块提示包在有检查时间的条件里，首次同步卡住时看不到黄点和恢复办法。
- 这样做是对的：返工后卡住状态单独决定是否显示，没有检查时间时只显示卡住文字，并用真实窗口用例断言黄点与悬停。
- Seen 1×: #735 https://github.com/GigleAI/cavil-loop/pull/735#issuecomment-7196070083 [client/src/renderer/]

### L573
- 规则：按钮下拉面板里有随用户选择增长的内容时，给面板或已选区限高并内部滚动，并用达到数量上限的长名字在 1280×800 窗口核对面板与搜索框都在窗口内。
- 适用：client/src/renderer/ 里新增或改动会随所选项增多而变高的多选面板时。
- 为什么：选满 20 个较长账号后面板超出窗口，负责人搜索框初始落在窗口下方，要滚动整个窗口才能操作。
- Seen 1×: #748 https://github.com/GigleAI/cavil-loop/pull/748#issuecomment-7230654977 [client/src/renderer/]

### L576
- 规则：下拉选项带展开编辑态（如自定义输入）时，改选固定项要同时退出编辑态并清掉错误提示，用「固定项→自定义→另一固定项」的真实窗口操作核对所选文字、输入框和生效值一致。
- 适用：client/src/renderer/ 里选项与附带输入框组合的控件。
- 为什么：改选固定天数后旧的自定义输入仍在，下拉仍显示自定义，再点确定会覆盖刚选的值。
- 这样做是对的：返工后改选固定项即清空编辑值与错误提示，窗口用例断言选中值、输入框与按钮消失、列表和设置一致。
- Seen 1×: #756 https://github.com/GigleAI/cavil-loop/pull/756#issuecomment-7237307927 [client/src/renderer/]

### L577
- 规则：新增会记住选中状态的视图时，在控制其入口的每个显示开关状态下都保留返回默认视图的入口，并验收进入、返回和重启。
- 适用：client/src/renderer/ 里侧栏、切片等可被设置隐藏的导航区域。
- 为什么：返回入口和仓库栏一起被隐藏后，人停在个人列表里出不来，重启后仍是如此。
- 这样做是对的：仓库栏隐藏时单独保留「全部」入口，窗口用例走完两张列表返回普通表格再重启核对。
- Seen 1×: #756 https://github.com/GigleAI/cavil-loop/pull/756#issuecomment-7237307927 [client/src/renderer/]

### L583
- 规则：放大触屏控件的可点范围时，不用负外边距或抬高层级盖到相邻控件上；验收对控件中心和四角取实际命中元素须是它自己，不只量外框尺寸。
- 适用：client/src/renderer/ 里为触屏调整按钮尺寸、间距或层级时，尤其相邻控件里有删除类动作时。
- 为什么：添加和移除标签的框都量到 44×44 却互相重叠，点添加按钮的范围实际删掉了已有标签。
- 这样做是对的：返工后让按钮各占自己的位置、标签行留出空间，用例按实际命中元素判断，并真点两个按钮的边角核对只发出所选动作的请求。
- Seen 1×: #781 https://github.com/GigleAI/cavil-loop/pull/781#issuecomment-7249910968 [client/src/renderer/]

### L584
- 规则：手指按住期间弹出的弹层，在自身收到一次按下之前不认指针点击；用真实触摸输入验收松手后弹层仍在、没有写入。
- 适用：client/src/renderer/ 里由长按触发、带遮罩或可选项的弹层。
- 为什么：松手产生的点击落到刚出现的遮罩上，移列菜单一松手就消失，无法选目标列。
- 这样做是对的：返工后弹层忽略长按松手那下点击，键盘操作照常，之后点遮罩关闭、点行选列。
- Seen 1×: #781 https://github.com/GigleAI/cavil-loop/pull/781#issuecomment-7249835740 [client/src/renderer/]

### L592
- 规则：设置页里由程序发起的跳转复用 settingsJump.ts 的共用处理：上方内容迟到变长仍让目标可见，人一操作或离开页面即停止跟随。
- 适用：client/src/renderer/ 里设置页新增或改动目录、快捷键一览、卡片间跳转时。
- 为什么：只滚一次时，上方卡片读完数据变长后目标停在视口外；此前只改测试未解决。
- 这样做是对的：四处跳转入口共用一个函数，界面用例分别核对卡片变长后目标仍在视口、人滚动后不被拉回。
- Seen 1×: #789 https://github.com/GigleAI/cavil-loop/pull/789 [client/src/renderer/]

### L650
- 规则：让下拉框收起时只显示简称时，展开后的候选项保留原有区分信息；界面测试分别读框面和候选项的可见文字，不读隐藏属性。
- 适用：client/src/renderer/ 里为省空间缩短原生下拉框显示文字的改动。
- 为什么：原生下拉框的框面跟着所选项文字走，为了框面紧凑而改短候选项后，同名迭代无法按开始日期区分，读隐藏属性的测试仍全绿。
- 这样做是对的：#874 返工后框面另显示所选名字，原生下拉框透明覆盖接收点击，候选项仍带开始日期，测试断言两处可见文字。
- Seen 1×: #874 https://github.com/GigleAI/cavil-loop/pull/874#issuecomment-7690807131 [client/src/renderer/]

### L653
- 规则：弹层、选择框的按键与「最上层」登记经 useShortcuts / useLayer 在画到屏幕前（useLayoutEffect）完成，不放在 useEffect。
- 适用：client/src/renderer/ 里新增或改动弹层、选择框的按键与层级登记时机时。
- 为什么：框已经可见而 Esc 还没登记，这段时间按下的键会被丢掉。
- 这样做是对的：改登记时机后，界面用例在标签框插入页面的同一时刻发 Esc 并断言框关闭。
- Seen 1×: #879 https://github.com/GigleAI/cavil-loop/pull/879 [client/src/renderer/]

### L657
- 规则：按当前状态作废「记住的旧值」的清理，要在下一次用户操作能写入该值之前执行完（如用 useLayoutEffect），不能让迟到的清理拿旧快照覆盖新值。
- 适用：client/src/renderer/ 里事件处理与状态清理共用同一个 ref 保存旧值时。
- 为什么：放在 useEffect 的清理迟到执行，把点击刚记下的原搜索作废，再点一次时搜索框偶发变空。
- 这样做是对的：沿用原判定函数，只把清理时机提前到界面提交时；难以写出必现用例时写明限制，并用同一用例改前改后重复运行作证据。
- Seen 1×: #895 https://github.com/GigleAI/cavil-loop/issues/894#issuecomment-7877233151 [client/src/renderer/]

### L662
- 规则：恢复滚动位置时先把目标值取整到整像素再滚动，并在 WebKit 里用多个不同小数的目标位置断言偏差不超过 0.5 像素。
- 适用：client/src/renderer/ 里用脚本按计算出的位置恢复滚动、且目标值可能带小数时。
- 为什么：WebKit 滚动时舍掉小数，重新显示后正文偏移将近 1 像素。
- 这样做是对的：#967 用 Math.round 后再 scrollTo，界面测试依次恢复到 -40、-40.25、-40.5、-40.75。
- Seen 1×: #968 https://github.com/GigleAI/cavil-loop/pull/968 [client/src/renderer/]
