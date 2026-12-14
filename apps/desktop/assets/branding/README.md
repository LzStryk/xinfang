# 心房 · 品牌图标资源

临时品牌图标：一个温暖的小房子，门/窗是一颗心，屋檐带一点对话气泡的感觉，表达「心房」——两个人的家、聊天与心意。

## 文件清单与用途

| 文件 | 用途 | 推荐尺寸 |
|---|---|---|
| `app-icon.svg` | 源矢量图（可继续编辑） | 任意，viewBox 512×512 |
| `app-icon-512.png` | 高清位图，可用于网页/商店 | 512×512 |
| `app-icon.ico` | Windows 安装包、exe 图标、桌面/开始菜单快捷方式 | 16/32/48/64/256 多尺寸 |
| `tray-icon.ico` | 系统托盘图标 | 16/32/48/64 |
| `tray-icon.png` | 托盘图标位图（备用） | 64×64 |
| `about-logo.svg` | 关于页/欢迎页品牌图形 | 512×512 |

> `assets/icon.ico`（打包引用路径）是 `app-icon.ico` 的同名副本，主进程窗口与托盘、electron-builder 均通过它引用，保持文件名不变即可。

## 如何替换成你自己的图标

1. 直接覆盖同名文件（**不要修改引用路径**）：
   - 覆盖 `app-icon.svg`，然后用下方脚本重新生成 PNG/ICO。
   - 或直接覆盖 `app-icon.ico` / `tray-icon.ico`（Windows 图标需为多尺寸 ICO）。
2. 需要重生成时，在 `apps/desktop` 目录运行：
   ```powershell
   npx electron scripts/gen-icons.mjs
   ```
   脚本会读取 `assets/branding/app-icon.svg`，输出各尺寸 PNG、ICO，并同步覆盖 `assets/icon.ico`。

## 重新生成 ICO 的说明

- 脚本使用 Electron 内置 Chromium 将 SVG 栅格化为 512×512 PNG，再用 `nativeImage` 缩放生成 256/64/48/32/16 多尺寸，并打包为 PNG 压缩格式的 ICO（Windows Vista+ 通用）。
- 若想用 Photoshop/在线工具生成 ICO，建议保留 16、32、48、64、256 五个尺寸。

## 设计约定

- 圆角方形底、暖奶油背景、珊瑚红/蜜桃主体、深可可描边。
- 无文字、细节少，16px 下仍可辨认。
- 若替换，请保持暖色系与圆润风格，避免纯色块或大量细节。
