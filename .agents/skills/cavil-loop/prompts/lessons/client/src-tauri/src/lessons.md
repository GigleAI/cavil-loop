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
