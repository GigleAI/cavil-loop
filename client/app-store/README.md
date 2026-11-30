# iPhone / iPad 版上架（#780）

iPhone / iPad 版和 Mac 包一样在维护者的 Mac 上签名、上传（`scripts/mac-release.sh`），之后的每一步由 `scripts/app-store.mjs` 按 GitHub Releases 上已经发出的版本推进：

| GitHub 上发出的 | App Store Connect 上 |
|---|---|
| 开发版 `client/vX.Y.Z-dev.N`（最高、完整、已公开的那个） | 构建 `X.Y.Z (N)` → 加进外部测试群组「公开链接」（没有就建一个、打开公开链接；每轮日志里写出链接）→ 提交测试版审核 → 通过后拿链接的人都能装 |
| 正式版 `client/vX.Y.Z`（最高、完整、已公开的那个） | 构建 `X.Y.Z (N)`（N = 这个提交在 main 上的提交数；同一个提交出过开发版就直接用那个构建）→ App Store 版本 `X.Y.Z`（审核通过后自动上架）→ 提交审核 |
| Apple 拒了（测试版审核、App Store 审核、构建无效），或构建被标成「只供内部测试」（外部测试和 App Store 都用不了） | 开一个 `pending/human` 的 issue「iPhone / iPad 版没过苹果审核（自动报告）」，以后每次被拒在下面补一条；理由只在 App Store Connect 里，接口读不到 |

**只给团队内部测试**（Mac 设置里 `IOS_TESTFLIGHT="internal"`，见第 8 步）：只出开发版，构建处理完后加进维护者建好的**内部**测试群组「内部验证」并写「测试内容」，别的都不做——不建外部群组、不开公开链接、不提交测试版审核；正式版既不上传也不建 App Store 版本、不提交审核。内部群组不用审核，所以「只供内部测试」的构建在这里不算问题；构建无效照样开 issue。群组找不到、同名的有两个、或同名的是外部群组时什么都不写，日志里写明原因（不会自己建）。

每一步只认识的状态词才动、读不到就不写，状态都在 GitHub 和 App Store Connect 上，Mac 本机不记任何东西（规则写在 `scripts/app-store.mjs` 开头）。没设 `IOS_*`，或设了却没写 `IOS_TESTFLIGHT` 时整段跳过，桌面包照旧。

- **版本号**：App Store 只收 `X.Y.Z`，开发版 `X.Y.Z-dev.N` 放进它要通向的正式版 `X.Y.Z` 那一组，构建号是 N；所以 iPhone 上的开发版显示的版本是 `X.Y.Z`，构建号区分是哪一个提交。App Store Connect 不收比同组已有构建号小的构建：这样的版本跳过并记一行日志。
- **出口合规**：`src-tauri/Info.ios.plist` 写了 `ITSAppUsesNonExemptEncryption = false`（App 只用系统的 HTTPS 连 GitHub，属豁免），否则每个构建上传后都卡在「缺少合规信息」。模拟器检查（`scripts/ios-sim-check.sh`）核对它真的进了 App 的 Info.plist。
- **图标**：iPhone / iPad 版用 `build/icon-ios.png`：和桌面图标同一张原图、同一个生成命令（`node scripts/icon.mjs build`），只是铺满 1024 画布、四角用边缘的橙色填满、不透明——iOS 自己给图标切圆角，App Store Connect 不收带透明的图标。上传前的核对和模拟器检查都确认图标编进了 App。
- **套装 ID**：iPhone / iPad 版是 `ai.gigle.cavil.client.ios`（维护者定的），写在 `src-tauri/tauri.ios.conf.json`，Tauri 只在出 iOS 包时把它盖到 `tauri.conf.json` 上；桌面版仍是 `dev.luosky.cavil-loop.client`（已装的桌面 App 的数据目录、钥匙串条目、Windows 通知都按它找）。后台刷新的任务名跟着它（`Info.ios.plist`，`test/unit/ios-plist.test.ts` 核对）；模拟器检查和 Mac 上传前的核对都确认出来的 App 用的是它。这个文件也是「这个提交能出 App Store 包」的标志：没有它的旧提交不出 iOS 包。
- **不在这里做的**：上架资料（名称、描述、截图、隐私问卷、年龄分级、审核联系人和测试账号）在 App Store Connect 里由维护者填一次，之后每个版本自动沿用；下面是要填的内容。

## 维护者做一次的设置

按顺序做；每一步写了看到什么算成功。

1. **注册 App 的标识**：developer.apple.com → Certificates, Identifiers & Profiles → Identifiers → ＋ → App IDs → App → Description 填 `Cavil Loop`，Bundle ID 选 Explicit、填 `ai.gigle.cavil.client.ios` → Continue → Register。列表里出现这个标识即成功。同一页右上角 Membership details 里的 Team ID（10 个字符）是下面的 `IOS_TEAM_ID`。
2. **在 App Store Connect 建 App**：appstoreconnect.apple.com → App → ＋ → 新建 App：平台 iOS，名称 `Cavil Loop`，主要语言 简体中文，套装 ID 选上一步那个，SKU 填 `cavil-loop-client`，用户访问权限 完全访问。建好后 App 信息页的「Apple ID」（一串数字）是 `IOS_APP_ID`。名称被别人占了会当场提示，那时换一个名称（例如 `Cavil Loop for GitHub`），其余不变。
3. **App Store Connect 接口密钥要有 App 管理（App Manager）角色**：用户和访问 → 集成 → App Store Connect API → 团队密钥。Mac 上现在给公证用的那把（`NOTARY_KEY_ID`）若是「开发者」角色，新建一把「App 管理」角色的，下载 `.p8`（只能下载一次），在 Mac 的设置文件里把 `NOTARY_KEY_FILE`、`NOTARY_KEY_ID` 换成新的（`NOTARY_ISSUER` 不变，文件 `chmod 600`）。设置文件里还没有 `NOTARY_*` 三行时，同样新建一把「App 管理」角色的，把 `NOTARY_KEY_FILE`（`.p8` 的路径）、`NOTARY_KEY_ID`（密钥 ID）、`NOTARY_ISSUER`（页面上方的 Issuer ID）写进设置文件——这也会打开 Mac 包的公证。公证和上传、提交审核都用这一把。
4. **Mac 上的 Apple Distribution 证书**：Xcode → Settings → Accounts → 选团队 → Manage Certificates → 左下 ＋ → Apple Distribution。列表里出现 Apple Distribution 即成功（证书只在这台 Mac 的钥匙串里）。
5. **审核用的 GitHub 测试账号**：另开一个 GitHub 账号（单独的邮箱），在它名下建一个演示仓库，放几个 issue、PR 和流程标签（`pending/agent`、`pending/human` 等），让审核员能看到收件箱、看板和详情，也能改标签、回复。这个账号的用户名、密码只填在 App Store Connect 里（下面第 6、7 步），不写进仓库、不贴进任何评论。
   - ⚠️ **GitHub 会拦审核员**：没开两步验证的账号在新设备上登录，GitHub 会往账号邮箱发验证码；开了两步验证则要验证码 App。审核员两样都拿不到时会因「无法登录」拒审。做法由维护者定，例如：测试账号开两步验证，在审核备注里附两三个一次性恢复码（审核备注只有苹果审核员看得到），用掉后再换。
6. **TestFlight**（第 9 步之前做：提交测试版审核时 Apple 要这些信息，缺了那一步会报错、下一轮再试）：App → TestFlight →「测试信息」填测试版 App 描述（用下面「描述」）、反馈邮箱、隐私政策网址；「测试版 App 审核信息」填联系人和第 5 步的账号密码（勾「需要登录」）。外部测试群组不用建：Mac 第一次推进开发版时自动建一个叫 `公开链接` 的外部群组并打开公开链接，链接写在 `mac-release.sh status` 的日志里（`TestFlight 公开链接：https://testflight.apple.com/join/…`）；已经手建了同名的外部群组就直接用它。内部测试群组（例如「内部验证」）不受影响，名字不要也叫 `公开链接`。
7. **App Store 上架资料**（第一个正式版之前做即可，开发版走 TestFlight 用不到；隐私政策网址要等本页所在的改动合进 `main` 才能打开）：照下面「上架资料」逐项填；App 隐私 → 数据收集 选「否，我们不从此 App 收集数据」；年龄分级问卷全部选「无」；价格 免费；「App 审核信息」填联系人、勾「需要登录」并填第 5 步的账号密码，备注照下面「审核备注」。截图：在 Linux 或 Mac 上跑 `cd client && CAVIL_STORE_SHOTS=1 npm run test:e2e -- store-screenshots`，生成在 `client/test-results/app-store/`：`iphone-*.png`（1320 × 2868）拖进 iPhone 6.9 英寸，`ipad-*.png`（2064 × 2752）拖进 iPad 13 英寸。
8. **Mac 上打开 iPhone / iPad 这一段**：在 `~/.config/cavil-mac-release/config` 里加三行（前两行的值来自第 1、2 步，第三行选方式）：

   ```bash
   IOS_TEAM_ID="27LTRF96FR"
   IOS_APP_ID="6840923300"
   IOS_TESTFLIGHT="internal"   # internal = 只进内部群组「内部验证」，不开公开链接、不提交任何审核；public = 上面两条线
   ```

   三行必须都在才会出 iPhone / iPad 包，先写哪行都行：没写 `IOS_TESTFLIGHT` 时这一段每轮跳过、日志写 `⏭ iPhone / iPad IOS_TESTFLIGHT not set …`，从不默认走公开方式；写成别的值整轮拒绝。Mac 上还是旧脚本时（LaunchAgent 跑的是它自己的一份拷贝，旧拷贝不认识这一行），它调用的主干上的新程序会因为没收到方式而拒绝运行，同样什么都不上传、不提交。
   `GITHUB_TOKEN_FILE` 那把细粒度令牌在 github.com → Settings → Developer settings → Fine-grained tokens 里给本仓库加上 **Issues: Read and write**（被拒时要开 issue）。然后在 Mac 上、仓库的 `client/` 里换上新版脚本：

   ```bash
   git pull && bash scripts/mac-release.sh install
   ```

   ⚠️ 已经设过 `IOS_TEAM_ID` / `IOS_APP_ID`、还没有 `IOS_TESTFLIGHT` 的 Mac：主干更新到有这一行的版本后，iPhone / iPad 这一段会暂停（旧脚本那一轮失败退出，新脚本那一轮跳过），直到写明 `internal` 或 `public` 并装上新脚本；桌面包不受影响。

   之后改设置不用重装，下一轮就按新设置走。要退回：删掉这三行（或只删 `IOS_TESTFLIGHT`），下一轮起这一段跳过，已经在 App Store Connect 上的不受影响。

9. **出第一个包**：和平常出开发版一样——GitHub → Actions → Client → Run workflow，分支选 `main`，勾 `publish`。Actions 测完交给 Mac，Mac 那一轮先出桌面包、发开发版，下一轮（10 分钟内）给这个开发版出 iPhone / iPad 包并上传；App Store Connect 处理完（十几分钟到一小时）后的那一轮建「公开链接」组、放进去、提交测试版审核。`bash scripts/mac-release.sh status` 里依次出现 `✅ ipa checked: ai.gigle.cavil.client.ios …`、`✅ iOS: … uploaded`、`已提交 TestFlight 测试版审核` 就是走通了；想先只出包不上传，可以先跑 `bash scripts/mac-release.sh ios-build origin/main`（最后一行 `✅ built and checked …, nothing uploaded`）。
   `IOS_TESTFLIGHT="internal"` 时最后一步换成 `构建 … 已加进 TestFlight 内部测试群组「内部验证」`，不会出现「公开链接」和「提交审核」。GitHub 上已经有一个带 iOS 设置的开发版时（`client/v0.5.4-dev.746` 及以后都带），不用再点 `publish`：设好第 8 步后的下一轮就给它出包。
   出错就把 `status` 的最后几行贴给 agent（日志里没有密钥）；同一个错误下一轮会再试一次。要关掉这一段：删掉那三行，下一轮起只出桌面包，已经在 App Store Connect 上的不受影响。

## 上架资料

| 项 | 简体中文 | English (U.S.) |
|---|---|---|
| 名称 | Cavil Loop | Cavil Loop |
| 副标题（≤ 30） | GitHub issue 与 PR 看板 | GitHub issues & PRs board |
| 类别 | 开发者工具 | Developer Tools |
| 支持网址 | https://github.com/GigleAI/cavil-loop/issues | 同左 |
| 营销网址 | https://github.com/GigleAI/cavil-loop | 同左 |
| 隐私政策网址 | https://github.com/GigleAI/cavil-loop/blob/main/docs/privacy.zh.md | https://github.com/GigleAI/cavil-loop/blob/main/docs/privacy.md |
| 关键词（≤ 100） | GitHub,issue,PR,看板,项目,迭代,代码审查,开发者 | GitHub,issues,pull request,kanban,project,iteration,code review,developer |
| 版权 | GigleAI | GigleAI |

**描述（简体中文）**

```text
Cavil Loop 把你的 GitHub 仓库和 GitHub Project 看板放进一个 App：issue 和关联的 PR 放在一起，按迭代、状态或里程碑分列，收件箱里列出等你处理的条目。

- 收件箱：等你回复、等你审查的 issue 和 PR，图标上的数字就是条数
- 看板和表格：多个仓库、多个 Project 合在一起看，iPad 上和电脑一样宽
- 详情：读讨论、回复、改标签和指派，长按卡片换列
- 依赖图：issue 之间的父子和阻塞关系，可以跨仓库
- 和 Mac、Windows 上的 Cavil Loop 是同一套界面

只和 GitHub 通信，不收集任何数据；登录凭据存在钥匙串里。
```

**Description (English)**

```text
Cavil Loop puts your GitHub repositories and GitHub Project boards into one app: each issue sits with its linked pull requests, items are split into columns by iteration, status or milestone, and the inbox lists what is waiting on you.

- Inbox: the issues and pull requests waiting for your reply or review; the icon shows how many
- Board and table: several repositories and Projects in one view, as wide as on a computer on iPad
- Details: read the discussion, reply, change labels and assignees, long-press a card to move it
- Dependency graph: parent and blocking relations between issues, across repositories too
- The same interface as Cavil Loop on Mac and Windows

It talks to GitHub only and collects no data; the sign-in stays in the keychain.
```

**审核备注（App Review Information → Notes）**

```text
Cavil Loop is a client for GitHub. Sign in with the GitHub account given above:
1. Tap 用 GitHub 登录 (Sign in with GitHub). The app shows a short code; tap 打开 GitHub 授权页 (open GitHub's authorization page).
2. On that page sign in to GitHub with the account above, enter the code and tap Authorize.
3. Back in the app, add the repository named in the account's profile under 设置 (Settings) → 数据来源 (Sources).
The interface is Chinese by default; Settings → 语言 · Language switches it to English.
The app talks to GitHub only and collects no data. It does not use encryption beyond the system's HTTPS.
```
