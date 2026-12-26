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
- Seen 1×: #306 https://github.com/GigleAI/cavil-loop/issues/298#issuecomment-6737233740 [client/src/shared/]

### L306
- 规则：按已授予权限推断读取失败原因时，带上本次读的资源种类（仓库、Project、组织名单），只对需要该权限的读取判缺权限。
- 适用：client/src/shared/ 里把 GitHub 读取失败分类成原因和操作按钮的代码。
- 为什么：不存在的仓库返回 404，被说成缺 Project 权限并引导重新登录。
- 这样做是对的：同一份 404 与已授予权限分别进入仓库、Project、组织名单读取，只有 Project 判缺权限。
- Seen 1×: #414 https://github.com/GigleAI/cavil-loop/pull/414#issuecomment-6815425429 [client/src/shared/]
