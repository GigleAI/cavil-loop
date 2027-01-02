# 目录经验：`client/src-tauri/src/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L210
- 规则：页面依赖 HTML5 拖放时，创建 Tauri 窗口要关闭原生拖放处理（disable_drag_drop_handler）；确需原生文件拖入时先交人取舍。
- 适用：client/src-tauri/src/ 里创建或改动应用窗口的代码。
- 为什么：按锁定版本源码，原生回调返回已处理后 Mac 的 WebKit 收不到拖放事件；独立浏览器和 Linux 真 App 测试都抓不到。
- 这样做是对的：#303 在唯一建主窗口入口关闭原生处理并在 README 记下原因，同时写明 Mac 无自动检查、尚未实机验证。
- Seen 1×: #303 https://github.com/GigleAI/cavil-loop/pull/303 [client/src-tauri/src/]

### L235
- 规则：测试控制文件含退出或重启指令时，应用每次启动只处理启动之后追加的行。
- 适用：client/src-tauri/src/ 里测试模式读取控制文件的代码。
- 为什么：应用自行重启后的新进程从头读控制文件，会再次执行退出或重启。
- 这样做是对的：启动时记住已有内容的位置，只处理之后追加的指令，并用应用自启新进程的重启用例验证。
- Seen 1×: #334 https://github.com/GigleAI/cavil-loop/pull/334#issuecomment-6757864202 [client/src-tauri/src/]

### L260
- 规则：跨应用重启仍留存的系统通知，编号要带每次启动的唯一标识，不能只靠条目键加进程内序号
- 适用：client/src-tauri/src/ 里生成系统通知编号、按编号点击处理或收起通知的代码。
- 为什么：序号每次启动归零，同一条目重启前后的通知可能编号相同而无法区分（方案复审读代码指出，未在真机复现）。
- 这样做是对的：编号加入启动时生成的随机标识，用 Rust 单测和真实应用重启测试核对两次启动的编号不同。
- Seen 1×: #370 https://github.com/GigleAI/cavil-loop/issues/369#issuecomment-6782831388 [client/src-tauri/src/]

### L325
- 规则：iOS 上系统收走最后一个窗口时拦住没有退出码的 ExitRequested，并在场景重连或后台唤醒时重建主窗口。
- 适用：client/src-tauri/src/ 里改动应用运行事件、窗口生命周期，或升级窗口框架时。
- 为什么：所用框架版本在 iOS 上走到退出分支后会 panic，系统回收后台界面就让整个 App 崩溃。
- 这样做是对的：模拟器用例向真实场景委托发断开与重连，断言原进程存活、页面重新读取；系统自行回收单列为未验证。
- Seen 1×: #955 https://github.com/GigleAI/cavil-loop/pull/955 [client/src-tauri/src/]

### L401
- 规则：应用为冒烟测试或通知检查建的一次性资料目录，在退出前最后一次写入之后删除，并用独立的 TMPDIR 按每种启动方式核对退出后目录为空。
- 适用：client/src-tauri/src/ 里新增或改动自检启动模式、临时资料目录与退出流程时。
- 为什么：目录不删会在本机累积，并让 CI 后续步骤的临时目录检查变红。
- 这样做是对的：删除放在窗口位置写完之后，冒烟测试与通知检查两种启动退出后临时目录均为空，普通资料目录不走清理。
- Seen 1×: #542 https://github.com/GigleAI/cavil-loop/pull/542#issuecomment-6887963669 [client/src-tauri/src/]

### L558
- 规则：客户端打开网页时经系统的默认程序打开接口并上报失败，不在 Windows 上把网址交给 explorer.exe，也不把启动中转程序成功当作打开成功。
- 适用：client/src-tauri/src/ 里打开外部网址的系统打开器。
- 为什么：交给资源管理器后打开了文件夹，客户端仍当作成功；触发原因未查实。
- 这样做是对的：#732 改用 ShellExecuteExW 的 open 动作，失败时报打不开浏览器；Windows 实机效果尚待验收。
- Seen 1×: #732 https://github.com/GigleAI/cavil-loop/pull/732 [client/src-tauri/src/]

### L594
- 规则：带唤醒有效期的系统通知，在等完通知权限答复之后的提交点上判定能否交出（与过期回调互斥），不只在命令入口判；测试记录模式也经同一个提交函数。
- 适用：client/src-tauri/src/ 里后台唤醒期间发系统通知的代码。
- 为什么：发通知的函数内部先等权限答复，入口判过之后仍可能过期，而记录模式跳过真实发送，测试走不到这段等待。
- 这样做是对的：扣住权限答复、期间叫停、再放行，断言没有提交，下一次唤醒提交一次。
- Seen 1×: #790 https://github.com/GigleAI/cavil-loop/pull/790#issuecomment-7267835287 [client/src-tauri/src/]
