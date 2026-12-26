# 目录经验：`client/src/data/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L178
- 规则：不用 GitHub 看板字段值的 creator 或 updatedAt 推断最后一次是谁改的；没有可靠的修改来源时，非空且非目标值不自动覆盖，提示当前值交人决定。
- 适用：client/src/data/ 里读取看板字段值并决定是否覆盖写入的代码。
- 为什么：接口说明里 creator 是最早创建该值的一方，updatedAt 不带修改人；方案曾据此认定自动化默认值。
- 这样做是对的：同一个判断函数只看当前值与目标值：空则写、相等即完成、其他交人；人点按钮时先重读，值与提示一致才写。
- Seen 1×: #263 https://github.com/GigleAI/cavil-loop/issues/258#issuecomment-6714407334 [client/src/data/]
