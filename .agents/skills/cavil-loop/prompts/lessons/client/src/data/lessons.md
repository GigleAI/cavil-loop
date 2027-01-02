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

### L188
- 规则：用条件请求判断 GitHub 分页列表没变时，304 不带下一页链接，须另取条目总数等独立信号发现末页之后的新增，取不到就整读。
- 适用：client/src/data/ 里按页保存版本标记、据此决定是否整读的代码。
- 为什么：只复查已记下的页，整页之后新加的条目发现不了。
- 这样做是对的：检查时另查看板条目数，数目变了或读不到就整读，并用整页之后新增条目的用例验证。
- Seen 1×: #272 https://github.com/GigleAI/cavil-loop/pull/272 [client/src/data/]

### L242
- 规则：客户端合并同一条目的多份副本时，取决于其他条目状态的关联数据按实际读到它的时刻比新旧，不用条目自身的 updatedAt。
- 适用：client/src/data/ 里合并多来源快照或单条重读结果的代码。
- 为什么：阻塞者关闭时被阻塞 issue 的更新时间不变，排在前面的旧快照盖过了刚读到的新状态。
- 这样做是对的：返工后条目记录关系读取时刻；回归只关闭阻塞者，覆盖来源顺序与失败侧四种组合及单条重读。
- Seen 2×: #353 https://github.com/GigleAI/cavil-loop/pull/353#issuecomment-6765913461 [client/src/data/] · #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6791942730 [client/src/data/]

### L255
- 规则：让适应全图突破手动缩放下限时，把该下限作为视图状态固定保留，不随当前比例变化，并用放大再缩小、跨过原下限的连续操作测试。
- 适用：client/src/data/ 里计算画布适应比例与缩放夹取的代码。
- 为什么：先是固定下限裁掉超大图两端，改成以当前比例作下限后，放大一步就再也缩不回去。
- 这样做是对的：返工后同一超大图输入依次适应、放大、缩小回到原比例和平移量，越过 20% 再缩小也能回来，普通图仍停在 20%。
- Seen 1×: #367 https://github.com/GigleAI/cavil-loop/pull/367#issuecomment-6771946550 [client/src/data/]

### L263
- 规则：表格里增加依赖父行才成立的派生行时，以分组和仓库切片之后仍可见的父行为前提，并用跨仓库断链用例验证。
- 适用：client/src/data/ 里表格构建中补子项等派生行、且还有分组或仓库筛选的代码。
- 为什么：先补子孙再按仓库筛会删掉中间父项，孙项变成淡显的顶层行。
- 这样做是对的：每组摆好后只从可见行往下补，用甲→乙→甲用例和随机父子不变式验证，并断言随机用例确实产生了派生条目。
- Seen 1×: #371 https://github.com/GigleAI/cavil-loop/issues/368#issuecomment-6783145437 [client/src/data/]

### L271
- 规则：客户端提醒判断依赖其他条目或来源时，按全部持有快照重算，并排除仅由首次读全来源带来的变化。
- 适用：client/src/data/ 里按来源维护待提醒集合、且判断要看关联条目的代码。
- 为什么：只算本轮重读的来源会漏掉关联改派；不设首次读取基线会把历史内容当新通知。
- 这样做是对的：同时比较本轮全部结果、去掉首次读全来源后的结果和上轮结果，并按来源事件表逐行测通知与未读。
- Seen 1×: #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6791942730 [client/src/data/]

### L272
- 规则：客户端合并按读取时间取新的字段时，读取时间相同且取值冲突也要给出与来源顺序无关的结果。
- 适用：client/src/data/ 里合并多来源快照字段的代码。
- 为什么：同一轮并发读取的来源可能带同一时间，靠先遇到的副本兜底会让结果随来源顺序改变。
- 这样做是对的：同时间按未知优先、订阅取或、名单取并集合并，每行把来源顺序正反各测一遍。
- Seen 1×: #385 https://github.com/GigleAI/cavil-loop/issues/373#issuecomment-6792046366 [client/src/data/]

### L298
- 规则：把用户可配置的值拼进看板搜索条件时，用真实解析器读回，须得到全部预期条件且无被忽略项，否则不让点击。
- 适用：client/src/data/ 里由标签名等配置值生成搜索框内容的代码。
- 为什么：解析器会忽略不支持的条件（如以 < > 开头的值），结果放大成全部开着的条目，而计数仍是 1。
- 这样做是对的：读回核对后禁点并给出原因，用含无关开着条目的数据对拍计数、提醒和筛选结果。
- Seen 2×: #408 https://github.com/GigleAI/cavil-loop/pull/408#issuecomment-6814352820 [client/src/data/] · #476 https://github.com/GigleAI/cavil-loop/issues/468#issuecomment-6841217227 [client/src/data/]

### L362
- 规则：按配置里的标签名向 GitHub 用 `labels=` 参数查询时，名字含逗号就不能用该参数，改为分页读全候选后按完整名字筛。
- 适用：client/src/data/ 里按用户配置的标签名读取 GitHub issue 列表的代码。
- 为什么：服务端把 `a,b` 当成同时带两个标签，带完整标签的条目不会返回，读回后再过滤也找不回来。
- 这样做是对的：#481 返工后仅含逗号时整读已关闭条目，普通标签仍按参数查；用例正向断言带完整名字的旧条目读入、只分开带两段的不算。
- Seen 1×: #481 https://github.com/GigleAI/cavil-loop/pull/481#issuecomment-6842609412 [client/src/data/]

### L406
- 规则：把按变化读到的条目合进快照时，保持与整份读取相同的条目顺序，已计数但隐藏的归档、草稿条目有改动也按 id 读，对拍整份读取时不先排序。
- 适用：client/src/data/ 里增量读取与快照合并的代码。
- 为什么：改过的卡片被移到末尾，归档期间改动的条目恢复后可能一直不显示，排序后的对拍掩盖了顺序差异。
- 这样做是对的：按快照记录的看板条目顺序原位替换、新条目排末尾，补首条改动仍排第一、归档后改动再恢复两条用例。
- Seen 1×: #547 https://github.com/GigleAI/cavil-loop/pull/547#issuecomment-6889422914 [client/src/data/]

### L407
- 规则：凭 GitHub 更新时间跳过重读前，确认该版本已被上次读取读稳；看板条目与 issue 的时间分别取证，同秒、缺时间按未知处理并留回退读取。
- 适用：client/src/data/ 里判断条目有没有变化、决定是否重读的代码。
- 为什么：更新时间只到秒，且看板条目时间不一定跟随 issue 改动，单看时间相等或单一路径会漏读。
- 这样做是对的：看板与仓库两路一起找变化，刚改完就读到的条目下一轮再确认，缺时间的来源整个退回整份读取。
- Seen 2×: #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888602349 [client/src/data/] · #561 https://github.com/GigleAI/cavil-loop/pull/561#issuecomment-6916852817 [client/src/data/]

### L408
- 规则：同步额度保护覆盖同步发出的全部请求（含身份、计数、检查）并防止并发穿透；超时请求不得凭重查余额或账号共享的已用数认定已结清。
- 适用：client/src/data/ 里同步请求出口与额度判断代码。
- 为什么：只保护整读会漏掉计数等计点请求；并发、超时迟到扣费和其他程序的用量都会让余额判断失真。
- 这样做是对的：请求在统一出口一次一个放行，结果不明的按最坏花费预留，并用超时后延迟扣费、其他程序恰好花了同样多的用例验证。
- Seen 1×: #547 https://github.com/GigleAI/cavil-loop/issues/545#issuecomment-6888298833 [client/src/data/]
