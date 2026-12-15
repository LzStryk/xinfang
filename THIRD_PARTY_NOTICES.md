# 第三方组件说明

心房使用 Electron、Chromium、React、better-sqlite3、ws、zod、bcryptjs 等开源组件。各组件的版权与许可证以其 `package.json`、LICENSE 文件和发布包中的声明为准。

发布包内包含 Electron/Chromium 的 `LICENSES.chromium.html` 等许可证文件，分发时请保留。

本项目自身代码以 [MIT License](LICENSE) 授权；第三方组件不因本项目开源而改变其原有许可证。

项目内 `apps/desktop/assets/branding` 下的品牌图标与界面资源为项目自有素材，随本项目以 MIT 授权。若你替换为第三方图标、音效或图片，请自行确认并保留其许可证。

## 内置双人网络

V1.4.0 的双人网络使用 **EasyTier v2.6.4** 和 **Wintun 0.14.1**。相关许可证与上游来源保存在：

- `apps/desktop/assets/lan/LICENSE`
- `apps/desktop/assets/lan/GPL-3.0.txt`
- `apps/desktop/assets/lan/Wintun-LICENSE.txt`
- `apps/desktop/assets/lan/说明.txt`

EasyTier 核心/CLI 是未修改的独立程序；其源码与发行包见 EasyTier 上游。发布包内应保留上述许可证文件。

如果你要再分发安装包，请同时保留：

- 本项目的 LICENSE；
- Electron/Chromium 的许可证文件；
- 依赖包附带的 LICENSE/NOTICE。
