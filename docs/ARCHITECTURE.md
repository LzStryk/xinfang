# 架构

## 组成

```text
apps/desktop   Electron 主进程 + React 渲染层 + WebContentsView 应用内浏览器
apps/server    Node.js 房间服务：HTTP、WebSocket、SQLite
packages/shared 共享 Zod schema、协议类型和常量
```

桌面端在主机模式启动 `RoomServer`；客户端通过 `ws://<host>:<port>/ws` 连接。房间服务不是公共云服务。

## 数据模型

- `rooms`：房间号、bcrypt 密码哈希、状态、主导人 ID、视频同步 epoch。
- `members`：设备标识、昵称、token 哈希、心情 revision、头像和在线状态；同一房间最多两名成员。
- `messages`：服务器递增序号、幂等 `clientMsgId` 和服务器时间；默认保留 7 天或每房间 1000 条。
- `files`：文件名、大小、MIME、SHA-256 和状态；内容流式存放在主机 `userData/files`。

## HTTP 与 WebSocket

- `POST /api/rooms`、`POST /api/rooms/join` 使用共享 Zod schema 校验。
- `POST /api/files/:id/upload`、`GET /api/files/:id/download` 使用房间 token 鉴权，以 HTTP 流式传输。
- WebSocket 连接后先发送 `{ "type": "auth", "roomCode": "...", "token": "..." }`；token 不放在 URL。
- 鉴权后支持消息、心情、戳一戳、文件、浏览器导航、头像、成员退出/移除和房间解散等事件。

## 视频同步

- 服务端维护房间主导人和 `video_epoch`。切换主导人时 epoch 递增，旧主导人的状态因 epoch 不匹配被丢弃。
- 只有当前活动标签页参与同步；切走的标签暂停并停止发送，切换有 900ms 冷却。
- 主导页发送 `video.state`，携带 `videoEpoch`、`videoSessionId`、`sessionStartedAt`、`revision`、`currentTime`、`paused` 和时长。
- 跟随页比较暂停状态与进度后再决定是否 pause/play/seek；应用远端状态时抑制本地事件回传。
- 页面角色、活动标签和快照同时通过事件和直接注入下发，避免标签页停在旧角色。

## 安全边界

- 房间服务面向 Radmin/局域网，不应直接暴露公网。
- 应用内浏览器不同步 Cookie、登录态、表单、密码、滚动位置或历史。
- 用户数据默认留在本机；项目不包含遥测。

## 目录

```text
apps/desktop/src/main/       主进程、窗口、浏览器、同步状态机
apps/desktop/src/preload/    contextBridge API
apps/desktop/src/renderer/   React UI、browser.html、弹幕/公告页面
apps/server/src/             房间服务与测试
packages/shared/src/         共享 schema
```
