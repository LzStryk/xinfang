# 发布流程

## 版本号

- `package.json`、`apps/desktop/package.json`、`apps/server/package.json`、`packages/shared/package.json` 保持一致。
- 安装器默认版本在 `apps/desktop/installer/inno.iss` 和 `installer.nsi` 中。
- 更新 `CHANGELOG.md`、README 更新记录和公告页。

## 本地构建

```powershell
pnpm build
pnpm --filter @tongpin/desktop dist:win
```

产物：

- `apps/desktop/release/XinFang-<version>-setup.exe`
- `apps/desktop/release/XinFang-<version>-portable-install.zip`
- `apps/desktop/release/XinFang-<version>-win-x64.zip`（独立文件夹版，由 Release workflow 生成）

安装器优先使用 Inno Setup；找不到 `ISCC.exe` 时回退经典 NSIS。便携包由 `build-portable.mjs` 生成，不依赖系统 Temp。

## GitHub Release

1. 提交并推送 `main`。
2. 打标签并推送：

```powershell
git tag v1.4.0
git push origin main --tags
```

3. `.github/workflows/release.yml` 在 Windows runner 上构建，创建**草稿** Release 并上传 setup、portable zip 和独立文件夹 zip。
4. 在 GitHub 上检查 Release 说明、附件和校验和，然后发布。

安装包当前未签名。不要声称已签名；在 Release 说明中提醒用户核对来源。

## 发布前检查

- [ ] 没有提交 token、聊天数据、数据库、日志或个人路径
- [ ] 版本号、公告、CHANGELOG 一致
- [ ] `pnpm build` 通过
- [ ] 服务端测试通过
- [ ] 双实例手动验证聊天、文件、浏览器、视频同步
- [ ] 安装包和便携包都能安装/启动
- [ ] Release 为草稿，检查后再公开
