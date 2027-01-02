# 目录经验：`client/src/renderer/public/diagram/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L544
- 规则：把流程图生成的 SVG 作为 data: 图片显示时，关掉嵌 HTML 的标签写法、改用纯 SVG 文字，并在真实浏览器里断言图片已加载且有尺寸。
- 适用：client/src/renderer/ 下画图框生成 SVG、再交给讨论区按图片显示的代码。
- 为什么：同一份 SVG 用嵌 HTML 标签的默认写法时，在 Chromium 里作为图片会加载失败。
- 这样做是对的：画图脚本用纯 SVG 文字标签，界面测试断言图片真加载、有尺寸（WebKit 未验证）。
- Seen 1×: #681 https://github.com/GigleAI/cavil-loop/pull/681 [client/src/renderer/public/diagram/]
