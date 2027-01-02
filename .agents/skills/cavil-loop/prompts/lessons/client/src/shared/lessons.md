# 目录经验：`client/src/shared/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L168
- 规则：按应答时间划定查证边界时，单独处理从未收到应答的步骤（如重启后由等待改为不确定），用请求发出时间作边界，不伪造应答。
- 适用：client/src/shared/ 里凭重读结果把不确定步骤改为成功的判断。
- 为什么：边界取不到应答时间就直接返回，已经关闭或合并的条目重启后永远查不实、一直锁住。
- 这样做是对的：补「重启后成功读取即自动结清且保留未发评论」的关闭、合并与未落地用例。
- Seen 1×: #255 https://github.com/GigleAI/cavil-loop/pull/255#issuecomment-6710029850 [client/src/shared/]

### L214
- 规则：给客户端视图设置加默认值时，核对加来源导入网页视图是否会覆盖它（含网页视图没写该项的情况），用新装后立刻导入的用例验证。
- 适用：client/src/shared/ 里视图设置默认值与网页视图导入。
- 为什么：网页视图没写筛选时导入结果为空，新装后第一次加来源就会清掉默认条件。
- 这样做是对的：导入时仅当当前文字等于默认文字才保留，控制层用例走新装、导入空筛选、重启的完整路径。
- Seen 2×: #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737233740 [client/src/shared/] · #500 https://github.com/GigleAI/cavil-loop/issues/464#issuecomment-6841295767 [client/src/shared/]

### L306
- 规则：按已授予权限推断读取失败原因时，带上本次读的资源种类（仓库、Project、组织名单），只对需要该权限的读取判缺权限。
- 适用：client/src/shared/ 里把 GitHub 读取失败分类成原因和操作按钮的代码。
- 为什么：不存在的仓库返回 404，被说成缺 Project 权限并引导重新登录。
- 这样做是对的：同一份 404 与已授予权限分别进入仓库、Project、组织名单读取，只有 Project 判缺权限。
- Seen 1×: #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 [client/src/shared/]

### L348
- 规则：客户端写 daemon 会消费的等待类流程标签前，按 daemon 的阻挡标签全集决定能否操作，其余状态置灰并写明是哪个标签，默认集合与配置模板对拍。
- 适用：client/src/shared/ 里决定条目能否进入某个流程状态、并据此翻标签的规则。
- 为什么：首版方案只摘等人和派工两个标签，挂着复审等标签的条目会显示登记成功，daemon 却直接跳过、永远不恢复。
- 这样做是对的：只允许等人处理、已在等待或无流程标签的条目登记，其他流程标签按设置匹配后置灰，自定义名字的限制写明。
- Seen 1×: #441 https://github.com/GigleAI/cavil-loop/issues/434#issuecomment-6819668983 [client/src/shared/]

### L502
- 规则：给顶栏计数默认表某一行加默认行为时，手动添加、编号随机的同义行也按它数什么来判断，不只按行编号匹配。
- 适用：client/src/shared/ 里顶栏计数默认表与按行给默认值的代码。
- 为什么：默认折叠只认默认行编号，旧自定义表里手动补的「稍后处理」行大于 0 时一直摊在顶栏。
- 这样做是对的：按搜索框解析器读出条件只筛暂缓标签的行也默认折叠，亲手选过的照选，已保存的表不回写。
- Seen 1×: #645 https://github.com/GigleAI/cavil-loop/pull/645 [client/src/shared/]

### L503
- 规则：按暂缓等可按仓库改名的标签判断计数行含义时，只看勾选来源里各仓库实际用的标签，含 Project 时写明范围未知的回退。
- 适用：client/src/shared/ 里凭标签名决定计数行显示方式的代码。
- 为什么：方案先后误收同名普通标签、被未勾选仓库干扰、漏掉只勾改名仓库，连续三轮打回。
- 这样做是对的：用两个真实仓库来源走只勾改名仓库、加入同名普通标签仓库、再移除三步，核对计数、折叠位置和点击结果。
- Seen 1×: #645 https://github.com/GigleAI/cavil-loop/issues/643#issuecomment-7068956226 [client/src/shared/]
