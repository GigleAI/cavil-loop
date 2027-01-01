# 目录经验：`client/scripts/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L335
- 规则：计算 GitHub 发版草稿已等待多久时不用 `created_at`（它是所在提交的时间），改用交接动作写入的附件上传完成时间，读不出按未知处理
- 适用：client/scripts/ 里读取 Release 时间做超时或已等时长判断的代码。
- 为什么：建在较早提交上的草稿刚交出就被报超时。
- 这样做是对的：两处计时共用一个函数，取两个 Windows 附件里最后传完的时间，缺文件按约定回退，并用提交早、上传晚的数据做用例。
- Seen 1×: #964 https://github.com/GigleAI/cavil-loop/pull/964 [client/scripts/]
