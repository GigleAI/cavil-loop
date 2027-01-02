# 目录经验：`client/src-tauri/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L106
- 规则：靠窗口内脚本做后台工作时，隐藏启动和长时间关窗都要在打包后的 macOS App 上验证脚本确实执行；防挂起设置的生效系统版本须与安装包最低系统一致。
- 适用：client/src-tauri/ 里关窗只隐藏、开机隐藏启动和后台同步节拍。
- 为什么：Mac 网页引擎挂起从未显示过的窗口，外壳节拍到了但同步没跑；关闭挂起的设置从 macOS 14 起才生效。
- 这样做是对的：关闭后台挂起、最低系统设为 14.0，打包检查读产物核对版本，并测隐藏后超过默认挂起时间再触发提醒。
- Seen 1×: #173 https://github.com/GigleAI/cavil-loop/pull/173 [client/src-tauri/ · client/src-tauri/src/]

### L107
- 规则：接 Mac 系统能力前，按固定版本的插件源码分别核对权限查询、失败回报和点击回调；需求要让拒绝可见时，不用权限恒为允许或吞掉错误的实现。
- 适用：client/src-tauri/ 里通知等依赖系统授权的能力选型与升级。
- 为什么：所查版本的官方通知插件在桌面端权限查询固定返回允许、异步发送错误不回传；点击回调则是有的，不能笼统说没有。
- 这样做是对的：固定到具体提交逐项列表比较，Mac 上自接系统通知接口回报结果，并写明只是读源码、未真机实测。
- Seen 2×: #173 https://github.com/GigleAI/cavil-loop/issues/169#issuecomment-6675747844 [client/src-tauri/ · client/src-tauri/src/] · #782 https://github.com/GigleAI/cavil-loop/pull/782#issuecomment-7253629871 [client/src-tauri/src/]

### L559
- 规则：在没构建过界面的源码副本里直接用 Cargo 编译或测试客户端后台前，先在 client 目录跑 `npm ci` 和 `node scripts/build.mjs`。
- 适用：client/src-tauri/ 里直接跑 Cargo 命令，或写给人照做的后台测试步骤时。
- 为什么：测试编译也要读界面构建目录，直接跑 Cargo 不会先构建，干净副本上编译即失败。
- 这样做是对的：#732 返工后验收步骤补上装依赖与构建界面，Linux 新副本照做通过。
- Seen 1×: #732 https://github.com/GigleAI/cavil-loop/pull/732#issuecomment-7190898546 [client/src-tauri/]

### L560
- 规则：在 Linux 上检查 Windows 专用后台代码时，msvc 目标缺 C 工具链就改用 gnu 目标配临时交叉编译器，带上 `--tests --bins`，并写明这不等于在 Windows 上运行过。
- 适用：client/src-tauri/ 改动只在 Windows 上编译的代码，而本机不是 Windows 时。
- 为什么：msvc 目标的编译检查卡在依赖库 ring 的构建脚本（缺 lib.exe），Windows 分支会漏检。
- 这样做是对的：#732 用临时目录里的 zig 对 gnu 目标做 cargo check，查出测试代码一处告警并修掉（worker 自报）。
- Seen 1×: #732 https://github.com/GigleAI/cavil-loop/pull/732 [client/src-tauri/]
