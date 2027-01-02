# 目录经验：`docs/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L476
- 规则：按现状改写外部文档时，除搜 issue / PR 编号外，逐篇查首发版本、历史方案取舍等不带编号的演变叙述，并核对折叠区外是否只留核心句。
- 适用：docs/ 下外部用户文档及同批改写的 README 做整合或大幅改写时。
- 为什么：只扫编号发现不了版本史和取舍记录，功能细目摊在主文也不会让链接检查变红。
- 这样做是对的：删去首发版本注记和「看过的替代办法」，客户端一节主文收成两句、功能细目进折叠块。
- Seen 2×: #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056059394 [docs/] · #642 https://github.com/GigleAI/cavil-loop/pull/642#issuecomment-7059360223 [docs/]

### L477
- 规则：合入主干后、交付前，逐项核对客户端指南「正在开发中」清单里的 issue 是否仍开着，已合入的功能改写到对应章节。
- 适用：docs/client.md 与 docs/client.zh.md 的改写或合入主干时。
- 为什么：清单里的条目会在 PR 进行期间完成，文档继续把已上线功能写成开发中。
- 这样做是对的：移出已关闭的条目，中英两份同步把它的行为写进功能章节，只留仍开着的条目。
- Seen 1×: #629 https://github.com/GigleAI/cavil-loop/pull/629#issuecomment-7056722030 [docs/]
