# 本地开发

## 前置条件

- Windows 10/11 x64
- Node.js 20+
- pnpm 9.15.4
- Python 3.11
- Visual Studio Build Tools 2022，勾选「使用 C++ 的桌面开发」（MSVC、Windows SDK）

`better-sqlite3` 是原生模块。安装依赖、运行测试和打包时会针对不同 ABI 重建：开发测试使用 Node ABI，Electron 运行和打包使用 Electron ABI。

## 安装

```powershell
corepack enable
corepack prepare pnpm@9.15.4 --activate
pnpm install
pnpm dev
```

pnpm 10 需要在 `pnpm-workspace.yaml` 的 `onlyBuiltDependencies` 中允许 `electron`、`better-sqlite3`、`esbuild` 的构建脚本；本仓库已配置。

## 常用命令

```powershell
pnpm build                       # 构建 shared/server/desktop
pnpm --filter @tongpin/server test
pnpm dev                         # Electron 开发模式
pnpm server:start                # 单独启动房间服务
pnpm dist:win                    # win-unpacked + setup.exe + portable zip
pnpm --filter @tongpin/desktop rebuild:native
```

## 原生模块故障

如果出现 `NODE_MODULE_VERSION` 不匹配或 `better-sqlite3` 加载失败：

```powershell
pnpm --filter @tongpin/desktop rebuild:native
```

仍失败时，确认 Python 3.11 和 VS 2022 C++ 工具链可被 `node-gyp` 找到。Electron 主进程日志位于 `%APPDATA%\同频\logs\tongpin-main.log`。

## 测试

- 服务端集成测试覆盖房间创建/加入、鉴权、消息幂等、文件 HTTP 流、解散和成员退出。
- 视频同步、应用内浏览器和双机网络需要在两台 Windows 实例上手动验证。
- 提 PR 前至少运行 `pnpm build` 和服务端测试，并说明手动验证步骤。

## 代码结构

见 [ARCHITECTURE.md](ARCHITECTURE.md)。
