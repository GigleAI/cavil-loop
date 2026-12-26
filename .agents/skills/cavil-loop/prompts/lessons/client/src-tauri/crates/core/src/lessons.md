# 目录经验：`client/src-tauri/crates/core/src/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L227
- 规则：代跑 daemon 的 setup.sh 接入目录时，以它实际沿用的项目配置里的仓库和 agent 为操作对象，执行前核对，执行后按目录与仓库一起读回。
- 适用：客户端后台里调用 setup.sh 接入目录、或凭状态脚本结果判定「已接上」的代码。
- 为什么：setup.sh 原样保留旧配置；只核对 origin 和目录时，会把另一个仓库登记并报成功。
- 这样做是对的：返工后经状态脚本读旧配置，仓库不一致或读不出即拒绝；用 origin 正确、配置指向别处的目录断言零登记、零调度器调用，并配配置一致的成功对照。
- Seen 1×: #319 https://github.com/GigleAI/cavil-loop/pull/319#issuecomment-6743432657 [client/src-tauri/crates/core/src/]
