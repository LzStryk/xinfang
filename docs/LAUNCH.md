# 500 个真实 Star 的发布计划

> 目标不是“把数字刷上去”，而是让 500 个真正用得上心房的人看到、试用并愿意点 Star。

## 先说清楚

买号、机器人、互刷、Star 交换都属于平台虚假互动。GitHub 会清星、降低仓库权重，严重时会限制账号或组织；这类增长不会带来用户，也不会带来贡献者。这个仓库不采用这些方式。

真实 500 Star 的现实路径：

```text
8,000–15,000 次精准曝光
        × 3%–8% 的“打开仓库 → Star”转化
        = 240–1,200 Star
```

所以重点不是“求 Star”，而是把**一个具体的人、一个具体场景**打透：异地恋、Windows、本地优先、一起看视频。

## 当前已具备

- 公开仓库、MIT License、CI 全绿
- Windows 安装包 + 便携包 + SHA-256 草稿 Release
- 中文 README + 英文 README
- 架构、开发、网络、隐私、安全、贡献文档
- Issue/PR 模板、Discussions、私密漏洞报告
- 社交预览图：`docs/social-preview.png`
- 可复现的 Release workflow

## 发布前必须补的 5 样东西

1. **真实截图**：主聊天、极简心情、一起看视频、弹幕/表情，至少 3 张，全部脱敏。
2. **15–30 秒 GIF/视频**：展示“两台电脑打开同一个视频 → 一边暂停，另一边同步暂停”。
3. **一句话价值主张**：
   “不经过云端、两个人在 Windows 上聊天、传文件、一起看视频。”
4. **公开 Release**：把 `v1.4.0` 草稿 Release 发布，README 的下载链接才能用。
5. **一个明确的试用路径**：下载 → 双人网络/Radmin 组网 → 创建/加入房间 → 打开同一个视频。控制在 5 步内。

## 30 天节奏

### 第 1 周：把仓库变成可传播的落地页

- [ ] 发布 `v1.4.0` Release
- [ ] 补齐脱敏截图和 GIF
- [ ] 在 README 首屏放截图/演示视频
- [ ] 上传 GitHub Social Preview（Settings → Social preview）
- [ ] 创建 5 个 `good first issue`：截图、英文校对、Windows 测试矩阵、视频同步测试、可访问性
- [ ] 在 Discussions 发“Show your setup / 你的异地恋使用场景”
- [ ] 给仓库加 Topics：`long-distance`、`watch-together`、`local-first`、`privacy`、`self-hosted`

### 第 2 周：中文社区首发

按“场景故事”而不是“求 Star”发：

| 渠道 | 角度 | 注意 |
|---|---|---|
| V2EX 分享创造 | “我做了一个不经过云端的异地恋聊天 + 一起看视频工具” | 先看版规，正文给试用路径 |
| 少数派 | 本地优先、隐私、双人网络/Radmin 组网 | 投稿/Matrix，配截图 |
| 即刻 | 异地恋/情侣日常，短文案 | 不要只贴链接 |
| 小红书 | “异地恋一起看电影不卡”的体验 | 配 3–6 张脱敏图 |
| B 站 | 2 分钟演示：两台电脑同步暂停/播放 | 标题写清 Windows/免费/开源 |
| 知乎 | “异地恋有哪些提升陪伴感的方式？” | 先回答问题，再提项目 |

### 第 3 周：英文社区与列表

| 渠道 | 角度 | 注意 |
|---|---|---|
| Reddit r/SideProject | “I built a local-first watch-together app for couples” | 遵守 self-promo 规则 |
| Reddit r/electronjs | 技术实现：WebContentsView + 视频同步状态机 | 讲技术，不硬广 |
| Reddit r/opensource | 开源、MIT、欢迎贡献 | 说明限制 |
| Hacker News Show HN | “Show HN: Local-first desktop app for couples to watch videos together” | 工作日早上，准备答疑 |
| Product Hunt | 本地优先情侣桌面应用 | 需要官网/截图/演示 |
| Awesome Electron / Awesome Self-hosted / Awesome Privacy | 提交 PR | 先读贡献规则，按格式加一行 |

### 第 4 周：转化与迭代

- 汇总 issue、Discussions、下载量和 Star 来源。
- 发布 `v1.3.8`：优先修最多人遇到的问题。
- 把用户故事（征得同意、脱敏）写进 README。
- 给早期贡献者 `Contributors` 区/README 致谢。
- 对每个渠道复盘：曝光 → 点击 → Star 的转化率。

## 文案模板

### V2EX / 即刻

```text
我做了一个不经过云端的异地恋小工具：心房。

两个人点「双人网络」生成邀请码，或继续用 Radmin VPN/局域网连起来，就能：
- 聊天、传文件/文件夹
- 看心情、戳一戳
- 在应用内浏览器打开同一个视频，暂停/播放/进度同步
- 共享弹幕和自定义表情

Windows 桌面端，Electron + React，MIT 开源。
不需要公网服务器，聊天和文件不上第三方云。

项目：https://github.com/LzStryk/xinfang
Release：https://github.com/LzStryk/xinfang/releases

更想听你们的真实使用场景：你们异地时最想一起做什么？
```

### Reddit / Show HN

```text
Show HN: XinFang – a local-first Windows app for couples to chat and watch videos together

My partner and I are long-distance. Existing watch-together tools either require an account/cloud or are browser-only, so I built a small Electron app:

- built-in two-person network (EasyTier invite code), plus Radmin VPN/LAN/manual host support
- chat, files, mood, poke
- in-app browser with play/pause/progress sync, leader switching, shared danmaku
- no project cloud, no telemetry; files stay on the LAN

Windows 10/11 x64, MIT. It is still early; I would especially appreciate feedback on the video-sync edge cases and the onboarding flow.

Repo: https://github.com/LzStryk/xinfang
```

### 给 Awesome List 的 PR 描述

```text
Add XinFang, a local-first Windows desktop app for couples to chat, share files and watch videos together. MIT licensed, Electron + React, no cloud dependency.
```

## 不要做的事

- 不要买 Star、用机器人、开小号、互刷、Star 换 Star。
- 不要在无关群里连发链接；不要私信骚扰 maintainer。
- 不要把“点 Star”作为使用前提；先让人愿意用。
- 不要在 issue/PR 中要求对方 Star。
- 不要把真实聊天记录、房间号、IP、token 放进截图。

## 衡量指标

每周记录：

- GitHub Traffic：Views / Unique visitors / Clones
- Release 下载量
- Star 增量与来源渠道
- Issue/Discussion 数量与响应时间
- 从“打开仓库”到“Star”的转化率

如果某个渠道曝光高但 Star 低，优先改 README 首屏、截图和安装路径，而不是继续加渠道。

## 相关文件

- [README.md](../README.md)
- [README.en.md](../README.en.md)
- [docs/GITHUB_SETUP.md](GITHUB_SETUP.md)
- [docs/RELEASE.md](RELEASE.md)
- [docs/screenshots/README.md](screenshots/README.md)
