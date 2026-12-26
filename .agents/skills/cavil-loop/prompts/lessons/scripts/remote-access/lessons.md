# 目录经验：`scripts/remote-access/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L290
- 规则：签名请求的防重放记录须跨服务重启有效，不能只存内存或只比较客户端时间与服务启动时间。
- 适用：scripts/remote-access/ 里远程服务的请求验签与去重。
- 为什么：客户端时钟快但在允许误差内时，重启后原样重发的请求被再次执行。
- 这样做是对的：处理前先把已用请求落盘，记录读不懂或写不进时不执行；用重启前后重放加新请求成功的用例验证。
- Seen 1×: #400 https://github.com/GigleAI/cavil-loop/pull/400#issuecomment-6813119313 [scripts/remote-access/]
