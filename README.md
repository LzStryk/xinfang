# 心房 · XinFang

<p align="center">
  <img src="apps/desktop/assets/branding/app-icon-512.png" width="112" alt="心房图标" />
</p>

<p align="center">
  异地恋的本地优先桌面小屋：聊天、文件、心情、一起看视频。<br />
  A local-first Windows desktop app for couples: chat, files, mood and watch-together.
</p>

<p align="center">
  <a href="https://github.com/LzStryk/xinfang/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/LzStryk/xinfang/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-yellow.svg" /></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6" />
  <img alt="Electron 33" src="https://img.shields.io/badge/Electron-33.4.11-47848F" />
</p>

**简体中文** · [English](README.en.md)

> 心房不是 Bilibili、Radmin VPN 或任何第三方平台的官方产品，也不隶属于它们。

## 它是什么

心房是一个面向两个人的 Windows 桌面应用。一台电脑运行房间服务，另一台可以通过**内置双人网络**（EasyTier，邀请码组网）、**Radmin VPN** 或同一局域网加入；不需要自己部署公网服务器、域名或 Docker。

- **内置双人网络**：点击「双人网络」生成/输入 `XF-` 邀请码即可组网；仍兼容 Radmin VPN、局域网和手动主机地址。
- **新 UI 主题**：V1.4.0 重做暖色主题、图标、主界面和控件样式。
- **聊天**：消息、图片、GIF、文件/文件夹拖入发送、SQLite 本地缓存、失败重试。
- **一起看**：应用内浏览器、双方导航同步、视频播放/暂停/进度同步、主导人随时切换、标签页切换冷却、共享弹幕。
- **表情**：聊天栏与弹幕共用自定义图片/GIF 表情库，支持从桌面/QQ/微信拖入、删除实时同步。
- **陪伴**：心情、头像裁剪、戳一戳、极简模式、托盘、开机启动、主题与字体设置。
- **本地优先**：文件走局域网 HTTP 流式传输；房间密码 bcrypt、token SHA-256、桌面端 `safeStorage`。

## 下载

前往 [GitHub Releases](https://github.com/LzStryk/xinfang/releases) 下载最新版：

| 文件 | 用途 |
|---|---|
| `XinFang-<version>-setup.exe` | 带桌面/开始菜单快捷方式的安装包 |
| `XinFang-<version>-portable-install.zip` | 不依赖系统 Temp 的便携安装包，解压后运行 `Install.cmd` |
| `XinFang-<version>-win-x64.zip` | 解压即用的独立文件夹版本 |

要求 Windows 10/11 x64。安装包目前**未做代码签名**，请只从本仓库 Releases 下载。

## 快速开始

1. 两台电脑打开心房，点击「双人网络」：一方创建并分享 `XF-` 邀请码，另一方输入加入。
2. 也可以继续使用 Radmin VPN 或同一局域网，按旧方式填写主机地址、端口、房间号和密码。
3. 在应用内浏览器打开同一个视频页面，任一方点击「同步」即可一起看。
4. 主导人可以随时切换；切换标签页有 900ms 冷却，只有当前活动标签参与同步。

详细网络配置、EasyTier 与防火墙说明见 [docs/NETWORK.md](docs/NETWORK.md)。

## 技术栈

- **桌面端**：Electron 33、React 18、electron-vite、WebContentsView
- **服务端**：Node.js、ws、better-sqlite3、bcryptjs
- **共享协议**：TypeScript + Zod
- **打包**：electron-builder、Inno Setup（NSIS 回退）

```mermaid
flowchart LR
  A[电脑 A：Electron + 房间服务 + SQLite] <-- 双人网络 / Radmin / LAN --> B[电脑 B：Electron 客户端]
  A --> W[应用内浏览器 / 视频页面]
  B --> W
```

## 目录结构

```text
apps/
  desktop/      Electron 主进程、React UI、应用内浏览器、弹幕
  server/       HTTP/WebSocket 房间服务、SQLite、集成测试
packages/
  shared/       共享 Zod schema 与协议类型
docs/           架构、开发、网络、发布文档
```

更多细节：

- [架构说明](docs/ARCHITECTURE.md)
- [本地开发](docs/DEVELOPMENT.md)
- [网络与双人网络](docs/NETWORK.md)
- [隐私说明](PRIVACY.md)
- [安全策略](SECURITY.md)

## 本地开发

要求 Windows x64、Node.js 20+、pnpm 9.15.4、Python 3.11、Visual Studio Build Tools 2022（C++ 桌面开发）。

```powershell
corepack enable
corepack prepare pnpm@9.15.4 --activate
pnpm install
pnpm dev
```

常用命令：

```powershell
pnpm build
pnpm --filter @tongpin/server test
pnpm dist:win
```

`better-sqlite3` 是原生模块；Node 测试与 Electron 打包使用不同 ABI，命令会自动重建。完整说明见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## 隐私与安全

- 没有项目自建云端、遥测或广告 SDK；聊天/文件只在同一房间的两台设备之间传输。
- 内置双人网络使用 EasyTier；首次组网可能需要从 GitHub 下载组件，EasyTier 的公共节点可能用于发现或中继。邀请码只分享给信任的人。
- 房间服务面向双人网络/Radmin/局域网，使用 HTTP/WebSocket，不是公网 hardened 服务。**不要把端口映射到公网。**
- 应用内浏览器不同步 Cookie、登录态、表单、密码、滚动位置或历史；第三方网站有自己的隐私政策。
- 用户数据默认位于 `%APPDATA%\同频`；卸载时保留，需手动删除。
- 安全问题请通过 GitHub Security Advisory 私下报告，不要公开可利用细节。

完整说明见 [PRIVACY.md](PRIVACY.md) 与 [SECURITY.md](SECURITY.md)。

## 已知限制

- 仅支持 Windows x64；需要主机保持运行。
- 默认只支持一个活动房间；房间服务适合两人、受信网络。
- 安装包未签名；没有自动更新通道。
- 应用内浏览器与视频同步依赖第三方页面结构，网站改版可能导致失效。
- 本项目尚未在大量真实双机/干净 Windows 环境中完成兼容性验收；欢迎提交测试结果。

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。当前版本 **1.4.0**。

## 贡献

欢迎 issue、PR、文档和双机测试反馈。开始前请阅读：

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- [docs/RELEASE.md](docs/RELEASE.md)
- 维护者：[发布到 GitHub](docs/GITHUB_SETUP.md)

请不要在 issue 中粘贴真实密码、token、房间号、IP、聊天记录或未脱敏日志。

## License

本项目代码以 [MIT License](LICENSE) 开源。第三方组件遵循各自许可证，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## Star

如果心房对你有帮助，欢迎点一个 Star；这不会改变项目的本地优先和隐私边界。
