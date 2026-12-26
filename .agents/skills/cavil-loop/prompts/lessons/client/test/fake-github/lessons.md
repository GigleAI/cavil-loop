# 目录经验：`client/test/fake-github/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L152
- 规则：假 GitHub 扣住读取答复时，在请求到达时就定格答复数据，不到放行时才序列化。
- 适用：client/test/fake-github/ 里用扣住、放行制造读写先后顺序的场景。
- 为什么：放行时才序列化会把扣住期间的写入混进旧读取，时序测试测不到真正的过时答复。
- 这样做是对的：扣住前先生成响应内容，Project 页读取等各类读取都走同一扣住入口。
- Seen 1×: #240 https://github.com/GigleAI/cavil-loop/pull/240 [client/test/fake-github/]
