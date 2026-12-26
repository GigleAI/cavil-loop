# `client/src-tauri/src/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L210**（踩过 1 次，最近 PR 303）页面依赖 HTML5 拖放时，创建 Tauri 窗口要关闭原生拖放处理（disable_drag_drop_handler）；确需原生文件拖入时先交人取舍。
- **L106**（踩过 1 次，最近 PR 173）靠窗口内脚本做后台工作时，隐藏启动和长时间关窗都要在打包后的 macOS App 上验证脚本确实执行；防挂起设置的生效系统版本须与安装包最低系统一致。
- **L107**（踩过 1 次，最近 PR 173）接 Mac 系统能力前，按固定版本的插件源码分别核对权限查询、失败回报和点击回调；需求要让拒绝可见时，不用权限恒为允许或吞掉错误的实现。
<!-- cavil-loop:pitfalls:end -->
