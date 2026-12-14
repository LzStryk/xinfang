# 发布到 GitHub

本文面向仓库维护者。仓库已经包含 MIT LICENSE、README、贡献指南、安全策略和 GitHub Actions；下面的命令不会由助手自动执行 commit/push。

> 当前状态：源码已推送到 <https://github.com/LzStryk/xinfang>，main 分支 CI 已通过，`v1.3.7` 草稿 Release 已生成（检查后手动发布）。

## 0. 先确认三件事

1. **许可证**：当前使用 MIT。开源后再改许可证需要所有贡献者同意，建议先确认。
2. **仓库地址**：当前占位是 `LzStryk/xinfang`。如 GitHub 用户名或仓库名不同，全仓库搜索替换 `LzStryk/xinfang`。
3. **不要提交**：`node_modules`、`apps/desktop/out`、`apps/desktop/release`、`apps/server/data`、`.env`、数据库、日志、测试用户数据。

## 1. 检查已暂存的文件

本仓库已完成 `git init -b main`、`git add .`、初始提交和推送。后续只需在改动后检查：

```powershell
cd path\to\xinfang
git status
```

检查 `git status` 中是否只包含源码、文档、配置和资源文件。`node_modules`、`release`、`out`、`*.zip`、`*.exe` 应被忽略。

新改动的提交流程：

```powershell
git add .
git commit -m "feat: ..."
git push
```

> 提交前可再运行一次密钥扫描（见第 4 节）。

## 2. 创建 GitHub 仓库

使用 GitHub CLI（需先安装并登录）：

```powershell
winget install --id GitHub.cli
gh auth login
gh repo create LzStryk/xinfang --public --source=. --remote=origin --push
```

或者先在 GitHub 网页创建空仓库，然后：

```powershell
git remote add origin https://github.com/LzStryk/xinfang.git
git push -u origin main
```

## 3. 仓库设置

建议在 GitHub 仓库 Settings 中开启：

- **Description**：`本地优先的异地情侣 Windows 桌面应用：聊天、文件、心情、一起看视频。`
- **Website**：可留空，或填 Releases 页面。
- **Topics**：`electron`、`react`、`typescript`、`windows`、`chat`、`lan`、`radmin`、`video-sync`、`couple`、`privacy`
- **Discussions**：开启，用于使用问题和展示。
- **Private vulnerability reporting**：开启，配合 `SECURITY.md`。
- **Dependabot alerts / security updates**：开启。
- **Actions**：允许运行 workflow。
- **Branch protection**（可选）：要求 CI 通过、禁止直接 push main。

## 4. 发布前的安全检查

```powershell
git status
git ls-files | Select-String -Pattern '\.env$|\.sqlite|\.log$|\.pem$|\.key$|node_modules|release/|out/'
```

再人工检查：

- 没有真实房间号、密码、token、IP、聊天记录、截图中的个人信息；
- 没有 `C:\Users\<你的用户名>\...`、`E:\path\to\xinfang` 等个人绝对路径；
- `.env.example` 只有占位值；
- `apps/server/src/index.test.ts` 只使用测试数据；
- 安装包/数据库/日志没有进入暂存区。

如果曾经提交过密钥，仅删除文件不够；需要轮换密钥并清理 Git 历史。

## 5. 触发 Release

```powershell
git tag v1.3.7
git push origin main --tags
```

`.github/workflows/release.yml` 会：

1. 在 Windows runner 安装依赖、Inno Setup；
2. `pnpm --filter @tongpin/desktop dist:win` 构建 `setup.exe` 和便携 ZIP；
3. 上传 workflow artifact；
4. 创建**草稿** Release。

到 GitHub Releases 检查附件、说明和版本号，再手动发布。安装包未签名，Release 说明中应明确提醒用户核对来源。

## 6. 后续维护

- 版本号同步：根目录、desktop、server、shared、安装器默认版本、公告页、CHANGELOG。
- 依赖更新：Dependabot PR；Electron 大版本升级需要单独验证原生模块和浏览器行为。
- 发布说明：使用 `CHANGELOG.md`，不要只写“修复 bug”。
- 收到安全报告：走私密 advisory，不要在公开 issue 讨论利用细节。

## 7. 可选增强

- 添加真实界面截图到 `docs/screenshots/`，并在 README 中引用；
- 购买代码签名证书，给安装包和 exe 签名；
- 增加自动更新（需先设计签名和回滚）；
- 添加英文 README（`README.en.md`）；
- 为视频同步/浏览器同步补充可重复的双实例测试脚本。
