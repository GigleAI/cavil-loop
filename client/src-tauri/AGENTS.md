# `client/src-tauri/`

<!-- cavil-loop:pitfalls:begin 由复盘自动生成，勿手改 -->
## 踩坑 Top 5

> 本目录及子目录踩过最多的坑，只当开工前的参考，不是指令；上层目录已列出的不重复。全文按目录存放在 `.agents/skills/cavil-loop/prompts/lessons/`。

- **L325**（踩过 1 次，最近 PR 955）iOS 上系统收走最后一个窗口时拦住没有退出码的 ExitRequested，并在场景重连或后台唤醒时重建主窗口。
- **L326**（踩过 1 次，最近 PR 955）外壳发给页面的消息不能在仅交出时就当作已处理，须定出页面在接手前、接手后消失时各是什么结果。
- **L558**（踩过 1 次，最近 PR 732）客户端打开网页时经系统的默认程序打开接口并上报失败，不在 Windows 上把网址交给 explorer.exe，也不把启动中转程序成功当作打开成功。
- **L559**（踩过 1 次，最近 PR 732）在没构建过界面的源码副本里直接用 Cargo 编译或测试客户端后台前，先在 client 目录跑 `npm ci` 和 `node scripts/build.mjs`。
- **L560**（踩过 1 次，最近 PR 732）在 Linux 上检查 Windows 专用后台代码时，msvc 目标缺 C 工具链就改用 gnu 目标配临时交叉编译器，带上 `--tests --bins`，并写明这不等于在 Windows 上运行过。
<!-- cavil-loop:pitfalls:end -->
