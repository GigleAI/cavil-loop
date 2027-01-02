# 目录经验：`client/src-tauri/crates/core/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L616
- 规则：客户端读 Windows 系统代理时，不靠 ureq 的 `win-system-proxy` 开关解析 `ProxyServer`，自己读注册表原始值，按单地址和按协议两种写法分别解析并各配用例。
- 适用：client/src-tauri/crates/core/ 里调整 ureq 特性或系统代理读取时。
- 为什么：ureq 3.5.1 把整串前加 http:// 当一个地址，按协议分别填写时读不对，请求仍会直连。
- 这样做是对的：方案打回后改为读注册表四项，归一成与 macOS 相同的记录，交给同一个判断函数。
- Seen 1×: #825 https://github.com/GigleAI/cavil-loop/issues/824#issuecomment-7408970498 [client/src-tauri/crates/core/]
