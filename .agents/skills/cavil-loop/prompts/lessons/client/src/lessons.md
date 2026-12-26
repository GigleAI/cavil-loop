# 目录经验：`client/src/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L167
- 规则：客户端详情面板每次打开都是新实例，进行中状态、草稿是否用掉和发送结果要记在控制层的操作记录上，不靠面板局部状态或「面板还开着」才回写。
- 适用：client/src/renderer/ 与 client/src/app/ 里提交后可关掉面板的写操作。
- 为什么：发回复途中收起面板，成功后旧草稿仍可再发，GitHub 上出现两条相同评论。
- 这样做是对的：发回复时带上来源操作，由控制层记结果；窗口用例在发送途中收起面板再重开，断言不再提供放进回复框且评论只有一条。
- Seen 1×: #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710029850 [client/src/renderer/ · client/src/app/]

### L170
- 规则：判断派工标签是否加上只认本次新增的标签事件，不按条目当前有没有该标签来判成功、失败或补加。
- 适用：client/src/data/ 与 client/src/shared/ 里对交给 agent、托管结果的查证和补做。
- 为什么：派工标签会被 daemon 接手后摘掉，按缺失补加会让同一条重复派工。
- 这样做是对的：用例让派工请求落地但应答丢失、daemon 摘标签且事件读取失败，断言各入口都发不出第二次派工。
- Seen 1×: #255 https://github.com/GigleAI/cavil-loop/issues/250#issuecomment-6708496768 [client/src/data/ · client/src/shared/]
