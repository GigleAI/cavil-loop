# 目录经验：跨目录或没写目录的

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L223
- 规则：打标签或建发布页前读远端标签，核对它存在且仍指向受测提交，不认本地残留引用；`gh release create` 带 `--verify-tag`。
- 适用：.github/workflows/ 与 scripts/ 里补建发布页、按既有标签发版的代码。
- 为什么：普通 fetch 不清掉远端已删的本地标签；远端缺标签时 `gh release create` 默认从默认分支新建，可能发出未经门禁的提交。
- 这样做是对的：在真实裸远端于签出后删除或挪动标签，断言步骤失败、零页面、远端未被重建，并配标签未变时补页成功的对照。
- Seen 1×: #316 https://github.com/GigleAI/cavil-loop/pull/316#issuecomment-6739657485 [.github/workflows/ · scripts/]

### L226
- 规则：改客户端测试会真实执行的 daemon 脚本或假调度器夹具时，本机在 client 目录跑 `npm test`，不以客户端 CI 未触发当作通过。
- 适用：scripts/ 下状态、断开、换新等被客户端调用的脚本，以及 tests/fixtures/install-fakes.sh。
- 为什么：客户端测试的触发条件只看 client/，只改脚本的 PR 要到每周定时运行才会发现联动回归。
- Seen 1×: #318 https://github.com/GigleAI/cavil-loop/pull/318 [scripts/ · tests/]

### L329
- 规则：给派工说明加例外或覆盖规则时，在拼装成品里找出所有要求相反动作的步骤和声明以本段为准的后置段落，逐处注明优先级
- 适用：prompts/ 的派工、复审说明，以及 scripts/ 里拼接项目附加要求的代码
- 为什么：首版方案只在公共段写例外，后置的项目附加要求和修 bug 步骤仍给出相反指令，方案复审打回
- 这样做是对的：优先级表只留一份，附加要求开头与开发、复审步骤引用它，并用带项目附加要求的各入口成品核对
- Seen 1×: #958 https://github.com/GigleAI/cavil-loop/issues/956#issuecomment-8205344103 [prompts/ · scripts/]
