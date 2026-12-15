# 安全策略

## 支持范围

当前维护 `1.3.x` 版本。更早版本请先升级再复现。

## 私下报告

请使用 GitHub 的 **Security → Report a vulnerability**（Security Advisory）私下报告，不要公开提交可利用细节、token、房间数据或用户文件。

报告中请包含：

- 受影响版本与 Windows 版本；
- 复现步骤和影响；
- 是否可远程触发；
- 建议的修复方向（可选）。

我们会在确认后尽快回复，并在修复发布后协调公开说明。

## 安全模型与已知边界

- 心房是**本地优先**应用，默认由一台电脑运行房间服务；客户端可通过内置双人网络（EasyTier）、Radmin VPN 或局域网连接。
- 内置双人网络会下载/启动 EasyTier 并请求 Windows 网卡权限；邀请码只分享给信任的人。EasyTier 的公共节点可能参与发现或中继。
- 房间服务使用 HTTP/WebSocket，**不是公网 hardened 服务**。不要把端口映射到公网，也不要在不可信网络中关闭防火墙限制。
- 房间 token 在服务端以 SHA-256 哈希保存；桌面端使用 Electron `safeStorage` 保存会话。房间密码使用 bcrypt 哈希。
- 应用内浏览器会加载第三方网站。第三方网站的隐私政策、Cookie、登录态和内容安全由对应网站负责；心房不会同步 Cookie、密码或表单。
- 安装包当前**未做代码签名**。请只从本仓库 Releases 下载，并自行核对来源。
- 不要把真实房间密码、token、聊天记录、个人 IP 或用户文件上传到 issue、日志或测试样例。

## 依赖漏洞

依赖漏洞请通过 Dependabot 或 Security Advisory 报告。维护者会评估升级影响；Electron/Chromium 的安全更新可能需要跟随上游版本。
