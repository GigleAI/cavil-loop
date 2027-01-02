# 目录经验：`.github/workflows/`

由复盘程序维护，不进派工说明；编号与上层 `prompts/lessons.md` 共用，条目写法也相同。一条经验只在一份文件里，
放在踩过它的所有目录的共同上层。次数靠前的几条由程序显示在对应目录的 `AGENTS.md` 里。

## 目录经验

### L78
- 规则：给会被别的流程调用的流程文件新增或修改带 `permissions` 的任务时，在同一提交里核对每个调用方任务授予的权限盖住被调流程全部任务声明的权限（包括在该调用下会被跳过的任务），并跑 `bash tests/workflow-call-permissions.test.sh`。
- 适用：.github/workflows/ 里互相调用的流程文件。
- 为什么：PR #686 查明，客户端流程新增「每晚失败开 issue」任务后要写 issue、读运行记录，每周发版流程调用它时只给了写代码库内容的权限，GitHub 整个拒绝启动发版流程（两次定时运行启动失败、零任务），因此也不会自动开失败 issue，当周正式版缺失靠维护者追问才发现。引入缺口的改动不在 PR #686（其正文称来自此前合并的客户端每晚开发版），本次记的是问题在该 PR 被查明并修复。
- 这样做是对的：PR #686 修一处的同时加了扫全部流程调用的守卫，守卫读真实流程文件；worker 自报守卫在修改前文件上报出 2 处缺口（复审未跑负对照），修改后 154 次比较通过并经复审复跑一致；本地无法验证的真实启动检查登记为合并后待办，复审也写明不能把通过当作已发版（https://github.com/GigleAI/cavil-loop/pull/686#issuecomment-7102410884）。
- Seen 1×: #686 https://github.com/GigleAI/cavil-loop/pull/686 [.github/workflows/]

### L437
- 规则：新增或改动在 Windows 机器上运行的任务时，用稀疏检出只取构建和测试实际要读的目录，并在真实 Windows 任务里验证。
- 适用：.github/workflows/ 里跑在 Windows 上、需要检出本仓库的任务。
- 为什么：仓库里有文件名含 `\x2d` 的 systemd 单元文件，Windows 机器整仓检出失败。
- 这样做是对的：#581 的 Windows 打包任务只稀疏检出客户端目录和后端测试要读的几个目录。
- Seen 1×: #581 https://github.com/GigleAI/cavil-loop/pull/581 [.github/workflows/]

### L480
- 规则：手动触发的发布限定主干时，先校验所在 ref 是主干，再做按标签识别正式版等其他判断，并用分支和正式版标签各测一次拒绝。
- 适用：.github/workflows/ 里带 workflow_dispatch 发布开关且会按 ref 决定签名或发布的流程。
- 为什么：手动触发可以选标签，主干校验只在非正式版分支里做时，会在标签上进入正式签名。
- 这样做是对的：构建模式第一步就拒绝非主干的手动发布且不输出任何决定，推送标签的正式版路径保持通过。
- Seen 1×: #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7057257339 [.github/workflows/]

### L481
- 规则：汇总检查任务依赖前置判定任务时，只有前置成功且明确判定无需测试才跳过；前置失败时汇总任务必须运行并变红。
- 适用：.github/workflows/ 里给必需检查的总判定新增 needs 或 if 条件时。
- 为什么：前置任务在给出输出前失败，子任务缺失，总判定变成跳过而不是失败。
- 这样做是对的：覆盖前置失败、明确无改动、子任务全过、任一子任务失败四种情况。
- Seen 1×: #630 https://github.com/GigleAI/cavil-loop/pull/630#issuecomment-7057257339 [.github/workflows/]

### L540
- 规则：改并发组或发版排队时，按全部触发来源和打包完成先后推演谁顶替等待者、谁占着名额等谁，占着并发名额的任务不等仍需该名额的运行。
- 适用：.github/workflows/ 里多个触发来源共用发布步骤或 concurrency 组时。
- 为什么：排队方案接连出现合入顶掉等待中的每晚运行、发布任务互等、旧构建晚到顶掉新版三个反例。
- 这样做是对的：合入推送与每晚各用一个不取消在跑任务的运行队列，发布步骤单写且写前重读，用工作流自己的队列名和取消设置推演全部完成先后。
- Seen 1×: #673 https://github.com/GigleAI/cavil-loop/issues/665#issuecomment-7074623407 [.github/workflows/]

### L587
- 规则：新增或改动会被别的机器或流程推送的标签命名时，核对工作流 push.tags 过滤是否匹配到它，不该启动的显式排除，并对真实工作流文件按 GitHub 过滤规则断言该排除的不触发、正式版仍触发。
- 适用：.github/workflows/ 里按标签通配启动、而发布端还会推送其他形式标签的流程。
- 为什么：开发版标签匹配到正式版的通配过滤，每次发开发版都多出一次第一步就失败的运行。
- 这样做是对的：在标签过滤里加开发版排除项，发版测试读真实工作流文件，断言开发版标签不启动、正式版标签启动。
- Seen 1×: #788 https://github.com/GigleAI/cavil-loop/issues/776#issuecomment-7248939817 [.github/workflows/]
