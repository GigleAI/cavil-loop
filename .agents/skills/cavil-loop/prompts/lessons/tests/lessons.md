# 目录经验：`tests/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L83
- 规则：给 daemon 新增默认开启、且会在派工时多读 GitHub 的配置开关时，同一提交在 tests/ 下所有「与改动前对拍」的测试配置里把它写成空值（照已有默认开开关的做法），并本机实跑这些对拍测试，不只跑 `bash tests/run.sh --quick`。
- 适用：tests/ 里按 GitHub 调用序列与改动前版本逐条对拍的测试。
- 为什么：PR #701 的新开关默认开，每次派工多出的条目、权限读取混进 ci-failure-report、concurrent-work、heavy-test、poll-runlog、stuck-worker 的调用对拍；本机快速检查全过，所交提交的 CI 却有 6 个分片失败（其中 4 个来自这类对拍），被复审打回。
- 这样做是对的：PR #701 返工后五处照已有做法把新开关置空，五个对拍各自实跑通过；默认开启的行为仍由独立的真实派工测试覆盖，没有靠删断言绕过。
- Seen 1×: #701 https://github.com/GigleAI/cavil-loop/pull/701#issuecomment-7153252813 [tests/]

### L90
- 规则：测试里的假进程用 `read -t` 限时逐行读输入时，超时读到的半行要缓存并与下次读到的内容拼接，读到完整行才写出；验证时构造一行跨过时限分两段送入。
- 适用：tests/ 下用 shell 假 agent 接收 daemon 输入的测试。
- 为什么：PR #900 查明，卡住检测测试的假 agent 在一行读到一半时超时会丢掉前半行，催促标记可能丢失；问题不是该 PR 引入的，旧 CI 红灯是否仅由此造成属于推断。
- 这样做是对的：PR #900 只改测试接收端，不放宽断言、不加重试，复审用拆行输入对拍新旧读法（https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7938686606）。
- Seen 1×: #900 https://github.com/GigleAI/cavil-loop/pull/900#issuecomment-7938505597 [tests/]
