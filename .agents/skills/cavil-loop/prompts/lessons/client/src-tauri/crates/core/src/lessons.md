# 目录经验：`client/src-tauri/crates/core/src/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L227
- 规则：代跑 daemon 的 setup.sh 接入目录时，以它实际沿用的项目配置里的仓库和 agent 为操作对象，执行前核对，执行后按目录与仓库一起读回。
- 适用：客户端后台里调用 setup.sh 接入目录、或凭状态脚本结果判定「已接上」的代码。
- 为什么：setup.sh 原样保留旧配置；只核对 origin 和目录时，会把另一个仓库登记并报成功。
- 这样做是对的：返工后经状态脚本读旧配置，仓库不一致或读不出即拒绝；用 origin 正确、配置指向别处的目录断言零登记、零调度器调用，并配配置一致的成功对照。
- Seen 1×: #319 https://github.com/GigleAI/cavil-loop/pull/319#issuecomment-6743432657 [client/src-tauri/crates/core/src/]

### L228
- 规则：客户端经 daemon 自带脚本提供的功能，要处理旧安装没有该脚本的情况；用来升级 daemon 的入口不得依赖这个脚本。
- 适用：client/src-tauri/crates/core/src/ 里调用 daemon 脚本读状态、更新或执行操作的后端代码。
- 为什么：状态脚本缺失时状态读不出，而更新入口又先读状态，旧安装在客户端里无法升级。
- 这样做是对的：缺脚本时后端独立判断安装方式，只让确认的代码目录走共用快进流程，并用不带该脚本的旧安装夹具跑真实更新。
- Seen 1×: #321 https://github.com/GigleAI/cavil-loop/pull/321 [client/src-tauri/crates/core/src/]

### L233
- 规则：恢复窗口几何时，尺寸做完钳制等全部修正后，再用最终尺寸判断存下的位置能否让标题栏仍可够到。
- 适用：client/src-tauri/crates/core/src/ 里按已存记录和当前屏幕计算窗口大小与位置的规则。
- 为什么：先按原宽度判位置可用、再缩窄窗口，会把整扇窗口恢复到屏幕外。
- 这样做是对的：按每块屏幕上的最终尺寸判断，补「缩小前够得着、缩小后够不着」的单元测试和一遍位置扫描。
- Seen 1×: #334 https://github.com/GigleAI/cavil-loop/pull/334#issuecomment-6757430531 [client/src-tauri/crates/core/src/]

### L239
- 规则：后台读回本机保存、再交给窗口的结构化值时，逐层校验到每个被消费的字段，任一处不对整份按没有处理。
- 适用：client/src-tauri/crates/core/src/ 里读取本机设置中保存的对象或数组并放进窗口状态的代码。
- 为什么：只查外层结构时，数组元素里的空值原样进了窗口，点开后渲染报错、页面变空。
- 这样做是对的：各层缺字段与类型不对的坏样本都要求不显示，另配形状正确的样本和一次真实写入后重启读回。
- Seen 1×: #351 https://github.com/GigleAI/cavil-loop/pull/351#issuecomment-6765832799 [client/src-tauri/crates/core/src/]

### L253
- 规则：用 ureq 判断请求是否尚未发出时，解析器和连接器都要在自身失败处记录本次请求的证据，不按错误类型或文字推断阶段。
- 适用：client/src-tauri/crates/core/src/ 里发送 GitHub 请求与决定重试的代码。
- 为什么：ureq 3.5.1 先解析域名再走连接器，解析暂时失败报普通 IO 错误，只包连接器会让修改请求漏重试。
- 这样做是对的：两处写同一个按线程隔离、每次尝试前清零的标记，并用首次解析失败的写请求和跨请求不串用例验证。
- Seen 1×: #366 https://github.com/GigleAI/cavil-loop/pull/366#issuecomment-6770259303 [client/src-tauri/crates/core/src/]

### L607
- 规则：给 ureq 请求限定单次尝试时长时，用覆盖解析到读完正文的全程上限（timeout_global），不用 timeout_recv_response 等分段上限拼总时限。
- 适用：client/src-tauri/crates/core/src/ 里给 GitHub 请求设置或调整超时与重试预算的代码。
- 为什么：等回应开头的上限不含读正文，分段相加也给不出单次总上限；首版方案照此设计，正文传一半停住时仍会耗尽整个预算。
- 这样做是对的：单次上限取剩余预算与 15 秒的较小值，用真实套接字分别验证正文停住、解析慢后无回应都在上限处结束并换连接重试。
- Seen 1×: #803 https://github.com/GigleAI/cavil-loop/issues/802#issuecomment-7345129708 [client/src-tauri/crates/core/src/]
