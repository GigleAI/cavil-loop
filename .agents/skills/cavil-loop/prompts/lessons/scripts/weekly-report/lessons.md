# 目录经验：`scripts/weekly-report/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L146
- 规则：脚本启动前环境已预载主项目配置时，读另一个项目配置前先按名字清掉项目专属变量，不靠启动时的环境快照或子 shell 隔离。
- 适用：scripts/weekly-report/ 里在一次运行中先后加载多个项目配置的脚本。
- 为什么：定时服务用 EnvironmentFile 先导入主项目配置，附加项目省略的凭据、切换周等沿用了主项目值且任务仍退出 0。
- 这样做是对的：先导出主项目配置再跑真实入口，附加项目省略字段，逐项断言凭据、仓库名、机器人名单、切换周与目录规则不继承。
- Seen 1×: #235 https://github.com/GigleAI/cavil-loop/pull/235#issuecomment-6704126448 [scripts/weekly-report/]

### L191
- 规则：出 PDF 时把图表嵌进 shadow root 这类独立样式作用域，@font-face 声明要放在页面顶层，并用 pdffonts 核对实际字体。
- 适用：scripts/weekly-report/ 里把矢量图表嵌进报告页面再打印成 PDF 的代码。
- 为什么：写在独立作用域里的字体声明浏览器不认，会退成默认字体。
- 这样做是对的：#274 把字体声明提到页面顶层、图表样式留在作用域内，真实浏览器出 PDF 后核对到两种设计字体。
- Seen 1×: #274 https://github.com/GigleAI/cavil-loop/issues/273#issuecomment-6729482455 [scripts/weekly-report/]
