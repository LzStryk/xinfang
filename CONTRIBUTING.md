# 贡献指南

感谢你愿意一起完善心房。

## 开始之前

- 使用 Node.js 20+、pnpm 9.15.4、Windows 10/11 x64。
- 先在 issue 中说明你要解决的问题，避免重复工作。小型修复可以直接提 PR。
- 不要提交 token、房间密码、聊天记录、用户数据、个人绝对路径、构建产物或任何密钥。
- 安全问题不要公开提 issue，请按 [SECURITY.md](SECURITY.md) 私下报告。

## 本地开发

```powershell
corepack enable
corepack prepare pnpm@9.15.4 --activate
pnpm install
pnpm dev
```

首次安装和原生模块重建需要 Python 3.11 与 Visual Studio Build Tools 2022 的 C++ 桌面开发工作负载。更多说明见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## 提交前验证

```powershell
pnpm build
pnpm --filter @tongpin/server test
```

涉及界面的改动，请附截图或录屏，并说明测试的窗口尺寸、缩放比例和主题。

## 代码约定

- TypeScript 严格模式；优先保持现有模块边界，不要把所有逻辑堆进主进程单一文件。
- 共享协议改动要同时更新 `packages/shared`、服务端和桌面端。
- 新增用户可见文案使用简体中文；代码标识符和日志保持英文。
- 不要引入远程埋点、遥测或默认上传用户数据的功能。
- 涉及网络、文件、浏览器和权限的改动，请在 PR 中说明威胁模型。

## PR 要求

- 一个 PR 只做一件事，说明动机、实现和测试方式。
- 关联相关 issue。
- 不修改无关文件；不提交 `node_modules`、`release`、`out`、数据库或日志。
- 提交信息建议使用 `feat:`、`fix:`、`docs:`、`chore:` 等前缀。

## 行为准则

参与本项目即表示同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
