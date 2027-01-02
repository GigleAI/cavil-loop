# `client/src-tauri/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L107**（踩过 2 次，最近 PR 782）接 Mac 系统能力前，按固定版本的插件源码分别核对权限查询、失败回报和点击回调；需求要让拒绝可见时，不用权限恒为允许或吞掉错误的实现。
- **L325**（踩过 1 次，最近 PR 955）iOS 上系统收走最后一个窗口时拦住没有退出码的 ExitRequested，并在场景重连或后台唤醒时重建主窗口。
- **L326**（踩过 1 次，最近 PR 955）外壳发给页面的消息不能在仅交出时就当作已处理，须定出页面在接手前、接手后消失时各是什么结果。
- **L616**（踩过 1 次，最近 PR 825）客户端读 Windows 系统代理时，不靠 ureq 的 `win-system-proxy` 开关解析 `ProxyServer`，自己读注册表原始值，按单地址和按协议两种写法分别解析并各配用例。
- **L607**（踩过 1 次，最近 PR 803）给 ureq 请求限定单次尝试时长时，用覆盖解析到读完正文的全程上限（timeout_global），不用 timeout_recv_response 等分段上限拼总时限。
<!-- cavil-loop:pitfalls:end -->
