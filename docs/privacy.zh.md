# Cavil Loop 隐私政策

> [English](privacy.md) · **中文**

本政策适用于 Cavil Loop 客户端在所有设备（iPhone、iPad、Mac、Windows）上的 App，以及它的各个发行渠道（App Store、TestFlight、GitHub Releases）。**App 不收集任何数据。** 它没有自己的账号体系，没有统计分析、广告和跟踪，也不向开发者发送任何内容。

## App 和谁通信

App 只和 GitHub 通信，用的是你登录的那个 GitHub 账号。它按你的操作读取、修改你加进来的 issue、PR 和 Project；GitHub 怎么处理这些内容，见 [GitHub 隐私声明](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement)。

<details><summary>细节：用到的 GitHub 地址，以及桌面端的一个例外</summary>

- 同步和修改走 `api.github.com` 和 `github.com`。图片也来自 GitHub 自己的地址：头像、讨论里的图片（GitHub 的附件地址和图片代理）、仓库里的文件。
- 在 Mac 和 Windows 电脑上，App 会去 GitHub Releases 查自己有没有新版本。iPhone 和 iPad 上的更新改由 App Store 或 TestFlight 提供。
- 在 Mac 和 Windows 电脑上，你可以选择经你自己的 Tailscale 网络把 App 连到你自己的机器（「远程 daemon」）。打开那个窗口之前不会向任何机器发送内容；任何时候都不会把 GitHub 凭据发给它们。iPhone 和 iPad 上没有这个功能。
- 在讨论里点开的链接交给系统浏览器打开（iPhone 和 iPad 上是 App 里弹出的系统浏览器页面），App 自己不访问这些地址。

</details>

## 留在你设备上的内容

登录凭据存在系统的凭据存储里（iPhone、iPad 和 Mac 上是钥匙串，Windows 上是 Windows 凭据管理器）。最近一次同步到的条目和你的视图设置存在 App 自己的目录里，离线时也能看。退出登录会删掉凭据和这份缓存；删除 App 会删掉其余内容。

<details><summary>细节：通知和图标上的数字</summary>

通知（「待我处理」）和 App 图标上的数字都在设备上根据从 GitHub 同步到的内容算出，不经过任何推送服务，相关内容不离开设备。

</details>

## 儿童

App 是给在 GitHub 上工作的人用的工具；GitHub 要求用户年满 13 岁。App 不面向儿童。

## 变更与联系

本政策的修改都写在这个文件里，修改历史在 GitHub 上可查。有问题请在 [GigleAI/cavil-loop](https://github.com/GigleAI/cavil-loop/issues) 开 issue。
