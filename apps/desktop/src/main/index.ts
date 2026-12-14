import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, protocol, safeStorage, screen, shell, Tray, WebContentsView } from "electron";
import Store from "electron-store";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { basename, extname, join } from "node:path";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { appendFileSync, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { request as httpRequest, get as httpGet } from "node:http";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import Database from "better-sqlite3";
import { RoomServer } from "@tongpin/server";
import { WebSocket } from "ws";
import { APP_AUTHOR, APP_NAME, portSchema, type SessionCredentials } from "@tongpin/shared";

const execFileAsync = promisify(execFile);

protocol.registerSchemesAsPrivileged([{
  scheme: "tongpin-media",
  privileges: { standard: true, secure: true, stream: true, bypassCSP: true },
}]);

type StickerRecord = {
  id: string;
  name: string;
  fileName: string;
  mime: string;
  createdAt: string;
};

type CloseBehavior = "ask" | "hide" | "quit";

interface AppSettings {
  session?: string;
  installId?: string;
  deviceMemberIds?: Record<string, string>;
  invite?: string;
  hostAddress?: string;
  port?: number;
  nickname?: string;
  muted?: boolean;
  notifications?: boolean;
  autoLaunch?: boolean;
  launchHidden?: boolean;
  alwaysOnTop?: boolean;
  opacity?: number;
  bgOpacity?: number;
  bgColor?: string;
  desktopWidgetMode?: boolean;
  fontSize?: number;
  fontColor?: string;
  fontBold?: boolean;
  theme?: number;
  pokeSoundEnabled?: boolean;
  pokeSoundVolume?: number;
  closeBehavior?: CloseBehavior;
  pinned?: boolean;
  hiddenFeaturesUnlocked?: boolean;
  allowAppsView?: boolean;
  avatar?: string;
  windowBounds?: { x?: number; y?: number; width: number; height: number };
  minimalMode?: boolean;
  fullModeBounds?: { x?: number; y?: number; width: number; height: number };
  minimalModeBounds?: { x?: number; y?: number; width: number; height: number };
  fileMaxSizeMb?: number;
  fileRetentionDays?: number;
  lastSeenAnnouncementVersion?: string;
  composerCollapsed?: boolean;
  browserDefaultPage?: string;
  browserNewTabDefault?: boolean;
  browserResetOnSync?: boolean;
  browserSyncScope?: "current" | "all";
  browserVideoSync?: boolean;
  stickers?: StickerRecord[];
}

let store: Store<AppSettings>;
let mainWindow: BrowserWindow | undefined;
let browserWindow: BrowserWindow | undefined;
let browserView: WebContentsView | undefined;
const browserTabs = new Map<string, WebContentsView>();
let browserActiveTabId: string | undefined;
let browserSyncEnabled = false;
let browserLeaderId: string | undefined;
let browserVideoEpoch = 0;
let lastRoomVideoState: Record<string, unknown> | undefined;
let browserSwitchSnapshot: Record<string, unknown> | undefined;
let browserVideoCooldownUntil = 0;
let browserVideoSwitchGeneration = 0;
let browserVideoSwitchTimer: NodeJS.Timeout | undefined;
let browserSidebarCollapsed = false;
let browserFullscreenTabId: string | undefined;
let browserFullscreenRestore = false;
const browserNavigationSignatures = new Map<string, string>();
const browserNavigationTimers = new Map<string, NodeJS.Timeout>();
const browserLoadingTabs = new Set<string>();
const browserLoadingTimers = new Map<string, NodeJS.Timeout>();
let settingsWindow: BrowserWindow | undefined;
let announcementWindow: BrowserWindow | undefined;
let browserSettingsWindow: BrowserWindow | undefined;
let mediaWindow: BrowserWindow | undefined;
let currentMediaPath: string | undefined;
let tray: Tray | undefined;
let roomServer: RoomServer | undefined;
let socket: WebSocket | undefined;
let reconnectTimer: NodeJS.Timeout | undefined;
let reconnectDelay = 1000;
let isQuitting = false;
let quitPromise: Promise<void> | undefined;
let hiddenUnlockAttempts: number[] = [];
let lastUnlockAttempt = 0;
let parsedSession: SessionCredentials | undefined;
let localCache: Database.Database | undefined;
let historySnapshot: unknown[] = [];
let memberSnapshot: unknown[] = [];
let bookmarkSnapshot: unknown[] = [];
let connectionState: "online" | "connecting" | "reconnecting" | "offline" | "address-error" = "offline";
const pendingDissolutions = new Map<string, {
  resolve: () => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}>();
const pendingRoomLeaves = new Map<string, {
  resolve: () => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}>();
const nodeRequire = createRequire(import.meta.url);

function appAsset(...parts: string[]): string {
  const base = app.isPackaged ? join(process.resourcesPath, "assets") : join(app.getAppPath(), "assets");
  return join(base, ...parts);
}

function logError(context: string, error: unknown): void {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error);
  const entry = `[${new Date().toISOString()}] ${context}\n${detail}\n`;
  console.error(entry);
  try {
    const logPath = join(app.getPath("logs"), "tongpin-main.log");
    mkdirSync(app.getPath("logs"), { recursive: true });
    appendFileSync(logPath, entry, "utf8");
  } catch (logErrorValue) {
    console.error("无法写入心房日志文件。", logErrorValue);
  }
}

function userFacingError(error: unknown): Error {
  logError("操作失败", error);
  const message = error instanceof Error ? error.message : String(error);
  if (/better_sqlite3|NODE_MODULE_VERSION|ERR_DLOPEN_FAILED|compiled against a different Node\.js version/i.test(message)) {
    return new Error("数据库组件加载失败，请查看日志。");
  }
  if (/主机不在线|ECONNREFUSED|ENETUNREACH|ETIMEDOUT|EHOSTUNREACH/i.test(message)) {
    return new Error("主机不在线，请检查主机地址及网络连接。");
  }
  if (/超时|TIMEOUT/i.test(message)) return new Error("请求超时，请检查连接后重试。");
  if (/房间已解散|ROOM_DISSOLVED/i.test(message)) return new Error("房间已解散，无法继续连接。");
  if (/无效.*token|token.*无效|登录状态失效|INVALID_TOKEN/i.test(message)) return new Error("登录状态已失效，请重新加入房间。");
  if (/无权|没有权限|FORBIDDEN/i.test(message)) return new Error("当前操作没有权限。");
  if (/数据库|SQLITE_|DATABASE_ERROR/i.test(message)) return new Error("房间数据操作失败，请查看日志后重试。");
  return error instanceof Error ? error : new Error("操作失败，请查看日志。");
}

function logRuntimeVersions(): void {
  let sqliteVersion = "未知";
  try {
    const metadata = nodeRequire("better-sqlite3/package.json") as { version?: string };
    sqliteVersion = metadata.version ?? sqliteVersion;
  } catch (error) {
    logError("读取 better-sqlite3 版本信息失败", error);
  }
  const versions = {
    electron: process.versions.electron ?? "非 Electron 进程",
    node: process.versions.node,
    nodeModuleVersion: process.versions.modules,
    betterSqlite3: sqliteVersion,
  };
  const entry = `[${new Date().toISOString()}] Runtime versions ${JSON.stringify(versions)}\n`;
  console.info(entry);
  try {
    const logPath = join(app.getPath("logs"), "tongpin-main.log");
    mkdirSync(app.getPath("logs"), { recursive: true });
    appendFileSync(logPath, entry, "utf8");
  } catch (error) {
    console.error("无法写入心房版本诊断日志。", error);
  }
}

const STICKER_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

function stickerDirectory(): string {
  const directory = join(app.getPath("userData"), "stickers");
  mkdirSync(directory, { recursive: true });
  return directory;
}

function mediaCacheDirectory(): string {
  const directory = join(app.getPath("userData"), "media-cache");
  mkdirSync(directory, { recursive: true });
  return directory;
}

function mediaUrlForPath(filePath: string): string {
  return `tongpin-media://media/${Buffer.from(filePath, "utf8").toString("base64url")}`;
}

function listStickers(): Array<StickerRecord & { path: string; size: number }> {
  const directory = stickerDirectory();
  const records = Array.isArray(store.get("stickers")) ? store.get("stickers")! : [];
  const result: Array<StickerRecord & { path: string; size: number }> = [];
  for (const record of records) {
    const filePath = join(directory, record.fileName);
    if (!existsSync(filePath)) continue;
    try {
      result.push({ ...record, path: filePath, size: statSync(filePath).size });
    } catch {
      // 跳过已损坏/被删除的表情文件
    }
  }
  return result;
}

function collectStickerFiles(directory: string, depth = 0): string[] {
  if (depth > 2) return [];
  const result: string[] = [];
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...collectStickerFiles(filePath, depth + 1));
    else if (entry.isFile() && STICKER_MIME[extname(entry.name).toLowerCase()]) result.push(filePath);
    if (result.length >= 500) break;
  }
  return result;
}

function notifyStickersUpdated(stickers: Array<StickerRecord & { path: string; size: number }>): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("tongpin:event", { type: "stickers.updated", stickers });
  }
  if (browserView && !browserView.webContents.isDestroyed()) {
    browserView.webContents.send("tongpin:event", { type: "stickers.updated", stickers });
  }
}

function addStickerSources(sources: string[]): { added: Array<StickerRecord & { path: string; size: number }>; stickers: Array<StickerRecord & { path: string; size: number }> } {
  const directory = stickerDirectory();
  const records = Array.isArray(store.get("stickers")) ? store.get("stickers")! : [];
  const added: Array<StickerRecord & { path: string; size: number }> = [];
  for (const source of sources.slice(0, 500)) {
    try {
      const extension = extname(source).toLowerCase();
      const mime = STICKER_MIME[extension];
      if (!mime) continue;
      const info = statSync(source);
      if (!info.isFile() || info.size <= 0 || info.size > 25 * 1024 * 1024) continue;
      const id = randomUUID();
      const fileName = `${id}${extension}`;
      copyFileSync(source, join(directory, fileName));
      const record = { id, name: basename(source, extension).slice(0, 40), fileName, mime, createdAt: new Date().toISOString() };
      records.push(record);
      added.push({ ...record, path: join(directory, fileName), size: info.size });
    } catch {
      // 单个表情损坏时继续导入其他表情
    }
  }
  store.set("stickers", records);
  const stickers = listStickers();
  notifyStickersUpdated(stickers);
  return { added, stickers };
}

async function importStickers(folder: boolean): Promise<Array<StickerRecord & { path: string; size: number }>> {
  const result = await dialog.showOpenDialog({
    title: folder ? "选择表情包文件夹（QQ/微信表情包目录）" : "选择表情图片或 GIF",
    properties: folder ? ["openDirectory"] : ["openFile", "multiSelections"],
  });
  if (result.canceled || result.filePaths.length === 0) return listStickers();
  const sources = folder ? collectStickerFiles(result.filePaths[0]!) : result.filePaths;
  return addStickerSources(sources).stickers;
}

function importStickerFiles(paths: string[]): { added: Array<StickerRecord & { path: string; size: number }>; stickers: Array<StickerRecord & { path: string; size: number }> } {
  const sources: string[] = [];
  for (const rawPath of paths.slice(0, 200)) {
    const source = typeof rawPath === "string" ? rawPath.trim() : "";
    if (!source) continue;
    try {
      const info = statSync(source);
      if (info.isDirectory()) sources.push(...collectStickerFiles(source));
      else if (info.isFile()) sources.push(source);
    } catch {
      // 跳过已不存在或无法读取的拖入项
    }
  }
  return addStickerSources(sources);
}

function removeSticker(id: string): Array<StickerRecord & { path: string; size: number }> {
  const directory = stickerDirectory();
  const records = Array.isArray(store.get("stickers")) ? store.get("stickers")! : [];
  const target = records.find((record) => record.id === id);
  if (target) {
    try {
      unlinkSync(join(directory, target.fileName));
    } catch {
      // 文件已不存在时仍然删除记录
    }
  }
  store.set("stickers", records.filter((record) => record.id !== id));
  const stickers = listStickers();
  notifyStickersUpdated(stickers);
  return stickers;
}

function powershellQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function zipFolderToTemp(source: string): Promise<{ path: string; name: string; size: number }> {
  const folderName = basename(source) || "文件夹";
  const outputDirectory = join(app.getPath("temp"), "xinfang-send");
  mkdirSync(outputDirectory, { recursive: true });
  const archivePath = join(outputDirectory, `${folderName}-${Date.now()}.zip`);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `Compress-Archive -Path (Join-Path ${powershellQuote(source)} '*') -DestinationPath ${powershellQuote(archivePath)} -CompressionLevel Optimal -Force`,
  ].join("; ");
  await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 5 * 60 * 1000 });
  const info = statSync(archivePath);
  return { path: archivePath, name: `${folderName}.zip`, size: info.size };
}

async function pickFolderAndZip(): Promise<{ path: string; name: string; size: number } | undefined> {
  const result = await dialog.showOpenDialog({ title: "选择要发送的文件夹", properties: ["openDirectory"] });
  if (result.canceled || !result.filePaths[0]) return undefined;
  return zipFolderToTemp(result.filePaths[0]);
}

async function prepareDroppedPath(rawPath: string): Promise<{ path: string; name: string; size: number; mime: string }> {
  const source = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!source) throw new Error("无法读取拖入文件的路径");
  const info = statSync(source);
  if (info.isDirectory()) {
    const zipped = await zipFolderToTemp(source);
    return { ...zipped, mime: "application/zip" };
  }
  if (!info.isFile()) throw new Error("拖入的内容不是文件或文件夹");
  return { path: source, name: basename(source), size: info.size, mime: "" };
}

async function extractArchive(archivePath: string): Promise<{ canceled: boolean; destination?: string }> {
  if (!archivePath || !existsSync(archivePath)) throw new Error("压缩包不存在或已被移动");
  if (extname(archivePath).toLowerCase() !== ".zip") throw new Error("目前仅支持解压 ZIP 压缩包");
  const result = await dialog.showOpenDialog({ title: "选择解压位置", properties: ["openDirectory", "createDirectory"] });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const destination = result.filePaths[0];
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `Expand-Archive -LiteralPath ${powershellQuote(archivePath)} -DestinationPath ${powershellQuote(destination)} -Force`,
  ].join("; ");
  await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 10 * 60 * 1000 });
  void shell.openPath(destination);
  return { canceled: false, destination };
}

function getSession(): SessionCredentials | undefined {
  const encrypted = store.get("session");
  if (!encrypted || !app.isReady() || !safeStorage.isEncryptionAvailable()) return undefined;
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(encrypted, "base64"))) as SessionCredentials;
  } catch (error) {
    console.error("无法读取加密的本地会话。", error);
    return undefined;
  }
}

function saveSession(session: SessionCredentials | undefined): void {
  if (!session) {
    store.delete("session");
    store.delete("invite");
    parsedSession = undefined;
    return;
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("当前系统无法安全保存会话，请检查 Windows 用户账户加密支持。");
  }
  store.set("session", safeStorage.encryptString(JSON.stringify(session)).toString("base64"));
  parsedSession = session;
}

function getInstallId(): string {
  const saved = store.get("installId");
  if (typeof saved === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved)) {
    return saved;
  }
  const installId = randomUUID();
  store.set("installId", installId);
  return installId;
}

function rememberDeviceMember(roomCode: string, memberId: string): void {
  const members = store.get("deviceMemberIds", {});
  store.set("deviceMemberIds", { ...members, [roomCode.toLowerCase()]: memberId });
}

function initializeLocalCache(): void {
  const directory = join(app.getPath("userData"), "cache");
  mkdirSync(directory, { recursive: true });
  localCache = new Database(join(directory, "messages.sqlite"));
  localCache.pragma("journal_mode = WAL");
  localCache.exec(`
    CREATE TABLE IF NOT EXISTS local_messages (
      room_code TEXT NOT NULL COLLATE NOCASE,
      id TEXT NOT NULL,
      client_msg_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL,
      seq INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL,
      PRIMARY KEY (room_code, client_msg_id)
    )
  `);
}

function saveCachedMessages(roomCode: string, messages: unknown[]): void {
  if (!localCache) return;
  const statement = localCache.prepare(`
    INSERT INTO local_messages (room_code, id, client_msg_id, sender_id, content, seq, created_at, status)
    VALUES (@roomCode, @id, @clientMsgId, @senderId, @content, @seq, @createdAt, @status)
    ON CONFLICT(room_code, client_msg_id) DO UPDATE SET
      id = excluded.id, sender_id = excluded.sender_id, content = excluded.content,
      seq = excluded.seq, created_at = excluded.created_at, status = excluded.status
  `);
  const save = localCache.transaction((items: unknown[]) => {
    for (const value of items) {
      if (typeof value !== "object" || value === null) continue;
      const item = value as Record<string, unknown>;
      if (
        typeof item.id !== "string" || typeof item.clientMsgId !== "string" ||
        typeof item.senderId !== "string" || typeof item.content !== "string" ||
        typeof item.seq !== "number" || typeof item.createdAt !== "string"
      ) continue;
      statement.run({
        roomCode,
        id: item.id,
        clientMsgId: item.clientMsgId,
        senderId: item.senderId,
        content: item.content,
        seq: item.seq,
        createdAt: item.createdAt,
        status: item.status === "failed" ? "failed" : item.status === "sending" ? "failed" : "sent",
      });
    }
  });
  save(messages);
}

function readCachedMessages(roomCode: string): unknown[] {
  if (!localCache) return [];
  return localCache.prepare(`
    SELECT id, client_msg_id AS clientMsgId, sender_id AS senderId, content, seq,
           created_at AS createdAt, status
    FROM local_messages WHERE room_code = ? COLLATE NOCASE ORDER BY seq, created_at
  `).all(roomCode);
}

function clearCachedMessages(roomCode: string | undefined): void {
  if (roomCode) localCache?.prepare("DELETE FROM local_messages WHERE room_code = ?").run(roomCode);
}

function completePendingDissolutions(error?: Error): void {
  for (const [requestId, pending] of pendingDissolutions) {
    clearTimeout(pending.timeout);
    pendingDissolutions.delete(requestId);
    if (error) pending.reject(error);
    else pending.resolve();
  }
}

function completePendingRoomLeaves(error?: Error): void {
  for (const [requestId, pending] of pendingRoomLeaves) {
    clearTimeout(pending.timeout);
    pendingRoomLeaves.delete(requestId);
    if (error) pending.reject(error);
    else pending.resolve();
  }
}

async function clearLocalRoomState(socketCloseCode = 4004, socketCloseReason = "room dissolved"): Promise<void> {
  const roomCode = parsedSession?.roomCode;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  const activeSocket = socket;
  socket = undefined;
  if (activeSocket && activeSocket.readyState !== WebSocket.CLOSED) {
    activeSocket.removeAllListeners();
    activeSocket.close(socketCloseCode, socketCloseReason);
  }
  completePendingDissolutions();
  completePendingRoomLeaves(new Error("房间连接已关闭，退出结果未确认。"));
  saveSession(undefined);
  store.set("allowAppsView", false);
  historySnapshot = [];
  memberSnapshot = [];
  bookmarkSnapshot = [];
  clearCachedMessages(roomCode);
  connectionState = "offline";

  const activeRoomServer = roomServer;
  roomServer = undefined;
  if (activeRoomServer) {
    try {
      await activeRoomServer.stop();
      activeRoomServer.close();
    } catch (error) {
      roomServer = activeRoomServer;
      logError("解散房间后停止本地服务失败", error);
      throw new Error("房间已解散，但本机服务停止失败；请重启应用以释放端口。", { cause: error });
    }
  }
}

function publish(event: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("tongpin:event", event);
}

function publishBrowser(event: unknown): void {
  if (browserWindow && !browserWindow.isDestroyed()) browserWindow.webContents.send("tongpin:event", event);
  if (browserView && !browserView.webContents.isDestroyed()) browserView.webContents.send("tongpin:event", event);
}

function publishVideoRole(): void {
  if (!browserView || browserView.webContents.isDestroyed()) return;
  const isLeader = browserSyncEnabled && !!browserLeaderId && browserLeaderId === parsedSession?.memberId;
  browserView.webContents.send("tongpin:event", { type: "video.role", isLeader, leaderId: browserLeaderId, videoEpoch: browserVideoEpoch });
  void browserView.webContents.executeJavaScript(`window.__xinfangSetVideoRole && window.__xinfangSetVideoRole(${isLeader ? "true" : "false"}, ${Number(browserVideoEpoch) || 0}); window.__xinfangSetVideoActive && window.__xinfangSetVideoActive(true)`).catch(() => {});
}

function executeCloseAction(action: Exclude<CloseBehavior, "ask">): void {
  if (action === "hide") {
    mainWindow?.hide();
    return;
  }
  void gracefulQuit();
}

function requestClose(): void {
  if (isQuitting) return;
  const behavior = store.get("closeBehavior", "ask");
  if (behavior === "hide" || behavior === "quit") {
    executeCloseAction(behavior);
    return;
  }
  if (mainWindow && !mainWindow.isVisible()) mainWindow.show();
  publish({ type: "ui.closeRequested", isHost: parsedSession?.isHost ?? false });
}

async function gracefulQuit(): Promise<void> {
  if (quitPromise) return quitPromise;
  isQuitting = true;
  quitPromise = (async () => {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      await Promise.race([
        new Promise<void>((resolve) => {
          socket?.once("close", () => resolve());
          socket?.close(1000, "application closing");
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 750)),
      ]);
    }
    socket = undefined;
    try {
      await roomServer?.stop();
      roomServer?.close();
      roomServer = undefined;
    } catch (error) {
      logError("优雅停止房间服务失败", error);
    } finally {
      localCache?.close();
      localCache = undefined;
      tray?.destroy();
      tray = undefined;
      mainWindow?.destroy();
      app.quit();
    }
  })();
  return quitPromise;
}

function clampWindowBounds(bounds: Electron.Rectangle): Electron.Rectangle {
  const display = screen.getDisplayMatching(bounds);
  const area = display.workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    width,
    height,
    x: Math.min(Math.max(bounds.x, area.x - width + 80), area.x + area.width - 80),
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - 80),
  };
}

function isMinimalActive(): boolean {
  return store.get("minimalMode", false) && parsedSession !== undefined;
}

function defaultFullBounds(): Electron.Rectangle {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    width: 380,
    height: 560,
    x: Math.round(area.x + (area.width - 380) / 2),
    y: Math.round(area.y + (area.height - 560) / 2),
  };
}

function isBoundsVisible(bounds: Electron.Rectangle): boolean {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    const intersectsX = bounds.x < area.x + area.width && bounds.x + bounds.width > area.x;
    const intersectsY = bounds.y < area.y + area.height && bounds.y + bounds.height > area.y;
    return intersectsX && intersectsY;
  });
}

function resolveFullBounds(): Electron.Rectangle {
  const saved = store.get("fullModeBounds") ?? store.get("windowBounds");
  const bounds: Electron.Rectangle = saved
    ? { x: saved.x ?? 80, y: saved.y ?? 80, width: saved.width ?? 380, height: saved.height ?? 560 }
    : { x: 80, y: 80, width: 380, height: 560 };
  if (!isBoundsVisible(bounds)) return defaultFullBounds();
  return clampWindowBounds(bounds);
}

function resolveMinimalBoundsFrom(current: Electron.Rectangle): Electron.Rectangle {
  return clampWindowBounds({ x: current.x, y: current.y, width: 300, height: 340 });
}

function connectSocket(): void {
  if (!parsedSession || !store.get("hostAddress")) return;
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  const address = String(store.get("hostAddress"));
  const port = Number(store.get("port", 8787));
  if (isIP(address) !== 4 || !portSchema.safeParse(port).success) {
    publish({ type: "error", message: "设置中的主机 IPv4 地址或端口无效，请检查房间设置。" });
    connectionState = "address-error";
    publish({ type: "connection.state", state: connectionState });
    return;
  }
  let connection: WebSocket;
  try {
    connection = new WebSocket(`ws://${address}:${port}/ws`, { handshakeTimeout: 5000 });
  } catch (error) {
    connectionState = "address-error";
    publish({ type: "connection.state", state: connectionState });
    logError("连接主机地址失败", error);
    return;
  }
  connectionState = "connecting";
  publish({ type: "connection.state", state: connectionState });
  socket = connection;
  connection.once("open", () => {
    reconnectDelay = 1000;
    connection.send(JSON.stringify({
      type: "auth",
      roomCode: parsedSession?.roomCode,
      token: parsedSession?.token,
      deviceId: getInstallId(),
    }));
  });
  connection.on("message", (data) => {
    let event: {
      type?: string;
      content?: string;
      senderId?: string;
      message?: string;
      history?: unknown[];
      members?: unknown[];
      memberId?: string;
      nickname?: string;
      avatar?: string | null;
      requestId?: string;
      status?: string;
      code?: string;
      allowed?: boolean;
      url?: string;
      bookmarks?: unknown[];
      leaderId?: string;
      videoEpoch?: number;
      tabId?: string;
    };
    try {
      event = JSON.parse(data.toString()) as typeof event;
    } catch {
      console.warn("忽略无法解析的服务端事件。");
      return;
    }
    if (event.type === "room.dissolve.result" && event.requestId) {
      const pending = pendingDissolutions.get(event.requestId);
      if (!pending) return;
      clearTimeout(pending.timeout);
      pendingDissolutions.delete(event.requestId);
      if (event.status === "dissolved" || event.status === "already_dissolved") pending.resolve();
      else pending.reject(new Error(event.message ?? "解散房间失败，房间状态未改变。"));
      return;
    }
    if (event.type === "member.leave.result" && event.requestId) {
      const pending = pendingRoomLeaves.get(event.requestId);
      if (!pending) return;
      clearTimeout(pending.timeout);
      pendingRoomLeaves.delete(event.requestId);
      if (event.status === "left") pending.resolve();
      else pending.reject(new Error(event.message ?? "退出房间失败，房间状态未改变。"));
      return;
    }
    if (event.type === "auth.ok") {
      connectionState = "online";
      saveCachedMessages(parsedSession?.roomCode ?? "", event.history ?? []);
      historySnapshot = readCachedMessages(parsedSession?.roomCode ?? "");
      memberSnapshot = event.members ?? [];
      bookmarkSnapshot = event.bookmarks ?? [];
      browserLeaderId = event.leaderId ?? undefined;
      browserVideoEpoch = Number(event.videoEpoch) || 0;
      publishVideoRole();
      event = { ...event, history: historySnapshot, bookmarks: bookmarkSnapshot };
      if (event.leaderId === parsedSession?.memberId) sendActiveBrowserNavigation();
    } else if (event.type === "member.joined") {
      memberSnapshot = [...memberSnapshot.filter((member) =>
        typeof member !== "object" || member === null || !("id" in member) ||
        (member as { id?: unknown }).id !== event.memberId,
      ), { id: event.memberId, nickname: event.nickname, avatar: event.avatar, online: true }];
    } else if (event.type === "member.left" && event.memberId) {
      memberSnapshot = memberSnapshot.filter((member) =>
        typeof member !== "object" || member === null || !("id" in member) ||
        (member as { id?: unknown }).id !== event.memberId,
      );
    } else if (event.type === "member.avatar.updated" && event.memberId) {
      memberSnapshot = memberSnapshot.map((member) =>
        typeof member === "object" && member !== null && "id" in member &&
        (member as { id?: unknown }).id === event.memberId
          ? { ...member, avatar: event.avatar }
          : member,
      );
    } else if (event.type === "presence.update" && event.memberId) {
      const presence = event as { online?: boolean; lastSeenAt?: string };
      memberSnapshot = memberSnapshot.map((member) =>
        typeof member === "object" && member !== null && "id" in member &&
        (member as { id?: unknown }).id === event.memberId
          ? {
              ...member,
              online: presence.online === true,
              ...(presence.lastSeenAt ? { lastSeenAt: presence.lastSeenAt } : {}),
            }
          : member,
      );
    } else if (event.type === "message.new" || event.type === "message.ack") {
      const message = event as { clientMsgId?: string; seq?: number };
      if (parsedSession?.roomCode) saveCachedMessages(parsedSession.roomCode, [event]);
      const existing = historySnapshot.findIndex((item) =>
        typeof item === "object" && item !== null && "clientMsgId" in item &&
        (item as { clientMsgId: string }).clientMsgId === message.clientMsgId);
      if (existing >= 0) historySnapshot[existing] = event;
      else historySnapshot.push(event);
      historySnapshot.sort((left, right) =>
        ((left as { seq?: number }).seq ?? 0) - ((right as { seq?: number }).seq ?? 0));
      if (historySnapshot.length > 1000) historySnapshot = historySnapshot.slice(-1000);
    } else if (event.type === "room.dissolved") {
      clearCachedMessages(parsedSession?.roomCode);
      historySnapshot = [];
      memberSnapshot = [];
    } else if (event.type === "member.removed") {
      clearCachedMessages(parsedSession?.roomCode);
      historySnapshot = [];
      memberSnapshot = [];
    }
    if (event.type === "bookmark.added") {
      const record = event as Record<string, unknown>;
      bookmarkSnapshot = bookmarkSnapshot.filter((b) => (b as Record<string, unknown>).url !== record.url);
      bookmarkSnapshot = [...bookmarkSnapshot, record].sort((a, b) =>
        ((a as Record<string, unknown>).sortOrder as number) - ((b as Record<string, unknown>).sortOrder as number));
    } else if (event.type === "bookmark.removed") {
      bookmarkSnapshot = bookmarkSnapshot.filter((b) => (b as Record<string, unknown>).url !== (event as { url: string }).url);
    } else if (event.type === "bookmark.updated") {
      bookmarkSnapshot = bookmarkSnapshot.map((b) =>
        (b as Record<string, unknown>).url === (event as { url: string }).url ? { ...(b as Record<string, unknown>), title: (event as { title: string }).title } : b);
    } else if (event.type === "bookmark.reordered") {
      const order = (event as { urls: string[] }).urls;
      bookmarkSnapshot.sort((a, b) => order.indexOf((a as Record<string, unknown>).url as string) - order.indexOf((b as Record<string, unknown>).url as string));
    }
    publish(event);
    if (event.type === "presence.update" || event.type === "member.joined" ||
      event.type === "member.left" || event.type === "member.avatar.updated") {
      publishBrowser({ type: "browser.members" });
    }
    const browserEvents = ["browser.nav", "browser.closed", "bookmark.added", "bookmark.updated", "bookmark.removed", "bookmark.reordered", "browser.tabs", "browser.tab.event", "danmaku.message"];
    if (browserEvents.includes(event.type ?? "")) publishBrowser(event);
    if (event.type === "video.state" || event.type === "video.control") {
      if (typeof event.videoEpoch === "number" && event.videoEpoch !== browserVideoEpoch) return;
      if (event.type === "video.state" && browserLeaderId && event.memberId === browserLeaderId) {
        lastRoomVideoState = { ...event, leaderId: browserLeaderId };
      }
      if (browserSyncEnabled && store.get("browserVideoSync", true) && Date.now() >= browserVideoCooldownUntil) {
        const withLeader = { ...event, leaderId: browserLeaderId };
        if (browserWindow && !browserWindow.isDestroyed()) browserWindow.webContents.send("tongpin:event", withLeader);
        if (browserLeaderId === event.memberId && browserLeaderId !== parsedSession?.memberId && browserView && !browserView.webContents.isDestroyed()) {
          browserView.webContents.send("tongpin:event", withLeader);
        }
      }
    }
    if (event.type === "browser.nav" && event.url && browserView && browserSyncEnabled &&
      browserLeaderId === event.memberId && browserLeaderId !== parsedSession?.memberId) {
      const target = browserNavigationSignature(event.url);
      if (target && target !== browserNavigationSignature(browserView.webContents.getURL())) {
        browserView.webContents.loadURL(event.url).catch(() => {});
      }
    }
    if (event.type === "browser.tabs" && browserSyncEnabled && browserLeaderId === parsedSession?.memberId &&
      event.memberId && event.memberId !== parsedSession?.memberId) {
      // 对方刚打开/切换浏览器标签页时，主导方补发当前网址，避免对方停在默认页。
      sendActiveBrowserNavigation();
    }
    if (event.type === "browser.closed" && browserWindow) {
      browserWindow.close();
    }
    if (event.type === "browser.leader" && event.leaderId) {
      browserLeaderId = event.leaderId;
      browserVideoEpoch = Number(event.videoEpoch) || browserVideoEpoch + 1;
      // 对方开启同步时本机自动进入跟随状态，避免只有一侧点了“同步”导致完全不同步。
      if (event.memberId !== parsedSession?.memberId) browserSyncEnabled = true;
      publishBrowser({ type: "browser.syncState", sync: { enabled: browserSyncEnabled, leaderId: browserLeaderId } });
      publishVideoRole();
      sendActiveBrowserNavigation();
    }
    if (event.type === "auth.ok") publish({ type: "connection.state", state: "online" });
    if (event.type === "room.dissolved") {
      void clearLocalRoomState().catch((error: unknown) => {
        logError("收到解散通知后清理本地房间状态失败", error);
        publish({ type: "error", message: error instanceof Error ? error.message : "本机房间服务停止失败。" });
      });
    }
    if (event.type === "message.new" && (!mainWindow?.isVisible() || !mainWindow.isFocused())) {
      if (store.get("notifications", true)) {
        const notification = new Notification({
          title: "心房收到新消息",
          body: event.content?.slice(0, 120) ?? "你收到一条新消息",
        });
        notification.on("click", () => showMainWindow());
        notification.show();
      }
    }
    if (event.type === "poke.received" && store.get("notifications", true)) {
      const notification = new Notification({ title: "心房戳了戳你", body: "对方刚刚戳了戳你" });
      notification.on("click", () => showMainWindow());
      notification.show();
    }
  });
  connection.on("close", (code) => {
    if (socket !== connection) return;
    socket = undefined;
    if (code === 4005) {
      completePendingRoomLeaves();
      void clearLocalRoomState(4005, "member left room").catch((error: unknown) => {
        logError("退出房间后清理本地状态失败", error);
        publish({ type: "error", message: error instanceof Error ? error.message : "退出房间后的本地清理失败。" });
      });
      publish({ type: "room.left" });
      return;
    }
    if (code === 4004) {
      if (parsedSession) {
        void clearLocalRoomState().catch((error: unknown) => {
          logError("关闭的房间连接清理失败", error);
          publish({ type: "error", message: error instanceof Error ? error.message : "本机房间服务停止失败。" });
        });
        publish({ type: "room.dissolved" });
      }
      return;
    }
    if (code === 4403) {
      void clearLocalRoomState().catch((error: unknown) => logError("失效会话清理失败", error));
    }
    connectionState = "offline";
    publish({ type: "connection.state", state: code === 4403 ? "removed" : "offline" });
    if (code !== 4403) {
      completePendingDissolutions(new Error("主机连接已断开，无法确认解散结果。"));
      completePendingRoomLeaves(new Error("主机连接已断开，无法确认退出结果。"));
    }
    if (code === 4403) {
      return;
    }
    scheduleReconnect();
  });
  connection.on("error", () => publish({ type: "connection.state", state: "reconnecting" }));
}

function scheduleReconnect(): void {
  if (!parsedSession || isQuitting || reconnectTimer) return;
  connectionState = "reconnecting";
  publish({ type: "connection.state", state: "reconnecting" });
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    connectSocket();
    reconnectDelay = Math.min(reconnectDelay * 2, 30000);
  }, reconnectDelay);
}

function showMainWindow(): void {
  if (!mainWindow) createMainWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

function openSettings(): void {
  createSettingsWindow();
}

function updateLoginSettings(enabled: boolean, hidden = false): void {
  store.set("autoLaunch", enabled);
  store.set("launchHidden", hidden);
  app.setLoginItemSettings({
    openAtLogin: enabled,
    args: hidden ? ["--hidden"] : [],
    enabled,
  });
}

function createTray(): void {
  const icon = nativeImage.createFromPath(appAsset("branding", "tray-icon.ico"));
  tray = new Tray(icon);
  tray.setToolTip("心房");
  const menu = Menu.buildFromTemplate([
    { label: "回到桌面窗口", click: showMainWindow },
    {
      label: "开机自启动",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => updateLoginSettings(item.checked, true),
    },
    { label: "设置", click: openSettings },
    { type: "separator" },
    { label: "退出", click: requestClose },
  ]);
  tray.setContextMenu(menu);
  tray.on("click", () => {
    if (mainWindow?.isVisible()) mainWindow.hide();
    else showMainWindow();
  });
}

function createMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) return;
  const minimal = store.get("minimalMode", false) && parsedSession !== undefined;
  const fullBounds = store.get("fullModeBounds") ?? store.get("windowBounds");
  const minimalBounds = store.get("minimalModeBounds");
  const savedBounds = minimal
    ? (minimalBounds ?? { width: 300, height: 340 })
    : (fullBounds ?? { width: 380, height: 560 });
  const bounds = clampWindowBounds({
    x: savedBounds.x ?? 80,
    y: savedBounds.y ?? 80,
    width: savedBounds.width,
    height: savedBounds.height,
  });
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: minimal ? 260 : 280,
    minHeight: minimal ? 300 : 320,
    skipTaskbar: store.get("desktopWidgetMode", false),
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    roundedCorners: true,
    alwaysOnTop: store.get("alwaysOnTop", false),
    icon: appAsset("branding", "app-icon.ico"),
    show: !process.argv.includes("--hidden"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  if (process.env.ELECTRON_RENDERER_URL) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      requestClose();
    }
  });
  mainWindow.on("session-end", () => {
    void gracefulQuit();
  });
  mainWindow.on("resize", saveWindowBounds);
  mainWindow.on("move", saveWindowBounds);
  mainWindow.on("focus", () => publish({ type: "ui.focused" }));
  mainWindow.webContents.once("did-finish-load", () => {
    if (parsedSession) connectSocket();
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
}

function saveWindowBounds(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (store.get("minimalMode", false) && parsedSession !== undefined) {
      store.set("minimalModeBounds", mainWindow.getBounds());
    } else {
      store.set("fullModeBounds", mainWindow.getBounds());
    }
  }
}

async function requestJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const result = await response.json() as T & { message?: string };
  if (!response.ok) throw new Error(result.message ?? "连接房间失败");
  return result;
}

function localServerUrl(): string {
  const port = roomServer?.address.port ?? Number(store.get("port", 8787));
  return `http://127.0.0.1:${port}`;
}

function saveInvite(invite: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("当前系统无法安全保存邀请信息。");
  store.set("invite", safeStorage.encryptString(invite).toString("base64"));
}

function getInvite(): string | undefined {
  const encrypted = store.get("invite");
  if (!encrypted || !safeStorage.isEncryptionAvailable()) return undefined;
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
  } catch (error) {
    console.error("无法读取加密的邀请信息。", error);
    return undefined;
  }
}

function getRadminAddresses(): string[] {
  const addresses = Object.values(networkInterfaces()).flatMap((interfaces) =>
    (interfaces ?? [])
      .filter((network) => network.family === "IPv4" && !network.internal && network.address.startsWith("26."))
      .map((network) => network.address),
  );
  return [...new Set(addresses)];
}

app.setAppUserModelId("com.lzstryk.tongpin");
app.setName(APP_NAME);
// 保持旧的 userData 目录（%APPDATA%\同频），改名不丢失历史数据；测试/多实例可用独立目录
const profileOverride = process.env.XINFANG_PROFILE_DIR || process.argv.find((arg) => arg.startsWith("--profile-dir="))?.slice("--profile-dir=".length);
app.setPath("userData", profileOverride ? profileOverride : join(app.getPath("appData"), "同频"));
app.on("before-quit", (event) => {
  if (isQuitting) return;
  event.preventDefault();
  void gracefulQuit();
});

function isAllowedBrowserUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || url === "about:blank";
}
const blockedProtocolToasts = new Map<string, number>();
function notifyBlockedProtocol(url: string): void {
  const proto = (url.split(":")[0] ?? "").toLowerCase();
  const now = Date.now();
  const last = blockedProtocolToasts.get(proto) ?? 0;
  if (now - last < 5000) return;
  blockedProtocolToasts.set(proto, now);
  const event = { type: "toast", message: "已阻止网页打开外部应用" };
  publish(event);
  publishBrowser(event);
}
app.on("web-contents-created", (_event, contents) => {
  const guard = (url: string): boolean => {
    if (isAllowedBrowserUrl(url)) return true;
    notifyBlockedProtocol(url);
    return false;
  };
  contents.on("will-navigate", (event, url) => { if (!guard(url)) event.preventDefault(); });
  contents.on("will-frame-navigate", (event) => { if (!guard(event.url)) event.preventDefault(); });
  contents.on("will-redirect", (event, url) => { if (!guard(url)) event.preventDefault(); });
  contents.setWindowOpenHandler(({ url }) => guard(url) ? { action: "allow" } : { action: "deny" });
});
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on("second-instance", () => showMainWindow());
  app.whenReady().then(async () => {
    store = new Store<AppSettings>({ name: "settings" });
    logRuntimeVersions();
    try {
      protocol.registerFileProtocol("tongpin-media", (request, callback) => {
        try {
          const token = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ""));
          const filePath = Buffer.from(token, "base64url").toString("utf8");
          if (!filePath || !existsSync(filePath)) {
            callback({ error: -6 });
            return;
          }
          callback({ path: filePath });
        } catch {
          callback({ error: -2 });
        }
      });
    } catch (error) {
      logError("注册本地媒体协议失败", error);
    }
    try {
      initializeLocalCache();
    } catch (error) {
      logError("初始化本地 SQLite 消息缓存失败", error);
      dialog.showErrorBox("数据库组件加载失败", "数据库组件加载失败，请查看日志目录中的 tongpin-main.log。");
      app.quit();
      return;
    }
    parsedSession = getSession();
    if (parsedSession) historySnapshot = readCachedMessages(parsedSession.roomCode);
    if (parsedSession?.isHost) {
      try {
        roomServer = new RoomServer({
          host: "0.0.0.0",
          port: Number(store.get("port", 8787)),
          dataDirectory: join(app.getPath("userData"), "data"),
        });
        await roomServer.start();
      } catch (error) {
        logError("恢复主机房间服务失败", error);
        dialog.showErrorBox(
          "房间服务启动失败",
          /better_sqlite3|NODE_MODULE_VERSION|ERR_DLOPEN_FAILED/i.test(error instanceof Error ? error.message : String(error))
            ? "数据库组件加载失败，请查看日志目录中的 tongpin-main.log。"
            : error instanceof Error ? error.message : "未知错误",
        );
      }
    }
    getInstallId();
    if (parsedSession && !parsedSession.isHost && !store.get("hostAddress")) saveSession(undefined);
    createTray();
    if (!process.argv.includes("--hidden")) createMainWindow();
    else if (parsedSession) connectSocket();
    app.on("activate", showMainWindow);
  });
}

ipcMain.handle("tongpin:getState", () => ({
  session: parsedSession ? {
    roomCode: parsedSession.roomCode,
    nickname: parsedSession.nickname,
    isHost: parsedSession.isHost,
    memberId: parsedSession.memberId,
  } : undefined,
  hostAddress: parsedSession?.isHost ? getRadminAddresses()[0] : store.get("hostAddress"),
  radminAddresses: getRadminAddresses(),
  port: store.get("port", 8787),
  state: socket?.readyState === WebSocket.OPEN ? "online" : "offline",
  author: APP_AUTHOR,
  version: app.getVersion(),
  invite: getInvite(),
  history: historySnapshot,
  members: memberSnapshot,
  avatar: store.get("avatar"),
  pinned: store.get("pinned", false),
  hiddenFeaturesUnlocked: store.get("hiddenFeaturesUnlocked", false),
  minimalMode: store.get("minimalMode", false),
  bookmarks: bookmarkSnapshot,
  connection: connectionState,
  settings: {
    muted: store.get("muted", false),
    notifications: store.get("notifications", true),
    autoLaunch: store.get("autoLaunch", false),
    alwaysOnTop: store.get("alwaysOnTop", false),
    bgOpacity: store.get("bgOpacity", 100),
    bgColor: store.get("bgColor", ""),
    desktopWidgetMode: store.get("desktopWidgetMode", false),
    fontSize: store.get("fontSize", 15),
    fontColor: store.get("fontColor", ""),
    fontBold: store.get("fontBold", false),
    pokeSoundEnabled: store.get("pokeSoundEnabled", false),
    pokeSoundVolume: store.get("pokeSoundVolume", 35),
    closeBehavior: store.get("closeBehavior", "ask"),
    theme: store.get("theme", 0),
    fileMaxSizeMb: store.get("fileMaxSizeMb", 10240),
    fileRetentionDays: store.get("fileRetentionDays", 7),
    composerCollapsed: store.get("composerCollapsed", false),
  },
}));

ipcMain.handle("tongpin:createRoom", async (_event, input: { roomCode: string; password: string; nickname: string; port: number; avatar?: string | null }) => {
  if (!portSchema.safeParse(input.port).success) throw new Error("请输入 1 到 65535 之间的有效端口。");
  if (roomServer) throw new Error("本机房间服务已经运行");
  try {
    roomServer = new RoomServer({
      host: "0.0.0.0",
      port: input.port,
      dataDirectory: join(app.getPath("userData"), "data"),
    });
    await roomServer.start();
    const session = await requestJson<SessionCredentials>(`${localServerUrl()}/api/rooms`, {
      ...input,
      deviceId: getInstallId(),
    });
    saveSession(session);
    rememberDeviceMember(session.roomCode, session.memberId);
    store.set({ nickname: input.nickname, port: input.port, hostAddress: "127.0.0.1", avatar: input.avatar ?? "" });
    const addresses = getRadminAddresses();
    const invite = `${addresses.length ? `主机地址 ${addresses.join(" / ")}` : "请检查 Radmin VPN 虚拟 IP"} | 端口 ${input.port} | 房间号 ${session.roomCode} | 密码 ${input.password}`;
    saveInvite(invite);
    connectSocket();
    return { session, invite, hostAddress: addresses[0] ?? "" };
  } catch (error) {
    await roomServer?.stop();
    roomServer?.close();
    roomServer = undefined;
    throw userFacingError(error);
  }
});

ipcMain.handle("tongpin:joinRoom", async (_event, input: {
  address: string; port: number; roomCode: string; password: string; nickname: string; avatar?: string | null;
}) => {
  if (isIP(input.address) !== 4 || !portSchema.safeParse(input.port).success) {
    throw new Error("请输入有效的 IPv4 地址和端口。");
  }
  try {
    const session = await requestJson<SessionCredentials>(
      `http://${input.address}:${input.port}/api/rooms/join`,
      {
        ...input,
        deviceId: getInstallId(),
        previousMemberId: store.get("deviceMemberIds", {})[input.roomCode.trim().toLowerCase()],
      },
    );
    saveSession(session);
    rememberDeviceMember(session.roomCode, session.memberId);
    store.set({ hostAddress: input.address, port: input.port, nickname: input.nickname, avatar: input.avatar ?? "" });
    connectSocket();
    return session;
  } catch (error) {
    throw userFacingError(error);
  }
});

ipcMain.handle("tongpin:send", (ipcEvent, event: unknown) => {
  const message = typeof event === "object" && event !== null ? event as Record<string, unknown> : undefined;
  const videoEvent = message?.type === "video.state" || message?.type === "video.control";
  if (videoEvent) {
    const isActiveView = !!browserView && ipcEvent.sender === browserView.webContents;
    const isLeader = !!browserLeaderId && browserLeaderId === parsedSession?.memberId;
    if (!isActiveView || !isLeader || !browserSyncEnabled || !store.get("browserVideoSync", true) ||
      Date.now() < browserVideoCooldownUntil || Number(message?.videoEpoch) !== browserVideoEpoch) return;
    if (message?.type === "video.state") {
      lastRoomVideoState = { ...message, memberId: parsedSession?.memberId, sentAt: Date.now() };
    }
  }
  if (message?.type === "message.send" && parsedSession?.roomCode) {
    saveCachedMessages(parsedSession.roomCode, [{
      id: message.clientMsgId,
      clientMsgId: message.clientMsgId,
      senderId: parsedSession.memberId,
      content: message.content,
      seq: Number.MAX_SAFE_INTEGER,
      createdAt: new Date().toISOString(),
      status: "sending",
    }]);
    historySnapshot = readCachedMessages(parsedSession.roomCode);
  }
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("主机不在线，发送失败");
  socket.send(JSON.stringify(event));
});
ipcMain.handle("tongpin:dissolveRoom", async () => {
  if (!parsedSession) throw new Error("当前没有加入房间，无法解散。");
  const session = parsedSession;
  const requestId = randomUUID();

  if (session.isHost) {
    if (!roomServer) throw new Error("本机房间服务未运行，无法解散房间。");
    const result = roomServer.dissolveRoom({
      roomCode: session.roomCode,
      memberId: session.memberId,
      token: session.token,
      requestId,
    });
    if (result.status === "error") throw new Error(result.message);
    try {
      await clearLocalRoomState();
    } finally {
      publish({ type: "room.dissolved" });
    }
    return;
  }

  if (connectionState !== "online" || !socket || socket.readyState !== WebSocket.OPEN) {
    throw new Error("主机不在线，无法解散房间。");
  }

  const connection = socket;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingDissolutions.delete(requestId);
      reject(new Error("等待房间服务端确认超时，房间状态未确认，请检查主机连接后重试。"));
    }, 5000);
    pendingDissolutions.set(requestId, { resolve, reject, timeout });
    try {
      connection.send(JSON.stringify({ type: "room.dissolve", requestId }), (error) => {
        if (!error) return;
        const pending = pendingDissolutions.get(requestId);
        if (!pending) return;
        clearTimeout(pending.timeout);
        pendingDissolutions.delete(requestId);
        reject(new Error("无法向主机发送解散请求，请检查网络连接。", { cause: error }));
      });
    } catch (error) {
      clearTimeout(timeout);
      pendingDissolutions.delete(requestId);
      reject(new Error("无法向主机发送解散请求，请检查网络连接。", { cause: error }));
    }
  });
});
ipcMain.handle("tongpin:leaveRoom", async () => {
  if (!parsedSession) throw new Error("当前没有加入房间，无法退出。");
  if (parsedSession.isHost) throw new Error("主机不能单独退出房间；如需结束房间，请解散房间。");
  if (connectionState !== "online" || !socket || socket.readyState !== WebSocket.OPEN) {
    await clearLocalRoomState(4000, "client left room offline");
    publish({ type: "room.left" });
    return;
  }

  const connection = socket;
  const requestId = randomUUID();
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingRoomLeaves.delete(requestId);
        reject(new Error("等待主机确认退出超时，房间状态未确认。"));
      }, 5000);
      pendingRoomLeaves.set(requestId, { resolve, reject, timeout });
      try {
        connection.send(JSON.stringify({ type: "member.leave", requestId }), (error) => {
          if (!error) return;
          const pending = pendingRoomLeaves.get(requestId);
          if (!pending) return;
          clearTimeout(pending.timeout);
          pendingRoomLeaves.delete(requestId);
          reject(new Error("无法向主机发送退出请求，连接已断开。", { cause: error }));
        });
      } catch (error) {
        clearTimeout(timeout);
        pendingRoomLeaves.delete(requestId);
        reject(new Error("无法向主机发送退出请求，连接已断开。", { cause: error }));
      }
    });
  } catch (error) {
    if (!(error instanceof Error) || !/超时|连接已断开|主机连接已断开/.test(error.message)) throw error;
    await clearLocalRoomState(4000, "client left room after host timeout");
    publish({ type: "room.left" });
    return;
  }

  await clearLocalRoomState(4005, "member left room");
  publish({ type: "room.left" });
});
ipcMain.handle("tongpin:openExternal", (_event, url: string) => {
  if (!/^https?:\/\//i.test(url)) throw new Error("仅允许打开 HTTP 或 HTTPS 链接");
  return shell.openExternal(url);
});
ipcMain.handle("tongpin:minimize", () => mainWindow?.minimize());
ipcMain.handle("tongpin:requestClose", () => requestClose());
ipcMain.handle("tongpin:resolveClose", (_event, input: { action: "hide" | "quit"; dontAsk: boolean }) => {
  if (input.dontAsk) store.set("closeBehavior", input.action);
  executeCloseAction(input.action);
});
ipcMain.handle("tongpin:unlockHidden", (_event, code: string) => {
  const now = Date.now();
  hiddenUnlockAttempts = hiddenUnlockAttempts.filter((time) => now - time < 5 * 60_000);
  if (now - lastUnlockAttempt < 1000 || hiddenUnlockAttempts.length >= 5) {
    return { success: false, message: "尝试过于频繁，请稍后再试。" };
  }
  lastUnlockAttempt = now;
  hiddenUnlockAttempts.push(now);
  if (code !== "036675") return { success: false, message: "访问码不正确。" };
  store.set("hiddenFeaturesUnlocked", true);
  return { success: true };
});
ipcMain.handle("tongpin:lockHidden", () => {
  store.set("hiddenFeaturesUnlocked", false);
  return true;
});
ipcMain.handle("tongpin:updateAvatar", (_event, avatar: string | null) => {
  if (socket?.readyState !== WebSocket.OPEN) throw new Error("当前未连接房间，头像将在下次加入时生效。");
  store.set("avatar", avatar ?? "");
  socket.send(JSON.stringify({ type: "member.avatar.updated", avatar }));
});
ipcMain.handle("tongpin:setSettings", async (_event, settings: Partial<AppSettings>) => {
  if (settings.hostAddress !== undefined && isIP(settings.hostAddress) !== 4) {
    throw new Error("请输入有效的 IPv4 主机地址。");
  }
  if (settings.port !== undefined && !portSchema.safeParse(settings.port).success) {
    throw new Error("请输入 1 到 65535 之间的有效端口。");
  }
  if (settings.bgOpacity !== undefined && (!Number.isInteger(settings.bgOpacity) || settings.bgOpacity < 0 || settings.bgOpacity > 100)) {
    throw new Error("窗口底色透明度必须在 0 到 100 之间。");
  }
  if (settings.bgColor !== undefined && settings.bgColor !== "" && !/^#[0-9a-fA-F]{6}$/.test(settings.bgColor)) {
    throw new Error("窗口底色格式无效。");
  }
  if (settings.fontSize !== undefined && (!Number.isInteger(settings.fontSize) || settings.fontSize < 12 || settings.fontSize > 24)) {
    throw new Error("聊天字号必须在 12 到 24 之间。");
  }
  if (settings.fontColor !== undefined && settings.fontColor !== "" && !/^#[0-9a-fA-F]{6}$/.test(settings.fontColor)) {
    throw new Error("字体颜色格式无效。");
  }
  if (settings.pokeSoundVolume !== undefined && (!Number.isFinite(settings.pokeSoundVolume) || settings.pokeSoundVolume < 0 || settings.pokeSoundVolume > 100)) {
    throw new Error("戳一戳音量必须在 0 到 100 之间。");
  }
  if (settings.closeBehavior !== undefined && !["ask", "hide", "quit"].includes(settings.closeBehavior)) {
    throw new Error("关闭行为无效。");
  }
  if (settings.theme !== undefined && (!Number.isInteger(settings.theme) || settings.theme < 0 || settings.theme > 6)) {
    throw new Error("主题编号无效。");
  }
  if (settings.hiddenFeaturesUnlocked !== undefined || settings.avatar !== undefined) {
    throw new Error("此设置不允许通过通用设置接口修改。");
  }
  if (settings.fileMaxSizeMb !== undefined && (!Number.isInteger(settings.fileMaxSizeMb) || settings.fileMaxSizeMb < 1 || settings.fileMaxSizeMb > 10240)) {
    throw new Error("单文件大小上限必须在 1 到 10240 MB 之间。");
  }
  if (settings.fileRetentionDays !== undefined && (!Number.isInteger(settings.fileRetentionDays) || settings.fileRetentionDays < 1 || settings.fileRetentionDays > 90)) {
    throw new Error("文件保留天数必须在 1 到 90 之间。");
  }
  const previousPort = Number(store.get("port", 8787));
  const endpointChanged = settings.hostAddress !== undefined || settings.port !== undefined;
  const pinnedChanged = settings.pinned !== undefined && settings.pinned !== store.get("pinned", false);
  const minimalChanged = typeof settings.minimalMode === "boolean" && settings.minimalMode !== store.get("minimalMode", false);
  store.set(settings);
  publish({ type: "settings.updated", settings });
  if (pinnedChanged) {
    saveWindowBounds();
    publish({ type: "window.pinned", pinned: settings.pinned });
  }
  if (minimalChanged) {
    const enabled = settings.minimalMode === true;
    if (enabled && parsedSession && mainWindow && !mainWindow.isDestroyed()) {
      store.set("fullModeBounds", mainWindow.getBounds());
      mainWindow.setMinimumSize(260, 300);
      mainWindow.setBounds(resolveMinimalBoundsFrom(mainWindow.getBounds()));
    } else if (!enabled && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setMinimumSize(340, 460);
      mainWindow.setBounds(resolveFullBounds());
    }
    publish({ type: "minimalMode.changed", minimalMode: enabled });
  }
  if (typeof settings.autoLaunch === "boolean") updateLoginSettings(settings.autoLaunch, settings.launchHidden ?? true);
  if (typeof settings.alwaysOnTop === "boolean") mainWindow?.setAlwaysOnTop(settings.alwaysOnTop);
  if (typeof settings.desktopWidgetMode === "boolean") {
    mainWindow?.setSkipTaskbar(settings.desktopWidgetMode);
  }
  if (endpointChanged && parsedSession?.isHost && roomServer) {
    const nextPort = Number(store.get("port", previousPort));
    await roomServer.stop();
    roomServer.close();
    roomServer = new RoomServer({
      host: "0.0.0.0",
      port: nextPort,
      dataDirectory: join(app.getPath("userData"), "data"),
    });
    try {
      await roomServer.start();
      if (parsedSession?.isHost) {
        const invite = getInvite();
        if (invite) {
          const updatedInvite = invite.replace(/端口 \d+/, `端口 ${nextPort}`);
          saveInvite(updatedInvite);
          publish({ type: "invite.updated", invite: updatedInvite });
        }
      }
      socket?.close(4000, "server restarted");
      socket = undefined;
      connectSocket();
    } catch (error) {
      roomServer.close();
      roomServer = new RoomServer({
        host: "0.0.0.0",
        port: previousPort,
        dataDirectory: join(app.getPath("userData"), "data"),
      });
      await roomServer.start();
      store.set("port", previousPort);
      throw error;
    }
  } else if (endpointChanged && parsedSession) {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    socket?.close(4000, "endpoint changed");
    socket = undefined;
    connectSocket();
  }
});
function hostEndpoint(): { hostname: string; port: number } {
  const port = Number(store.get("port", 8787));
  const hostname = parsedSession?.isHost ? "127.0.0.1" : String(store.get("hostAddress") ?? "127.0.0.1");
  return { hostname, port };
}

async function queryFileStatus(fileId: string): Promise<{ status: string; size?: number; hash?: string; createdAt?: string; revision?: number } | undefined> {
  if (!parsedSession) return undefined;
  const { hostname, port } = hostEndpoint();
  return await new Promise((resolve) => {
    const req = httpGet({
      hostname,
      port,
      path: `/api/files/${fileId}/status`,
      headers: { Authorization: `Bearer ${parsedSession!.token}` },
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => { try { resolve(JSON.parse(body)); } catch { resolve(undefined); } });
    });
    req.on("error", () => resolve(undefined));
    req.setTimeout(10_000, () => { req.destroy(); resolve(undefined); });
  });
}

ipcMain.handle("tongpin:uploadFile", async (_event, input: { filePath: string; fileId: string; size: number }) => {
  if (!parsedSession) throw new Error("当前未加入房间，无法发送文件");
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("主机不在线，无法发送文件");
  if (!existsSync(input.filePath)) throw new Error("文件不存在或已被移动");
  const maxBytes = store.get("fileMaxSizeMb", 10240) * 1024 * 1024;
  if (input.size > maxBytes) throw new Error("文件超过单文件大小上限");
  const { hostname, port } = hostEndpoint();
  const upload = async (): Promise<{ sha256: string; size: number }> => new Promise((resolve, reject) => {
    const fileStream = createReadStream(input.filePath);
    const req = httpRequest({
      method: "POST",
      hostname,
      port,
      path: `/api/files/${input.fileId}/upload`,
      headers: { Authorization: `Bearer ${parsedSession!.token}`, "Content-Length": input.size },
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => {
        let parsed: { message?: string; hash?: string; sha256?: string; size?: number };
        try { parsed = JSON.parse(body); } catch { parsed = {}; }
        if (res.statusCode !== 200) {
          reject(new Error(parsed.message ?? "文件上传失败"));
          return;
        }
        resolve({ sha256: parsed.hash ?? parsed.sha256 ?? "", size: parsed.size ?? input.size });
      });
    });
    req.setTimeout(30 * 60 * 1000, () => req.destroy(new Error("上传超时")));
    req.on("error", reject);
    let uploaded = 0;
    let lastPublish = 0;
    let lastBytes = 0;
    let lastAt = Date.now();
    fileStream.on("data", (chunk) => {
      uploaded += chunk.length;
      const now = Date.now();
      if (now - lastPublish > 200) {
        const elapsed = Math.max(0.001, (now - lastAt) / 1000);
        const speed = (uploaded - lastBytes) / elapsed;
        lastBytes = uploaded;
        lastAt = now;
        lastPublish = now;
        publish({ type: "file.progress", fileId: input.fileId, uploaded, total: input.size, speed });
      }
    });
    fileStream.on("error", reject);
    fileStream.pipe(req);
  });

  try {
    return await upload();
  } catch (error) {
    const status = await queryFileStatus(input.fileId);
    if (status?.status === "ready") {
      publish({ type: "file.ready", transferId: input.fileId, fileId: input.fileId, size: status.size ?? input.size, hash: status.hash ?? "", createdAt: status.createdAt, revision: status.revision ?? 1 });
      return { sha256: status.hash ?? "", size: status.size ?? input.size };
    }
    throw error;
  }
});

async function downloadFileToPath(
  input: { fileId: string; size: number; sha256?: string },
  filePath: string,
  notify: boolean,
): Promise<string> {
  if (!parsedSession) throw new Error("当前未加入房间，无法下载文件");
  const { hostname, port } = hostEndpoint();
  let sha256 = "";
  await new Promise<void>((resolve, reject) => {
    const writeStream = createWriteStream(filePath);
    const hash = createHash("sha256");
    let downloaded = 0;
    let lastPublish = 0;
    let lastBytes = 0;
    let lastAt = Date.now();
    const req = httpGet({
      hostname,
      port,
      path: `/api/files/${input.fileId}/download`,
      headers: { Authorization: `Bearer ${parsedSession!.token}` },
    }, (res) => {
      if (res.statusCode !== 200) {
        let body = "";
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => {
          let parsed: { message?: string };
          try { parsed = JSON.parse(body); } catch { parsed = {}; }
          reject(new Error(parsed.message ?? "文件下载失败"));
        });
        return;
      }
      res.on("data", (chunk) => {
        downloaded += chunk.length;
        hash.update(chunk);
        const now = Date.now();
        if (notify && now - lastPublish > 200) {
          const elapsed = Math.max(0.001, (now - lastAt) / 1000);
          const speed = (downloaded - lastBytes) / elapsed;
          lastBytes = downloaded;
          lastAt = now;
          lastPublish = now;
          publish({ type: "file.downloadProgress", fileId: input.fileId, downloaded, total: input.size, speed });
        }
      });
      res.pipe(writeStream);
    });
    req.setTimeout(30 * 60 * 1000, () => req.destroy(new Error("下载超时")));
    req.on("error", reject);
    writeStream.on("finish", () => {
      sha256 = hash.digest("hex");
      if (input.sha256 && sha256 !== input.sha256) {
        try { unlinkSync(filePath); } catch { /* ignore */ }
        reject(new Error("文件校验失败，SHA-256 不匹配"));
        return;
      }
      resolve();
      if (notify) publish({ type: "file.downloaded", fileId: input.fileId, filePath, sha256 });
    });
    writeStream.on("error", reject);
  });
  return sha256;
}

ipcMain.handle("tongpin:downloadFile", async (_event, input: { fileId: string; fileName: string; size: number; sha256?: string }) => {
  const result = await dialog.showSaveDialog({
    defaultPath: join(app.getPath("downloads"), basename(input.fileName)),
    title: "保存文件",
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  await downloadFileToPath(input, result.filePath, true);
  return { canceled: false, filePath: result.filePath };
});

ipcMain.handle("tongpin:cacheFile", async (_event, input: { fileId: string; fileName: string; size: number; sha256?: string }) => {
  if (!parsedSession) throw new Error("当前未加入房间，无法下载文件");
  const extension = extname(input.fileName).toLowerCase().replace(/[^.a-z0-9]/g, "");
  const filePath = join(mediaCacheDirectory(), `${input.fileId}${extension}`);
  if (existsSync(filePath)) return { filePath };
  try {
    await downloadFileToPath(input, filePath, false);
  } catch (error) {
    try { if (existsSync(filePath)) unlinkSync(filePath); } catch { /* ignore */ }
    throw error;
  }
  return { filePath };
});

ipcMain.handle("tongpin:openFileFolder", (_event, filePath: string) => {
  if (existsSync(filePath)) shell.showItemInFolder(filePath);
});

ipcMain.handle("tongpin:openPath", async (_event, filePath: string) => {
  if (!existsSync(filePath)) throw new Error("文件不存在或已被移动");
  const error = await shell.openPath(filePath);
  if (error) throw new Error(error);
});

ipcMain.handle("tongpin:openMediaViewer", (_event, input: { path: string; name: string; mime?: string }) => {
  if (!input.path || !existsSync(input.path)) throw new Error("媒体文件不存在或已被移动");
  createMediaWindow(input.path, input.name || basename(input.path), input.mime || "");
});

ipcMain.handle("tongpin:showMediaInFolder", () => {
  if (currentMediaPath && existsSync(currentMediaPath)) shell.showItemInFolder(currentMediaPath);
});

ipcMain.handle("tongpin:listStickers", () => listStickers());

ipcMain.handle("tongpin:readStickerData", (_event, id: string) => {
  const sticker = listStickers().find((item) => item.id === id);
  if (!sticker) throw new Error("表情不存在或已被删除");
  if (sticker.size > 8 * 1024 * 1024) throw new Error("表情超过 8MB，无法作为弹幕发送，请用聊天发送");
  const data = readFileSync(sticker.path);
  return {
    name: sticker.name,
    mime: sticker.mime,
    dataUrl: `data:${sticker.mime};base64,${data.toString("base64")}`,
  };
});

ipcMain.handle("tongpin:importStickers", (_event, folder: boolean) => importStickers(folder === true));

ipcMain.handle("tongpin:importStickerFiles", (_event, paths: string[]) => importStickerFiles(Array.isArray(paths) ? paths : []));

ipcMain.handle("tongpin:prepareDroppedPath", (_event, path: string) => prepareDroppedPath(path));

ipcMain.handle("tongpin:removeSticker", (_event, id: string) => removeSticker(id));

ipcMain.handle("tongpin:pickFolder", () => pickFolderAndZip());

ipcMain.handle("tongpin:extractArchive", (_event, archivePath: string) => extractArchive(archivePath));

ipcMain.handle("tongpin:cleanupFiles", async () => {
  if (!parsedSession?.isHost || !roomServer) throw new Error("只有主机可以清理文件");
  const days = store.get("fileRetentionDays", 7);
  return roomServer.cleanupFiles(days * 86400000);
});

function browserMembers(): Array<{ id: string; nickname: string; avatar?: string | null; online: boolean; isSelf: boolean }> {
  const ownId = parsedSession?.memberId ?? "";
  const own = { id: ownId, nickname: parsedSession?.nickname ?? "我", avatar: store.get("avatar") ?? null, online: true, isSelf: true };
  const peer = memberSnapshot.filter((member) =>
    typeof member === "object" && member !== null && "id" in member && (member as { id: string }).id !== ownId,
  ).map((member) => {
    const row = member as { id: string; nickname?: string; avatar?: string | null; online?: boolean };
    return { id: row.id, nickname: row.nickname ?? "对方", avatar: row.avatar ?? null, online: row.online === true, isSelf: false };
  });
  return [own, ...peer];
}

function browserNavigationSignature(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    parsed.hash = "";
    // B 站会在站内跳转时附加追踪参数，过滤掉它们，避免同一集被反复刷新。
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(utm_|spm_|share_|from_)/.test(key) || key === "vd_source" || key === "seid" || key === "buvid" || key === "timestamp" || key === "unique_k") {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    return parsed.toString();
  } catch {
    return "";
  }
}

function clearBrowserNavigationTimer(tabId: string | undefined): void {
  if (!tabId) return;
  const timer = browserNavigationTimers.get(tabId);
  if (timer) clearTimeout(timer);
  browserNavigationTimers.delete(tabId);
}

function sendActiveBrowserNavigation(): void {
  if (!browserSyncEnabled || browserLeaderId !== parsedSession?.memberId) return;
  if (!browserView || browserView.webContents.isDestroyed()) return;
  const signature = browserNavigationSignature(browserView.webContents.getURL());
  if (!signature) return;
  if (browserActiveTabId) {
    clearBrowserNavigationTimer(browserActiveTabId);
    browserNavigationSignatures.set(browserActiveTabId, signature);
  }
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "browser.nav", url: signature }));
  broadcastTabs();
}

function syncBrowserNavigation(tabId: string, url: string): void {
  if (!browserSyncEnabled || browserLeaderId !== parsedSession?.memberId) return;
  if (tabId !== browserActiveTabId) return;
  const signature = browserNavigationSignature(url);
  if (!signature || browserNavigationSignatures.get(tabId) === signature) return;
  browserNavigationSignatures.set(tabId, signature);
  clearBrowserNavigationTimer(tabId);
  const timer = setTimeout(() => {
    browserNavigationTimers.delete(tabId);
    if (tabId !== browserActiveTabId || !browserView || browserView.webContents.isDestroyed()) return;
    // 只有当前页面仍是这次要同步的网址时才发送，避免快速切换选集时把旧网址发给对方。
    if (browserNavigationSignature(browserView.webContents.getURL()) !== signature) return;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "browser.nav", url: signature }));
    broadcastTabs();
  }, 260);
  browserNavigationTimers.set(tabId, timer);
}

function setBrowserFullscreenState(tabId: string, fullscreen: boolean): void {
  const win = browserWindow && !browserWindow.isDestroyed() ? browserWindow : undefined;
  if (!win) return;
  if (fullscreen) {
    if (!browserFullscreenTabId) browserFullscreenRestore = win.isFullScreen();
    browserFullscreenTabId = tabId;
    win.webContents.send("tongpin:event", { type: "browser.htmlFullscreen", fullscreen: true, tabId });
    if (!browserFullscreenRestore) win.setFullScreen(true);
    layoutBrowserView();
  } else {
    if (browserFullscreenTabId !== tabId) return;
    const restore = browserFullscreenRestore;
    browserFullscreenTabId = undefined;
    browserFullscreenRestore = false;
    win.webContents.send("tongpin:event", { type: "browser.htmlFullscreen", fullscreen: false, tabId });
    if (restore) {
      layoutBrowserView();
    } else {
      win.setFullScreen(false);
      // 等窗口真正退出全屏后再恢复 88px 的工具栏偏移，避免先缩后放造成闪烁。
      setTimeout(layoutBrowserView, 200);
    }
  }
}

function setBrowserTabLoading(tabId: string, loading: boolean): void {
  if (loading) {
    browserLoadingTabs.add(tabId);
    const existing = browserLoadingTimers.get(tabId);
    if (existing) clearTimeout(existing);
    browserLoadingTimers.set(tabId, setTimeout(() => {
      browserLoadingTimers.delete(tabId);
      browserLoadingTabs.delete(tabId);
      publishBrowser({ type: "browser.loading", tabId, loading: false });
      updateBrowserViewVisibility();
    }, 20_000));
  } else {
    browserLoadingTabs.delete(tabId);
    const timer = browserLoadingTimers.get(tabId);
    if (timer) clearTimeout(timer);
    browserLoadingTimers.delete(tabId);
  }
  publishBrowser({ type: "browser.loading", tabId, loading });
  updateBrowserViewVisibility();
}

function updateBrowserViewVisibility(): void {
  if (!browserView || browserView.webContents.isDestroyed()) return;
  const loading = browserActiveTabId ? browserLoadingTabs.has(browserActiveTabId) : false;
  browserView.setVisible(!loading);
}

function layoutBrowserView(): void {
  if (!browserWindow || !browserView) return;
  const [width = 1100, height = 720] = browserWindow.getContentSize();
  if (browserFullscreenTabId) {
    browserView.setBounds({ x: 0, y: 0, width: Math.max(0, width), height: Math.max(0, height) });
    return;
  }
  const sidebarWidth = browserSidebarCollapsed ? 0 : 240;
  browserView.setBounds({ x: 0, y: 88, width: Math.max(0, width - sidebarWidth), height: Math.max(0, height - 88) });
}

function scheduleVideoTabSync(tabId: string): void {
  const generation = ++browserVideoSwitchGeneration;
  if (browserVideoSwitchTimer) clearTimeout(browserVideoSwitchTimer);
  // 标签切换冷却：切换期间不接受/不发送视频状态，避免旧标签的暂停状态把新标签带闪。
  browserVideoCooldownUntil = Date.now() + 900;
  browserVideoSwitchTimer = setTimeout(() => {
    browserVideoSwitchTimer = undefined;
    if (generation !== browserVideoSwitchGeneration || browserActiveTabId !== tabId || !browserView) return;
    browserVideoCooldownUntil = 0;
    publishVideoRole();
    const snapshot = browserSwitchSnapshot ?? lastRoomVideoState;
    if (browserSyncEnabled && snapshot) {
      browserView.webContents.send("tongpin:event", { type: "video.snapshot", state: snapshot });
      void browserView.webContents.executeJavaScript(`window.__xinfangSetVideoSnapshot && window.__xinfangSetVideoSnapshot(${JSON.stringify(snapshot)})`).catch(() => {});
    }
  }, 900);
}

function sendActiveVideoSnapshot(): void {
  const snapshot = browserSwitchSnapshot ?? lastRoomVideoState;
  if (!browserSyncEnabled || !browserView || browserView.webContents.isDestroyed() || !snapshot) return;
  browserView.webContents.send("tongpin:event", { type: "video.snapshot", state: snapshot });
  void browserView.webContents.executeJavaScript(`window.__xinfangSetVideoSnapshot && window.__xinfangSetVideoSnapshot(${JSON.stringify(snapshot)})`).catch(() => {});
}

function activateTab(tabId: string): void {
  if (!browserWindow) return;
  const view = browserTabs.get(tabId);
  if (!view) return;
  if (Date.now() >= browserVideoCooldownUntil) {
    browserSwitchSnapshot = lastRoomVideoState;
  }
  if (browserView && browserView !== view && !browserView.webContents.isDestroyed()) {
    browserView.webContents.send("tongpin:event", { type: "video.active", active: false });
    void browserView.webContents.executeJavaScript("window.__xinfangSetVideoActive && window.__xinfangSetVideoActive(false)").catch(() => {});
  }
  if (browserActiveTabId && browserActiveTabId !== tabId) clearBrowserNavigationTimer(browserActiveTabId);
  if (browserFullscreenTabId && browserFullscreenTabId !== tabId) setBrowserFullscreenState(browserFullscreenTabId, false);
  if (browserView && browserView !== view) browserWindow.contentView.removeChildView(browserView);
  browserView = view;
  browserActiveTabId = tabId;
  browserWindow.contentView.addChildView(view);
  if (!view.webContents.isDestroyed()) {
    view.webContents.send("tongpin:event", { type: "video.active", active: true });
    void view.webContents.executeJavaScript("window.__xinfangSetVideoActive && window.__xinfangSetVideoActive(true)").catch(() => {});
  }
  layoutBrowserView();
  updateBrowserViewVisibility();
  publishBrowser({ type: "browser.tabActivated", tabId });
  scheduleVideoTabSync(tabId);
  sendActiveBrowserNavigation();
  broadcastTabs();
}

const VIDEO_SYNC_SCRIPT = `(function () {
  if (window.__xinfangVideoSync) return;
  window.__xinfangVideoSync = true;
  let currentVideo = null;
  let applyingRemote = false;
  let isLeader = false;
  let videoEpoch = 0;
  let isActive = null;
  let allowLeaderApply = false;
  let lastSnapshotAt = 0;
  let snapshotPlayUntil = 0;
  const makeSessionId = () => 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const startVideoSession = () => {
    videoSessionId = makeSessionId();
    videoSessionStartedAt = Date.now();
    revision = 0;
  };
  let videoSessionId = makeSessionId();
  let videoSessionStartedAt = Date.now();
  let lastAppliedSessionStartedAt = -1;
  let revision = 0;
  let lastAppliedRevision = -1;
  let lastAppliedSessionId = '';
  let lastSeekAt = 0;
  let lastSeekTarget = -1;
  let lastRemotePaused = null;
  let lastRemoteTime = -1;
  let pauseSeekDone = false;
  let lastRateAt = 0;
  let lastPickAt = 0;
  let lastTimeSend = 0;
  let lastPlayRetryAt = 0;
  let pendingState = null;
  let remotePausedIntent = null;
  let applyTimer = 0;
  let sendTimer = 0;
  let forceSeek = false;

  const pickVideo = () => {
    let best = null, bestArea = 0;
    const candidates = [];
    const walk = (root) => {
      const vids = root.querySelectorAll ? root.querySelectorAll('video') : [];
      vids.forEach((v) => candidates.push(v));
      if (root.querySelectorAll) {
        root.querySelectorAll('*').forEach((el) => {
          if (el.shadowRoot) walk(el.shadowRoot);
        });
      }
    };
    walk(document);
    candidates.forEach((v) => {
      const r = v.getBoundingClientRect();
      if (r.width < 120 || r.height < 60) return;
      if (!v.duration || v.duration < 5) return;
      const area = r.width * r.height;
      if (area > bestArea) { bestArea = area; best = v; }
    });
    return best;
  };

  const releaseSoon = (delay) => {
    setTimeout(() => { applyingRemote = false; }, delay);
  };

  const sendStateNow = () => {
    if (!isActive || !isLeader || !currentVideo || !currentVideo.isConnected || applyingRemote || sendTimer) return;
    revision += 1;
    try {
      window.tongpin.send({ type: 'video.state', tabId: window.__xinfangTabId || '', videoSessionId, sessionStartedAt: videoSessionStartedAt, videoEpoch, revision, currentTime: currentVideo.currentTime || 0, duration: currentVideo.duration || 0, paused: currentVideo.paused, playbackRate: currentVideo.playbackRate || 1, sentAt: Date.now() });
    } catch (e) {}
  };

  const scheduleSendState = (delay) => {
    if (!isActive || !isLeader) return;
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => {
      sendTimer = 0;
      sendStateNow();
    }, delay);
  };

  const setLeader = (value, epoch) => {
    const next = value === true;
    const nextEpoch = typeof epoch === 'number' ? epoch : videoEpoch;
    if (next === isLeader && nextEpoch === videoEpoch) return;
    videoEpoch = nextEpoch;
    isLeader = next;
    clearTimeout(applyTimer);
    applyTimer = 0;
    clearTimeout(sendTimer);
    sendTimer = 0;
    pendingState = null;
    remotePausedIntent = null;
    lastAppliedRevision = -1;
    lastAppliedSessionId = '';
    lastAppliedSessionStartedAt = -1;
    lastSeekAt = 0;
    lastSeekTarget = -1;
    lastRateAt = 0;
    lastTimeSend = 0;
    lastRemotePaused = null;
    lastRemoteTime = -1;
    pauseSeekDone = false;
    forceSeek = true;
    startVideoSession();
    if (isLeader) scheduleSendState(250);
  };

  const seekIfNeeded = (v, target, threshold, force, minInterval) => {
    if ((!force && v.seeking) || v.readyState < 1) return false;
    const diff = Math.abs(v.currentTime - target);
    if (diff < 0.05) return true;
    if (!force && diff <= threshold) return true;
    const now = Date.now();
    if (!force && now - lastSeekAt < (minInterval ?? 1200)) return false;
    lastSeekAt = now;
    lastSeekTarget = target;
    applyingRemote = true;
    try {
      v.currentTime = Math.max(0, target);
    } catch (e) {
      applyingRemote = false;
      return false;
    }
    const release = () => { applyingRemote = false; };
    v.addEventListener('seeked', release, { once: true });
    setTimeout(release, 1200);
    return true;
  };

  const tryPlay = () => {
    if ((isLeader && Date.now() > snapshotPlayUntil) || !currentVideo || !currentVideo.isConnected || remotePausedIntent !== false || !currentVideo.paused) return;
    const now = Date.now();
    if (now - lastPlayRetryAt < 1500) return;
    lastPlayRetryAt = now;
    applyingRemote = true;
    try {
      const p = currentVideo.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
    releaseSoon(700);
  };

  const applyNow = () => {
    applyTimer = 0;
    const s = pendingState;
    if (!s || (isLeader && !allowLeaderApply)) return;
    const v = currentVideo && currentVideo.isConnected ? currentVideo : (currentVideo = pickVideo());
    if (!v) return;
    pendingState = null;
    const now = Date.now();
    const wantPaused = s.paused === true;
    const remoteTime = typeof s.currentTime === 'number' ? s.currentTime : 0;
    const remoteJump = lastRemoteTime < 0 ? 0 : Math.abs(remoteTime - lastRemoteTime);
    const force = forceSeek;
    forceSeek = false;
    remotePausedIntent = wantPaused;
    if (wantPaused) {
      const wasPlaying = !v.paused;
      if (lastRemotePaused !== true || wasPlaying) pauseSeekDone = false;
      if (wasPlaying) {
        pauseSeekDone = false;
        applyingRemote = true;
        try { v.pause(); } catch (e) {}
        releaseSoon(300);
      }
      const pauseDrift = Math.abs(v.currentTime - remoteTime);
      if (force || remoteJump > 2 || (!pauseSeekDone && (wasPlaying || pauseDrift > 0.6))) {
        if (seekIfNeeded(v, remoteTime, 0.5, force || wasPlaying || remoteJump > 2, 0)) {
          pauseSeekDone = true;
        }
      }
      if (wasPlaying) {
        // 浏览器在暂停瞬间可能忽略 currentTime，450ms 后再兜底对齐一次。
        setTimeout(() => {
          if (!currentVideo || currentVideo.isConnected === false) return;
          if (remotePausedIntent !== true || Math.abs(lastRemoteTime - remoteTime) > 0.2) return;
          if (Math.abs(currentVideo.currentTime - remoteTime) <= 0.6) return;
          applyingRemote = true;
          try { currentVideo.currentTime = remoteTime; } catch (e) {}
          releaseSoon(250);
        }, 450);
      }
    } else if (v.paused) {
      pauseSeekDone = false;
      applyingRemote = true;
      try {
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) {}
      releaseSoon(700);
      const target = remoteTime + 0.15;
      const targetChanged = lastSeekTarget < 0 || Math.abs(target - lastSeekTarget) > 0.7;
      if (Math.abs(v.currentTime - remoteTime) > 2.5 && targetChanged) {
        seekIfNeeded(v, target, 1.0, true, 0);
      }
    } else {
      pauseSeekDone = false;
      const target = remoteTime + 0.15;
      const drift = Math.abs(v.currentTime - target);
      const targetChanged = lastSeekTarget < 0 || Math.abs(target - lastSeekTarget) > 0.7;
      const explicitJump = remoteJump > 1.5 && drift > 1.0;
      if (explicitJump && targetChanged && now - lastSeekAt > 2000) {
        seekIfNeeded(v, target, 1.0, false, 2000);
      } else if (drift > 1.0 && targetChanged && now - lastSeekAt > 3000) {
        // 定期核对进度，但最多 3 秒对齐一次，避免每秒来回拉进度条。
        seekIfNeeded(v, target, 1.0, false, 3000);
      }
    }
    const remoteRate = typeof s.playbackRate === 'number' ? s.playbackRate : 1;
    if (!wantPaused && Math.abs((v.playbackRate || 1) - remoteRate) > 0.05 && now - lastRateAt > 1500) {
      lastRateAt = now;
      applyingRemote = true;
      try { v.playbackRate = remoteRate; } catch (e) {}
      releaseSoon(250);
    }
    lastRemotePaused = wantPaused;
    lastRemoteTime = remoteTime;
  };

  const setActive = (value) => {
    const next = value === true;
    if (next === isActive) return;
    isActive = next;
    if (!next) {
      clearTimeout(applyTimer);
      applyTimer = 0;
      clearTimeout(sendTimer);
      sendTimer = 0;
      pendingState = null;
      remotePausedIntent = null;
      if (currentVideo && currentVideo.isConnected && !currentVideo.paused) {
        applyingRemote = true;
        try { currentVideo.pause(); } catch (e) {}
        releaseSoon(250);
      }
    }
  };

  const applySnapshot = (s) => {
    if (!s) return;
    if (typeof s.videoEpoch === 'number' && s.videoEpoch !== videoEpoch) return;
    const now = Date.now();
    if (now - lastSnapshotAt < 700) return;
    const v = currentVideo && currentVideo.isConnected ? currentVideo : (currentVideo = pickVideo());
    if (!v) return;
    const duration = typeof s.duration === 'number' ? s.duration : 0;
    if (duration > 0 && v.duration && Math.abs(v.duration - duration) > 2) {
      // 不同视频的标签页不套用旧进度；主导方以当前标签页为准重新广播。
      if (isLeader) scheduleSendState(200);
      return;
    }
    lastSnapshotAt = now;
    snapshotPlayUntil = now + 3000;
    allowLeaderApply = true;
    forceSeek = true;
    pendingState = { ...s };
    clearTimeout(applyTimer);
    applyTimer = 0;
    applyNow();
    allowLeaderApply = false;
    if (isLeader) {
      // 新标签页接管主导方：换一个新会话，避免旧标签的迟到状态把进度拉回去。
      startVideoSession();
      scheduleSendState(200);
    } else {
      lastAppliedSessionId = typeof s.videoSessionId === 'string' ? s.videoSessionId : lastAppliedSessionId;
      lastAppliedSessionStartedAt = typeof s.sessionStartedAt === 'number' ? s.sessionStartedAt : lastAppliedSessionStartedAt;
      lastAppliedRevision = typeof s.revision === 'number' ? s.revision : lastAppliedRevision;
    }
  };

  const scheduleApply = () => {
    if (applyTimer || isLeader) return;
    applyTimer = setTimeout(applyNow, 140);
  };

  const apply = (s) => {
    if (!s) return;
    if (typeof s.videoEpoch === 'number' && s.videoEpoch !== videoEpoch) return;
    if (isLeader) return;
    const incomingStartedAt = typeof s.sessionStartedAt === 'number' ? s.sessionStartedAt : 0;
    if (incomingStartedAt && lastAppliedSessionStartedAt >= 0 && incomingStartedAt < lastAppliedSessionStartedAt) return;
    if (typeof s.videoSessionId === 'string' && s.videoSessionId && s.videoSessionId !== lastAppliedSessionId) {
      lastAppliedSessionId = s.videoSessionId;
      lastAppliedSessionStartedAt = incomingStartedAt;
      lastAppliedRevision = -1;
      lastSeekAt = 0;
      lastSeekTarget = -1;
      lastRemotePaused = null;
      lastRemoteTime = -1;
      forceSeek = true;
      pendingState = null;
    }
    if (typeof s.revision === 'number' && s.revision <= lastAppliedRevision) return;
    lastAppliedRevision = typeof s.revision === 'number' ? s.revision : 0;
    pendingState = s;
    scheduleApply();
  };

  const attach = (v) => {
    if (!v || currentVideo === v) return;
    currentVideo = v;
    v.addEventListener('play', () => { if (isLeader) scheduleSendState(120); });
    v.addEventListener('pause', () => { if (isLeader) scheduleSendState(120); });
    v.addEventListener('seeking', () => { if (isLeader) scheduleSendState(120); });
    v.addEventListener('seeked', () => { if (isLeader) scheduleSendState(100); });
    v.addEventListener('ratechange', () => { if (isLeader) scheduleSendState(120); });
    v.addEventListener('loadedmetadata', () => { if (isLeader) scheduleSendState(150); });
    v.addEventListener('durationchange', () => { if (isLeader) scheduleSendState(150); });
    v.addEventListener('canplay', () => {
      if (isLeader) scheduleSendState(150);
      if (!isLeader && pendingState) scheduleApply();
      if (remotePausedIntent === false && v.paused) tryPlay();
    });
    v.addEventListener('timeupdate', () => {
      if (!isLeader) return;
      const now = Date.now();
      if (now - lastTimeSend < 1000) return;
      lastTimeSend = now;
      sendStateNow();
    });
    if (isLeader) scheduleSendState(200);
  };

  window.tongpin.onEvent((e) => {
    if (!e) return;
    if (e.type === 'video.active') {
      setActive(e.active === true);
      return;
    }
    if (e.type === 'video.snapshot' && e.state) {
      applySnapshot(e.state);
      return;
    }
    if (e.type === 'video.role') {
      setLeader(e.isLeader === true, e.videoEpoch);
      return;
    }
    if (e.type === 'video.state') {
      if (!isLeader && e.memberId !== window.__xinfangOwnId) apply(e);
      return;
    }
    if (e.type === 'video.control') {
      if (!isActive) return;
      if (e.memberId && e.memberId !== window.__xinfangOwnId) return;
      const v = currentVideo && currentVideo.isConnected ? currentVideo : (currentVideo = pickVideo());
      if (!v) return;
      if (e.action === 'toggle') { if (v.paused) v.play().catch(() => {}); else v.pause(); }
      else if (e.action === 'play') v.play().catch(() => {});
      else if (e.action === 'pause') v.pause();
      else if (e.action === 'seek' && typeof e.currentTime === 'number') v.currentTime = e.currentTime;
    }
  });

  const mo = new MutationObserver(() => { const v = pickVideo(); if (v && v !== currentVideo) attach(v); });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => { const v = pickVideo(); if (v) attach(v); }, 1200);
  setInterval(() => {
    if ((!currentVideo || !currentVideo.isConnected) && Date.now() - lastPickAt > 2500) {
      lastPickAt = Date.now();
      const v = pickVideo();
      if (v) attach(v);
    }
    if (!currentVideo || !currentVideo.isConnected) return;
    if (isLeader) {
      if (currentVideo.paused || currentVideo.readyState < 3 || Date.now() - lastTimeSend > 2000) sendStateNow();
    } else {
      if (pendingState) scheduleApply();
      if (remotePausedIntent === false && currentVideo.paused) tryPlay();
      if (remotePausedIntent === true && !pauseSeekDone && Math.abs(currentVideo.currentTime - lastRemoteTime) > 0.6) {
        if (seekIfNeeded(currentVideo, lastRemoteTime, 0.5, true, 0)) pauseSeekDone = true;
      }
    }
  }, 1000);

  window.tongpin.browserGetState().then((stateValue) => {
    const sync = stateValue && stateValue.sync;
    const leader = !!(sync && sync.enabled && sync.leaderId && sync.leaderId === stateValue.ownMemberId);
    const active = !!(stateValue && stateValue.activeTabId && window.__xinfangTabId && stateValue.activeTabId === window.__xinfangTabId);
    setActive(active);
    setLeader(leader, sync && sync.videoEpoch);
    const v = pickVideo();
    if (v) attach(v);
  }).catch(() => {});
  window.__xinfangSetVideoRole = (leader, epoch) => setLeader(leader === true, epoch);
  window.__xinfangSetVideoActive = (active) => setActive(active === true);
  window.__xinfangSetVideoSnapshot = (state) => applySnapshot(state);
})();`;

const DANMAKU_SCRIPT = `
(function () {
  if (window.__xinfangDanmaku) return;
  window.__xinfangDanmaku = true;
  var state = { enabled: false, ownId: '', ownName: '我', seen: {}, lane: 0, lastSend: 0, hasCustom: false, xr: 0, yr: 0, dragging: false, positionLoaded: false, stickerList: [], stickerShown: 48 };
  var settings = { position: 'top', opacity: 0.92, color: '#ffffff', speed: 1 };
  var settingsLoaded = false;
  var host = null, shadow = null, stage = null, bar = null, input = null, dragHandle = null;
  var stickerPanel = null, emojiPanel = null, settingsPanel = null, toast = null, toastTimer = 0;
  var BAR_POSITION_KEY = 'xinfang-danmaku-bar-v1';
  var SETTINGS_KEY = 'xinfang-danmaku-settings-v1';

  var makeId = function () {
    try {
      if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    } catch (e) {}
    return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  };

  var clamp = function (value, min, max) {
    if (!isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  };

  var loadSettings = function () {
    if (settingsLoaded) return;
    settingsLoaded = true;
    try {
      var raw = window.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (!saved) return;
      if (saved.position === 'top' || saved.position === 'middle' || saved.position === 'bottom') settings.position = saved.position;
      if (typeof saved.opacity === 'number') settings.opacity = clamp(saved.opacity, 0.2, 1);
      if (typeof saved.color === 'string' && /^#[0-9a-f]{6}$/i.test(saved.color)) settings.color = saved.color;
      if (typeof saved.speed === 'number') settings.speed = clamp(saved.speed, 0.5, 2);
    } catch (e) {}
  };

  var saveSettings = function () {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {}
  };

  var applySettings = function () {
    if (stage) {
      stage.style.opacity = String(settings.opacity);
      var items = stage.querySelectorAll('.item');
      for (var i = 0; i < items.length; i += 1) items[i].style.color = settings.color;
    }
    layoutStage();
  };

  var attachHost = function () {
    if (!host) return;
    var target = document.fullscreenElement;
    if (target && target.tagName === 'VIDEO') target = document.body;
    if (!target) target = document.body;
    if (target && host.parentNode !== target) target.appendChild(host);
  };

  var loadBarPosition = function () {
    if (state.positionLoaded) return;
    state.positionLoaded = true;
    try {
      var raw = window.localStorage.getItem(BAR_POSITION_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (saved && typeof saved.xr === 'number' && typeof saved.yr === 'number' && isFinite(saved.xr) && isFinite(saved.yr)) {
        state.hasCustom = true;
        state.xr = clamp(saved.xr, 0, 1);
        state.yr = clamp(saved.yr, 0, 1);
      }
    } catch (e) {}
  };

  var saveBarPosition = function () {
    try {
      window.localStorage.setItem(BAR_POSITION_KEY, JSON.stringify({ xr: state.xr, yr: state.yr }));
    } catch (e) {}
  };

  var barSize = function () {
    return { width: bar ? bar.offsetWidth : 0, height: bar ? bar.offsetHeight : 0 };
  };

  var placeBar = function () {
    if (!bar || state.dragging) return;
    var size = barSize();
    if (!size.width || !size.height) return;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var margin = 8;
    var maxX = Math.max(margin, vw - size.width - margin);
    var maxY = Math.max(margin, vh - size.height - margin);
    var x;
    var y;
    if (state.hasCustom) {
      x = margin + state.xr * Math.max(0, maxX - margin);
      y = margin + state.yr * Math.max(0, maxY - margin);
    } else {
      x = Math.round((vw - size.width) / 2);
      y = Math.round(vh - size.height - 86);
    }
    x = clamp(x, margin, maxX);
    y = clamp(y, margin, maxY);
    bar.style.left = x + 'px';
    bar.style.top = y + 'px';
    bar.style.bottom = 'auto';
    bar.style.transform = 'none';
    layoutStage();
  };

  var layoutStage = function () {
    if (!stage) return;
    var vh = window.innerHeight;
    var rect = bar ? bar.getBoundingClientRect() : null;
    var topLimit = 8;
    var bottomLimit = vh - 8;
    if (rect && rect.height > 0) {
      if (rect.top >= vh * 0.5) bottomLimit = Math.min(bottomLimit, Math.round(rect.top - 12));
      else topLimit = Math.max(topLimit, Math.round(rect.bottom + 12));
    }
    var available = Math.max(60, bottomLimit - topLimit);
    var height = Math.min(Math.round(vh * 0.3), available);
    var top = topLimit;
    if (settings.position === 'middle') top = topLimit + Math.round((available - height) / 2);
    else if (settings.position === 'bottom') top = bottomLimit - height;
    stage.style.top = Math.max(8, top) + 'px';
    stage.style.height = Math.max(60, height) + 'px';
    stage.style.opacity = String(settings.opacity);
  };

  var positionPanel = function (panel) {
    if (!panel || !bar || panel.style.display === 'none') return;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var rect = bar.getBoundingClientRect();
    var width = Math.round(Math.min(430, vw - 16));
    var spaceAbove = Math.max(0, rect.top - 16);
    var spaceBelow = Math.max(0, vh - rect.bottom - 16);
    var openBelow = spaceBelow >= spaceAbove;
    var available = openBelow ? spaceBelow : spaceAbove;
    panel.style.width = width + 'px';
    panel.style.maxHeight = Math.max(70, Math.min(240, available)) + 'px';
    panel.style.left = '0px';
    panel.style.top = '0px';
    panel.style.bottom = 'auto';
    panel.style.transform = 'none';
    var panelHeight = panel.offsetHeight || 0;
    var top = openBelow ? rect.bottom + 8 : rect.top - panelHeight - 8;
    top = clamp(top, 8, Math.max(8, vh - panelHeight - 8));
    var left = clamp(rect.left + rect.width / 2 - width / 2, 8, Math.max(8, vw - width - 8));
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  };

  var positionToast = function () {
    if (!toast || !bar || toast.style.display === 'none') return;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var rect = bar.getBoundingClientRect();
    toast.style.maxWidth = Math.max(80, vw - 16) + 'px';
    toast.style.whiteSpace = 'normal';
    var width = toast.offsetWidth || 0;
    var height = toast.offsetHeight || 0;
    var top = rect.top - height - 10;
    if (top < 8) top = Math.min(vh - height - 8, rect.bottom + 10);
    var left = clamp(rect.left + rect.width / 2 - width / 2, 8, Math.max(8, vw - width - 8));
    toast.style.left = left + 'px';
    toast.style.top = top + 'px';
    toast.style.bottom = 'auto';
    toast.style.transform = 'none';
  };

  var layoutAll = function () {
    placeBar();
    layoutStage();
    if (emojiPanel && emojiPanel.style.display === 'grid') positionPanel(emojiPanel);
    if (stickerPanel && stickerPanel.style.display === 'grid') positionPanel(stickerPanel);
    if (settingsPanel && settingsPanel.style.display === 'grid') positionPanel(settingsPanel);
    positionToast();
  };

  var updateSettingsPanel = function () {
    if (!settingsPanel) return;
    var positionButtons = settingsPanel.querySelectorAll('[data-position]');
    for (var i = 0; i < positionButtons.length; i += 1) {
      positionButtons[i].classList.toggle('active', positionButtons[i].getAttribute('data-position') === settings.position);
    }
    var opacityRange = settingsPanel.querySelector('.opacity-range');
    if (opacityRange) opacityRange.value = String(Math.round(settings.opacity * 100));
    var opacityValue = settingsPanel.querySelector('.opacity-value');
    if (opacityValue) opacityValue.textContent = Math.round(settings.opacity * 100) + '%';
    var speedRange = settingsPanel.querySelector('.speed-range');
    if (speedRange) speedRange.value = String(settings.speed);
    var speedValue = settingsPanel.querySelector('.speed-value');
    if (speedValue) speedValue.textContent = settings.speed.toFixed(1) + 'x';
    var swatches = settingsPanel.querySelectorAll('[data-color]');
    for (var j = 0; j < swatches.length; j += 1) {
      swatches[j].classList.toggle('active', String(swatches[j].getAttribute('data-color')).toLowerCase() === settings.color.toLowerCase());
    }
    var colorInput = settingsPanel.querySelector('.color-input');
    if (colorInput) colorInput.value = settings.color;
  };

  var initializeSettingsPanel = function () {
    if (!settingsPanel || settingsPanel.dataset.ready === '1') return;
    settingsPanel.dataset.ready = '1';
    settingsPanel.innerHTML = '<div class="settings-title">弹幕设置</div>' +
      '<div class="settings-row"><div class="settings-head"><span>出现位置</span></div>' +
      '<div class="segmented"><button data-position="top">顶部</button><button data-position="middle">居中</button><button data-position="bottom">底部</button></div></div>' +
      '<div class="settings-row"><div class="settings-head"><span>透明度</span><span class="settings-value opacity-value">92%</span></div>' +
      '<input class="opacity-range" type="range" min="20" max="100" step="1" /></div>' +
      '<div class="settings-row"><div class="settings-head"><span>文字颜色</span></div><div class="swatches">' +
      '<button data-color="#ffffff" title="白色" style="background:#ffffff"></button>' +
      '<button data-color="#ffd166" title="黄色" style="background:#ffd166"></button>' +
      '<button data-color="#ff9ecd" title="粉色" style="background:#ff9ecd"></button>' +
      '<button data-color="#7bdff2" title="蓝色" style="background:#7bdff2"></button>' +
      '<button data-color="#a7f3d0" title="绿色" style="background:#a7f3d0"></button>' +
      '<button data-color="#ffb86b" title="橙色" style="background:#ffb86b"></button>' +
      '<input class="color-input" type="color" title="自定义颜色" /></div></div>' +
      '<div class="settings-row"><div class="settings-head"><span>速度</span><span class="settings-value speed-value">1.0x</span></div>' +
      '<input class="speed-range" type="range" min="0.5" max="2" step="0.1" /></div>' +
      '<div class="settings-actions"><button class="import-settings">导入 GIF/图片</button><button class="reset-settings">恢复默认</button></div>';
    var positionButtons = settingsPanel.querySelectorAll('[data-position]');
    for (var i = 0; i < positionButtons.length; i += 1) {
      positionButtons[i].onclick = function () {
        settings.position = this.getAttribute('data-position');
        applySettings();
        saveSettings();
        updateSettingsPanel();
      };
    }
    var opacityRange = settingsPanel.querySelector('.opacity-range');
    if (opacityRange) opacityRange.oninput = function () {
      settings.opacity = clamp(Number(this.value) / 100, 0.2, 1);
      applySettings();
      saveSettings();
      updateSettingsPanel();
    };
    var speedRange = settingsPanel.querySelector('.speed-range');
    if (speedRange) speedRange.oninput = function () {
      settings.speed = clamp(Number(this.value), 0.5, 2);
      saveSettings();
      updateSettingsPanel();
    };
    var swatches = settingsPanel.querySelectorAll('[data-color]');
    for (var j = 0; j < swatches.length; j += 1) {
      swatches[j].onclick = function () {
        settings.color = this.getAttribute('data-color');
        applySettings();
        saveSettings();
        updateSettingsPanel();
      };
    }
    var colorInput = settingsPanel.querySelector('.color-input');
    if (colorInput) colorInput.oninput = function () {
      if (/^#[0-9a-f]{6}$/i.test(this.value)) {
        settings.color = this.value;
        applySettings();
        saveSettings();
        updateSettingsPanel();
      }
    };
    var importButton = settingsPanel.querySelector('.import-settings');
    if (importButton) importButton.onclick = function () {
      window.tongpin.importStickers(false).then(function (list) {
        showToast('已导入表情，共 ' + (list ? list.length : 0) + ' 个');
      }).catch(function (error) {
        showToast(error && error.message ? error.message : '导入表情失败');
      });
    };
    var resetButton = settingsPanel.querySelector('.reset-settings');
    if (resetButton) resetButton.onclick = function () {
      settings.position = 'top';
      settings.opacity = 0.92;
      settings.color = '#ffffff';
      settings.speed = 1;
      applySettings();
      saveSettings();
      updateSettingsPanel();
      showToast('弹幕设置已恢复默认');
    };
    updateSettingsPanel();
  };

  var toggleSettingsPanel = function () {
    emojiPanel.style.display = 'none';
    stickerPanel.style.display = 'none';
    var open = settingsPanel.style.display === 'grid';
    settingsPanel.style.display = open ? 'none' : 'grid';
    if (open) return;
    initializeSettingsPanel();
    updateSettingsPanel();
    positionPanel(settingsPanel);
  };

  var update = function () {
    if (!host) return;
    var hasVideo = !!document.querySelector('video');
    var show = hasVideo;
    host.style.display = show ? 'block' : 'none';
    if (bar) bar.classList.toggle('sync-off', !state.enabled);
    if (show) {
      attachHost();
      requestAnimationFrame(function () { layoutAll(); });
    }
  };

  var showToast = function (message) {
    if (!toast) return;
    toast.textContent = message;
    toast.style.display = 'block';
    positionToast();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.style.display = 'none'; }, 2800);
  };

  var ensure = function () {
    loadBarPosition();
    loadSettings();
    if (host && host.isConnected) { update(); return; }
    if (!host) {
      host = document.createElement('div');
      host.id = 'xinfang-danmaku-host';
      host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:none;';
      shadow = host.attachShadow({ mode: 'open' });
      var style = document.createElement('style');
      style.textContent = [
        ':host{font-family:"Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;}',
        '.root{position:fixed;inset:0;pointer-events:none;}',
        '.stage{position:absolute;left:0;top:8%;width:100%;height:46%;overflow:hidden;pointer-events:none;}',
        '.item{position:absolute;left:100%;display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;background:rgba(20,18,22,.64);color:#fff;font-size:14px;line-height:1.3;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.65);will-change:transform;animation-name:xf-fly;animation-timing-function:linear;animation-fill-mode:forwards;}',
        '.item.own{background:rgba(224,116,92,.84);}',
        '.item .nick{font-size:11px;opacity:.78;}',
        '.item img{height:46px;max-width:150px;object-fit:contain;border-radius:6px;display:block;}',
        '@keyframes xf-fly{from{transform:translateX(0);}to{transform:translateX(-165vw);}}',
        '.bar{position:absolute;left:50%;bottom:86px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;width:min(540px,92vw);padding:6px;border-radius:999px;background:rgba(25,22,28,.8);border:1px solid rgba(255,255,255,.18);box-shadow:0 8px 28px rgba(0,0,0,.35);pointer-events:auto;box-sizing:border-box;}',
        '.bar input{flex:1;min-width:50px;height:32px;border:0;outline:0;border-radius:999px;padding:0 12px;background:rgba(255,255,255,.12);color:#fff;font-size:13px;box-sizing:border-box;}',
        '.bar input::placeholder{color:rgba(255,255,255,.55);}',
        '.bar button{flex:0 0 auto;height:32px;border:0;border-radius:999px;padding:0 10px;background:rgba(255,255,255,.14);color:#fff;font-size:12px;cursor:pointer;}',
        '.bar button:hover{background:rgba(255,255,255,.24);}',
        '.bar .drag{cursor:grab;width:28px;padding:0;font-size:16px;letter-spacing:-2px;opacity:.82;touch-action:none;}',
        '.bar .drag:active{cursor:grabbing;}',
        '.bar .sync-toggle{display:none;background:#e0745c;color:#fff;font-size:11px;padding:0 8px;}',
        '.bar.sync-off .sync-toggle{display:block;}',
        '.bar .send{background:#e0745c;}',
        '.bar .mini{display:none;padding:0 10px;}',
        '.bar.collapsed{width:auto;}',
        '.bar.collapsed .mini{display:block;}',
        '.bar.collapsed input,.bar.collapsed .emoji,.bar.collapsed .gif,.bar.collapsed .settings,.bar.collapsed .send,.bar.collapsed .collapse{display:none;}',
        '.panel{position:absolute;left:0;top:0;width:min(430px,92vw);max-height:220px;overflow-y:auto;display:none;grid-template-columns:repeat(6,1fr);gap:6px;padding:8px;border-radius:12px;background:rgba(25,22,28,.95);border:1px solid rgba(255,255,255,.18);pointer-events:auto;box-sizing:border-box;}',
        '.panel button{height:54px;border:1px solid rgba(255,255,255,.12);border-radius:8px;background:rgba(255,255,255,.06);padding:2px;cursor:pointer;box-sizing:border-box;}',
        '.panel button:hover{border-color:#e0745c;}',
        '.panel img{width:100%;height:100%;object-fit:contain;display:block;}',
        '.panel .empty{grid-column:1/-1;color:rgba(255,255,255,.62);font-size:12px;text-align:center;padding:14px 6px;line-height:1.6;}',
        '.emoji-panel button{font-size:20px;height:42px;}',
        '.settings-panel{grid-template-columns:1fr;gap:10px;padding:12px;}',
        '.settings-panel .settings-title{color:#fff;font-size:13px;font-weight:700;letter-spacing:.02em;}',
        '.settings-panel .settings-row{display:flex;flex-direction:column;gap:6px;color:rgba(255,255,255,.72);font-size:12px;}',
        '.settings-panel .settings-head{display:flex;align-items:center;justify-content:space-between;color:rgba(255,255,255,.86);}',
        '.settings-panel .settings-value{color:#e0745c;font-weight:700;}',
        '.settings-panel .segmented{display:flex;gap:6px;}',
        '.settings-panel .segmented button{flex:1;height:30px;padding:0;font-size:12px;}',
        '.settings-panel .segmented button.active{background:#e0745c;color:#fff;}',
        '.settings-panel input[type=range]{width:100%;height:18px;accent-color:#e0745c;cursor:pointer;}',
        '.settings-panel .swatches{display:flex;align-items:center;gap:7px;flex-wrap:wrap;}',
        '.settings-panel .swatches button{width:24px;height:24px;padding:0;border:2px solid transparent;border-radius:50%;}',
        '.settings-panel .swatches button.active{border-color:#fff;box-shadow:0 0 0 2px #e0745c;}',
        '.settings-panel .color-input{width:32px;height:26px;padding:0;border:1px solid rgba(255,255,255,.25);border-radius:6px;background:transparent;cursor:pointer;}',
        '.settings-panel .settings-actions{display:flex;gap:6px;justify-content:flex-end;padding-top:2px;}',
        '.settings-panel .settings-actions button{height:30px;padding:0 10px;font-size:12px;}',
        '.settings-panel .settings-actions .reset-settings{background:rgba(255,255,255,.08);}',
        '.sticker-panel .sticker-import{grid-column:1/-1;height:34px;font-size:12px;color:rgba(255,255,255,.82);}',
        '.sticker-panel .sticker-item{position:relative;}',
        '.sticker-panel .sticker-del{position:absolute;top:1px;right:1px;width:16px;height:16px;border-radius:50%;background:rgba(0,0,0,.7);color:#fff;font-size:12px;line-height:16px;text-align:center;opacity:0;pointer-events:none;}',
        '.sticker-panel .sticker-item:hover .sticker-del{opacity:1;pointer-events:auto;}',
        '.sticker-panel .sticker-more{grid-column:1/-1;height:32px;font-size:12px;color:rgba(255,255,255,.82);}',
        '.bar .settings{font-size:14px;padding:0 9px;}',
        '.bar.drop{border-color:#e0745c;box-shadow:0 0 0 2px rgba(224,116,92,.35),0 8px 28px rgba(0,0,0,.4);}',
        '.toast{position:absolute;left:0;top:0;padding:7px 12px;border-radius:8px;background:rgba(0,0,0,.8);color:#fff;font-size:12px;pointer-events:none;display:none;white-space:nowrap;}',
        '@media (max-width:360px){.bar{gap:4px;padding:4px;}.bar .drag{width:22px;}.bar button{padding:0 7px;}}'
      ].join('');
      var root = document.createElement('div');
      root.className = 'root';
      root.innerHTML = '<div class="stage"></div>' +
        '<div class="bar"><button class="drag" title="按住拖动；双击复位">⠿</button>' +
        '<button class="sync-toggle" title="点击开启视频同步">未同步</button>' +
        '<button class="mini" title="展开弹幕输入">弹幕</button>' +
        '<input class="text" maxlength="80" placeholder="发条弹幕…" />' +
        '<button class="emoji" title="Emoji">😊</button>' +
        '<button class="gif" title="GIF 表情包">GIF</button>' +
        '<button class="settings" title="弹幕设置">⚙</button>' +
        '<button class="send">发送</button>' +
        '<button class="collapse" title="收起">—</button></div>' +
        '<div class="panel sticker-panel"></div>' +
        '<div class="panel emoji-panel"></div>' +
        '<div class="panel settings-panel"></div>' +
        '<div class="toast"></div>';
      shadow.appendChild(style);
      shadow.appendChild(root);
      stage = root.querySelector('.stage');
      bar = root.querySelector('.bar');
      input = root.querySelector('.text');
      dragHandle = root.querySelector('.drag');
      stickerPanel = root.querySelector('.sticker-panel');
      emojiPanel = root.querySelector('.emoji-panel');
      settingsPanel = root.querySelector('.settings-panel');
      toast = root.querySelector('.toast');

      var stop = function (event) { event.stopPropagation(); };
      bar.addEventListener('click', stop);
      bar.addEventListener('mousedown', stop);
      bar.addEventListener('pointerdown', stop);
      stickerPanel.addEventListener('click', stop);
      emojiPanel.addEventListener('click', stop);
      settingsPanel.addEventListener('click', stop);

      var relayout = function () {
        requestAnimationFrame(function () {
          layoutAll();
        });
      };

      root.querySelector('.collapse').onclick = function () {
        bar.classList.toggle('collapsed');
        relayout();
      };
      root.querySelector('.mini').onclick = function () {
        bar.classList.remove('collapsed');
        input.focus();
        relayout();
      };
      root.querySelector('.send').onclick = function () { sendText(); };
      root.querySelector('.emoji').onclick = function () { toggleEmojiPanel(); };
      root.querySelector('.gif').onclick = function () { toggleStickerPanel(); };
      root.querySelector('.settings').onclick = function () { toggleSettingsPanel(); };
      root.querySelector('.sync-toggle').onclick = function () {
        var button = this;
        button.disabled = true;
        button.textContent = '开启中…';
        window.tongpin.browserSetSync(true).then(function () {
          state.enabled = true;
          bar.classList.remove('collapsed');
          update();
          showToast('视频同步已开启');
        }).catch(function (error) {
          button.disabled = false;
          button.textContent = '未同步';
          showToast(error && error.message ? error.message : '开启同步失败');
        });
      };

      dragHandle.addEventListener('dblclick', function (event) {
        event.preventDefault();
        event.stopPropagation();
        state.hasCustom = false;
        state.xr = 0;
        state.yr = 0;
        bar.classList.remove('collapsed');
        try { window.localStorage.removeItem(BAR_POSITION_KEY); } catch (e) {}
        relayout();
      });

      dragHandle.addEventListener('pointerdown', function (event) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        var startX = event.clientX;
        var startY = event.clientY;
        var startRect = bar.getBoundingClientRect();
        var startLeft = startRect.left;
        var startTop = startRect.top;
        var oldUserSelect = document.body.style.userSelect;
        state.dragging = true;
        emojiPanel.style.display = 'none';
        stickerPanel.style.display = 'none';
        settingsPanel.style.display = 'none';
        document.body.style.userSelect = 'none';
        try { dragHandle.setPointerCapture(event.pointerId); } catch (e) {}

        var move = function (moveEvent) {
          var size = barSize();
          var vw = window.innerWidth;
          var vh = window.innerHeight;
          var margin = 8;
          var maxX = Math.max(margin, vw - size.width - margin);
          var maxY = Math.max(margin, vh - size.height - margin);
          var x = clamp(startLeft + moveEvent.clientX - startX, margin, maxX);
          var y = clamp(startTop + moveEvent.clientY - startY, margin, maxY);
          bar.style.left = x + 'px';
          bar.style.top = y + 'px';
          bar.style.bottom = 'auto';
          bar.style.transform = 'none';
          layoutStage();
        };

        var finish = function () {
          if (!state.dragging) return;
          state.dragging = false;
          document.body.style.userSelect = oldUserSelect;
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', finish);
          window.removeEventListener('pointercancel', finish);
          window.removeEventListener('blur', finish);
          try { dragHandle.releasePointerCapture(event.pointerId); } catch (e) {}
          var size = barSize();
          var maxX = Math.max(8, window.innerWidth - size.width - 8);
          var maxY = Math.max(8, window.innerHeight - size.height - 8);
          var x = parseFloat(bar.style.left);
          var y = parseFloat(bar.style.top);
          if (!isFinite(x)) x = 8;
          if (!isFinite(y)) y = 8;
          if (x < 24) x = 8; else if (x > maxX - 16) x = maxX;
          if (y < 24) y = 8; else if (y > maxY - 16) y = maxY;
          x = clamp(x, 8, maxX);
          y = clamp(y, 8, maxY);
          bar.style.left = x + 'px';
          bar.style.top = y + 'px';
          state.hasCustom = true;
          state.xr = clamp((x - 8) / Math.max(1, maxX - 8), 0, 1);
          state.yr = clamp((y - 8) / Math.max(1, maxY - 8), 0, 1);
          saveBarPosition();
          layoutStage();
          positionToast();
        };

        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
        window.addEventListener('blur', finish);
      });

      input.addEventListener('keydown', function (event) {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          sendText();
        }
      });
      input.addEventListener('keyup', stop);
      input.addEventListener('keypress', stop);

      bar.addEventListener('dragenter', function (event) {
        if (!hasFileDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        bar.classList.add('drop');
      });
      bar.addEventListener('dragover', function (event) {
        if (!hasFileDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
        bar.classList.add('drop');
      });
      bar.addEventListener('dragleave', function (event) {
        if (!hasFileDrag(event)) return;
        event.stopPropagation();
        bar.classList.remove('drop');
      });
      bar.addEventListener('drop', function (event) {
        if (!hasFileDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        bar.classList.remove('drop');
        var files = event.dataTransfer.files;
        if (files && files.length) importDanmakuFiles(files);
      });
    }
    attachHost();
    update();
    requestAnimationFrame(function () { layoutAll(); });
  };

  var sendText = function () {
    if (!input) return;
    var value = (input.value || '').trim();
    if (!value) return;
    if (value.length > 80) value = value.slice(0, 80);
    input.value = '';
    send({ kind: 'text', text: value });
    input.focus();
  };

  var send = function (payload) {
    if (!state.enabled) { showToast('请先在浏览器侧栏开启同步'); return; }
    var now = Date.now();
    if (now - state.lastSend < 220) return;
    state.lastSend = now;
    var message = {
      id: makeId(),
      memberId: state.ownId,
      nickname: state.ownName,
      kind: payload.kind,
      text: payload.text,
      sticker: payload.sticker,
      stickerName: payload.stickerName,
      sentAt: now
    };
    render(message);
    var packet = { type: 'danmaku.send', id: message.id, kind: message.kind };
    if (message.text) packet.text = message.text;
    if (message.sticker) packet.sticker = message.sticker;
    if (message.stickerName) packet.stickerName = message.stickerName;
    window.tongpin.send(packet).catch(function (error) {
      showToast(error && error.message ? '弹幕发送失败：' + error.message : '弹幕发送失败');
    });
  };

  var hasFileDrag = function (event) {
    return !!(event.dataTransfer && event.dataTransfer.types && Array.prototype.indexOf.call(event.dataTransfer.types, 'Files') >= 0);
  };

  var importDanmakuFiles = function (files) {
    var paths = [];
    for (var i = 0; i < files.length; i += 1) {
      try {
        var filePath = window.tongpin.getFilePath(files[i]);
        if (filePath) paths.push(filePath);
      } catch (e) {}
    }
    if (!paths.length) {
      showToast('无法读取拖入文件的路径');
      return;
    }
    window.tongpin.importStickerFiles(paths).then(function (result) {
      if (!result || !result.added || !result.added.length) {
        showToast('只支持图片或 GIF 表情');
        return;
      }
      var sticker = result.added[0];
      return window.tongpin.readStickerData(sticker.id).then(function (data) {
        send({ kind: 'sticker', sticker: data.dataUrl, stickerName: data.name });
        showToast(result.added.length > 1 ? '已导入 ' + result.added.length + ' 个表情，发送第一个' : '已导入并发送表情');
      });
    }).catch(function (error) {
      showToast(error && error.message ? error.message : '导入弹幕表情失败');
    });
  };

  var render = function (message) {
    if (!stage || !message || !message.id || state.seen[message.id]) return;
    state.seen[message.id] = true;
    var item = document.createElement('div');
    item.className = 'item' + (message.memberId && message.memberId === state.ownId ? ' own' : '');
    var nick = document.createElement('span');
    nick.className = 'nick';
    nick.textContent = (message.nickname || '对方') + '：';
    item.appendChild(nick);
    if (message.kind === 'sticker' && message.sticker) {
      var image = document.createElement('img');
      image.src = message.sticker;
      image.alt = message.stickerName || '表情';
      item.appendChild(image);
    } else {
      var content = document.createElement('span');
      content.textContent = message.text || '';
      item.appendChild(content);
    }
    var laneHeight = 36;
    var lanes = Math.max(3, Math.floor(stage.clientHeight / laneHeight) || 5);
    item.style.top = ((state.lane % lanes) * laneHeight) + 'px';
    item.style.color = settings.color;
    state.lane += 1;
    item.style.animationDuration = ((9 + Math.random() * 4) / settings.speed).toFixed(2) + 's';
    stage.appendChild(item);
    item.addEventListener('animationend', function () { item.remove(); });
    if (stage.children.length > 80) stage.removeChild(stage.firstChild);
  };

  var toggleEmojiPanel = function () {
    stickerPanel.style.display = 'none';
    settingsPanel.style.display = 'none';
    var open = emojiPanel.style.display === 'grid';
    emojiPanel.style.display = open ? 'none' : 'grid';
    if (open) return;
    emojiPanel.innerHTML = '';
    ['😊', '😌', '😆', '😣', '🥺', '😂', '🥰', '😍', '😘', '😅', '😴', '🤔', '😭', '😡', '👍', '❤️', '🌙', '🌸', '☀️', '🎉'].forEach(function (emoji) {
      var button = document.createElement('button');
      button.textContent = emoji;
      button.onclick = function () {
        emojiPanel.style.display = 'none';
        send({ kind: 'emoji', text: emoji });
      };
      emojiPanel.appendChild(button);
    });
    positionPanel(emojiPanel);
  };

  var renderStickerList = function (list, reset) {
    if (reset) state.stickerShown = 48;
    list = Array.isArray(list) ? list : [];
    state.stickerList = list;
    stickerPanel.innerHTML = '';
    var importButton = document.createElement('button');
    importButton.className = 'sticker-import';
    importButton.textContent = '＋ 导入图片/GIF 表情';
    importButton.onclick = function () {
      importButton.disabled = true;
      window.tongpin.importStickers(false).then(function (updated) {
        showToast('已导入表情，共 ' + (updated ? updated.length : 0) + ' 个');
        renderStickerList(updated || [], true);
      }).catch(function (error) {
        importButton.disabled = false;
        showToast(error && error.message ? error.message : '导入表情失败');
      });
    };
    stickerPanel.appendChild(importButton);
    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '还没有自定义表情，点上方导入，或把图片/GIF 直接拖到这里';
      stickerPanel.appendChild(empty);
      positionPanel(stickerPanel);
      return;
    }
    var shown = Math.min(state.stickerShown, list.length);
    list.slice(0, shown).forEach(function (sticker, index) {
      var button = document.createElement('button');
      button.className = 'sticker-item';
      button.title = sticker.name + '（右键可删除）';
      var large = (Number(sticker.size) || 0) > 1_500_000;
      var image = null;
      if (large) {
        button.textContent = (sticker.name || '表情').slice(0, 8);
        button.style.color = '#fff';
        button.style.fontSize = '11px';
      } else {
        image = document.createElement('img');
        image.alt = '';
        button.appendChild(image);
      }
      var remove = document.createElement('span');
      remove.className = 'sticker-del';
      remove.textContent = '×';
      remove.title = '删除这个表情';
      remove.onclick = function (event) {
        event.stopPropagation();
        window.tongpin.removeSticker(sticker.id).then(function (updated) {
          renderStickerList(updated || [], true);
          showToast('已删除表情');
        }).catch(function (error) {
          showToast(error && error.message ? error.message : '删除表情失败');
        });
      };
      button.appendChild(remove);
      button.oncontextmenu = function (event) {
        event.preventDefault();
        event.stopPropagation();
        window.tongpin.removeSticker(sticker.id).then(function (updated) {
          renderStickerList(updated || [], true);
          showToast('已删除表情');
        }).catch(function (error) {
          showToast(error && error.message ? error.message : '删除表情失败');
        });
      };
      button.onclick = function () {
        window.tongpin.readStickerData(sticker.id).then(function (data) {
          stickerPanel.style.display = 'none';
          send({ kind: 'sticker', sticker: data.dataUrl, stickerName: data.name });
        }).catch(function (error) {
          showToast(error && error.message ? error.message : '表情发送失败');
        });
      };
      stickerPanel.appendChild(button);
      if (image) {
        setTimeout(function () {
          window.tongpin.readStickerData(sticker.id).then(function (data) {
            image.src = data.dataUrl;
          }).catch(function () {
            image.remove();
            button.textContent = (sticker.name || '表情').slice(0, 6);
            button.style.color = '#fff';
            button.style.fontSize = '11px';
            button.appendChild(remove);
          });
        }, Math.min(index, 24) * 30);
      }
    });
    if (shown < list.length) {
      var more = document.createElement('button');
      more.className = 'sticker-more';
      more.textContent = '加载更多（' + shown + '/' + list.length + '）';
      more.onclick = function () {
        state.stickerShown += 48;
        renderStickerList(state.stickerList, false);
      };
      stickerPanel.appendChild(more);
    }
    positionPanel(stickerPanel);
  };

  var toggleStickerPanel = function () {
    emojiPanel.style.display = 'none';
    settingsPanel.style.display = 'none';
    var open = stickerPanel.style.display === 'grid';
    stickerPanel.style.display = open ? 'none' : 'grid';
    if (open) return;
    stickerPanel.innerHTML = '<div class="empty">正在读取表情包…</div>';
    positionPanel(stickerPanel);
    window.tongpin.listStickers().then(function (list) {
      renderStickerList(list || [], true);
    }).catch(function () {
      stickerPanel.innerHTML = '<div class="empty">读取表情包失败</div>';
      positionPanel(stickerPanel);
    });
  };

  window.tongpin.onEvent(function (event) {
    if (!event) return;
    if (event.type === 'danmaku.message') render(event);
    if (event.type === 'stickers.updated' && Array.isArray(event.stickers)) {
      state.stickerList = event.stickers;
      if (stickerPanel && stickerPanel.style.display === 'grid') {
        renderStickerList(event.stickers, true);
      }
    }
    if (event.type === 'browser.syncState' && event.sync) {
      state.enabled = event.sync.enabled === true;
      update();
    }
  });

  document.addEventListener('fullscreenchange', function () {
    attachHost();
    setTimeout(function () { layoutAll(); }, 80);
  });
  window.addEventListener('resize', function () {
    setTimeout(function () { attachHost(); layoutAll(); }, 80);
  });
  setInterval(function () { ensure(); }, 1500);

  window.tongpin.browserGetState().then(function (stateValue) {
    state.ownId = stateValue.ownMemberId || '';
    var own = (stateValue.members || []).filter(function (member) { return member.isSelf; })[0];
    state.ownName = own ? own.nickname : '我';
    state.enabled = !!(stateValue.sync && stateValue.sync.enabled);
    ensure();
    update();
    if (state.enabled) showToast('弹幕已就绪：文字、Emoji、GIF 表情包');
  }).catch(function () {
    ensure();
  });
})();
`;

function createBrowserTab(url: string): string {
  const tabId = `tab-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
  const view = new WebContentsView({
    webPreferences: {
      partition: "persist:browser",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: "no-user-gesture-required",
      backgroundThrottling: false,
      preload: join(__dirname, "../preload/index.cjs"),
    },
  });
  view.setBackgroundColor("#f7f3ee");
  browserTabs.set(tabId, view);
  setBrowserTabLoading(tabId, true);
  view.webContents.on("did-start-loading", () => {
    // 子资源/播放器刷新也会触发 loading 事件，只有主框架真正导航时才隐藏页面，避免播放时闪烁。
    if (view.webContents.isLoadingMainFrame()) setBrowserTabLoading(tabId, true);
  });
  view.webContents.on("did-stop-loading", () => {
    if (!view.webContents.isLoadingMainFrame()) setBrowserTabLoading(tabId, false);
  });
  view.webContents.setWindowOpenHandler(({ url: u }) => {
    if (isAllowedBrowserUrl(u)) {
      activateTab(createBrowserTab(u));
      return { action: "deny" };
    }
    notifyBlockedProtocol(u);
    return { action: "deny" };
  });
  view.webContents.on("did-navigate", (_e, u) => {
    publishBrowser({ type: "browser.didNavigate", tabId, url: u, title: view.webContents.getTitle() });
    if (browserFullscreenTabId === tabId) setBrowserFullscreenState(tabId, false);
    syncBrowserNavigation(tabId, u);
  });
  view.webContents.on("did-navigate-in-page", (_e, u, isMainFrame) => {
    if (!isMainFrame) return;
    publishBrowser({ type: "browser.didNavigate", tabId, url: u, title: view.webContents.getTitle() });
    syncBrowserNavigation(tabId, u);
  });
  view.webContents.on("enter-html-full-screen", () => setBrowserFullscreenState(tabId, true));
  view.webContents.on("leave-html-full-screen", () => setBrowserFullscreenState(tabId, false));
  view.webContents.on("page-title-updated", (_e, title) => {
    publishBrowser({ type: "browser.titleUpdated", tabId, title });
  });
  view.webContents.on("page-favicon-updated", (_e, favicons) => {
    publishBrowser({ type: "browser.faviconUpdated", tabId, favicon: favicons[0] ?? "" });
  });
  view.webContents.on("did-finish-load", () => {
    setBrowserTabLoading(tabId, false);
    void view.webContents.executeJavaScript(`window.__xinfangTabId = ${JSON.stringify(tabId)}; window.__xinfangOwnId = ${JSON.stringify(parsedSession?.memberId ?? "")}; window.__xinfangOwnName = ${JSON.stringify(parsedSession?.nickname ?? "")};`)
      .then(() => view.webContents.executeJavaScript(VIDEO_SYNC_SCRIPT))
      .catch(() => {});
    void view.webContents.executeJavaScript(DANMAKU_SCRIPT).catch(() => {});
    setTimeout(() => {
      const target = browserTabs.get(tabId);
      if (!target || target.webContents.isDestroyed()) return;
      const active = browserActiveTabId === tabId;
      target.webContents.send("tongpin:event", { type: "video.active", active });
      void target.webContents.executeJavaScript(`window.__xinfangSetVideoActive && window.__xinfangSetVideoActive(${active ? "true" : "false"})`).catch(() => {});
      if (active) publishVideoRole();
    }, 350);
    setTimeout(() => {
      if (browserTabs.get(tabId) && browserActiveTabId === tabId && Date.now() >= browserVideoCooldownUntil) {
        sendActiveVideoSnapshot();
      }
    }, 1100);
  });
  view.webContents.on("did-fail-load", (_event, errorCode, errorDescription, failedUrl, isMainFrame) => {
    if (!isMainFrame) return;
    setBrowserTabLoading(tabId, false);
    publishBrowser({ type: "browser.loadFailed", tabId, url: failedUrl, message: errorDescription, code: errorCode });
  });
  view.webContents.loadURL(url).catch(() => {
    setBrowserTabLoading(tabId, false);
    publishBrowser({ type: "browser.loadFailed", tabId, url });
  });
  return tabId;
}

function broadcastTabs(): void {
  if (socket?.readyState !== WebSocket.OPEN) return;
  const tabs = [...browserTabs.entries()].map(([tabId, view]) => ({
    tabId,
    url: view.webContents.getURL(),
    title: view.webContents.getTitle(),
  }));
  socket.send(JSON.stringify({ type: "browser.tabs", tabs }));
}

function createBrowserWindow(): void {
  if (browserWindow && !browserWindow.isDestroyed()) {
    browserWindow.show();
    browserWindow.focus();
    return;
  }
  browserWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 960,
    minHeight: 640,
    autoHideMenuBar: true,
    backgroundColor: "#f7f3ee",
    icon: appAsset("branding", "app-icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  browserWindow.on("resize", layoutBrowserView);
  browserWindow.on("enter-full-screen", layoutBrowserView);
  browserWindow.on("leave-full-screen", () => {
    if (browserFullscreenTabId) {
      browserFullscreenTabId = undefined;
      browserFullscreenRestore = false;
      if (browserWindow && !browserWindow.isDestroyed()) {
        browserWindow.webContents.send("tongpin:event", { type: "browser.htmlFullscreen", fullscreen: false });
      }
    }
    layoutBrowserView();
  });
  browserWindow.on("closed", () => {
    const wasOpen = !!browserWindow;
    browserWindow = undefined;
    browserView = undefined;
    browserActiveTabId = undefined;
    browserFullscreenTabId = undefined;
    browserFullscreenRestore = false;
    browserVideoSwitchGeneration += 1;
    browserVideoCooldownUntil = 0;
    if (browserVideoSwitchTimer) {
      clearTimeout(browserVideoSwitchTimer);
      browserVideoSwitchTimer = undefined;
    }
    lastRoomVideoState = undefined;
    browserNavigationSignatures.clear();
    for (const timer of browserNavigationTimers.values()) clearTimeout(timer);
    browserNavigationTimers.clear();
    browserLoadingTabs.clear();
    for (const timer of browserLoadingTimers.values()) clearTimeout(timer);
    browserLoadingTimers.clear();
    for (const view of browserTabs.values()) view.webContents.close();
    browserTabs.clear();
    browserSyncEnabled = false;
    browserLeaderId = undefined;
    if (wasOpen && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "browser.closed" }));
  });
  void browserWindow.loadFile(join(__dirname, "../renderer/browser.html"));
  const defaultPage = store.get("browserDefaultPage", "https://www.bilibili.com");
  activateTab(createBrowserTab(defaultPage));
}

function createSettingsWindow(): void {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 720,
    height: 640,
    minWidth: 560,
    minHeight: 480,
    title: "设置 - 心房",
    autoHideMenuBar: true,
    backgroundColor: "#fbf8f4",
    icon: appAsset("branding", "app-icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  void settingsWindow.loadFile(join(__dirname, "../renderer/settings.html"));
  settingsWindow.on("closed", () => { settingsWindow = undefined; });
}

function createAnnouncementWindow(): void {
  if (announcementWindow && !announcementWindow.isDestroyed()) {
    announcementWindow.show();
    announcementWindow.focus();
    return;
  }
  announcementWindow = new BrowserWindow({
    width: 440,
    height: 340,
    resizable: false,
    title: "更新公告",
    autoHideMenuBar: true,
    backgroundColor: "#fbf8f4",
    icon: appAsset("branding", "app-icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  void announcementWindow.loadFile(join(__dirname, "../renderer/announce.html"));
  announcementWindow.on("closed", () => {
    announcementWindow = undefined;
    store.set("lastSeenAnnouncementVersion", app.getVersion());
  });
}

function createBrowserSettingsWindow(): void {
  if (browserSettingsWindow && !browserSettingsWindow.isDestroyed()) {
    browserSettingsWindow.show();
    browserSettingsWindow.focus();
    return;
  }
  browserSettingsWindow = new BrowserWindow({
    width: 440,
    height: 420,
    resizable: false,
    title: "浏览器设置 - 心房",
    autoHideMenuBar: true,
    backgroundColor: "#fbf8f4",
    icon: appAsset("branding", "app-icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  void browserSettingsWindow.loadFile(join(__dirname, "../renderer/browser-settings.html"));
  browserSettingsWindow.on("closed", () => { browserSettingsWindow = undefined; });
}

function createMediaWindow(filePath: string, name: string, mime: string): void {
  if (mediaWindow && !mediaWindow.isDestroyed()) {
    mediaWindow.close();
  }
  currentMediaPath = filePath;
  const kind = mime.toLowerCase().startsWith("video/") || /\.(mp4|webm|ogg|mov|mkv|m4v)$/i.test(filePath) ? "video" : "image";
  mediaWindow = new BrowserWindow({
    width: 960,
    height: 720,
    minWidth: 480,
    minHeight: 360,
    title: `${name} - 心房`,
    autoHideMenuBar: true,
    backgroundColor: "#111214",
    icon: appAsset("branding", "app-icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  void mediaWindow.loadFile(join(__dirname, "../renderer/media.html"), {
    query: { src: mediaUrlForPath(filePath), kind, name },
  });
  mediaWindow.on("closed", () => {
    mediaWindow = undefined;
    currentMediaPath = undefined;
  });
}

ipcMain.handle("tongpin:openBrowser", () => createBrowserWindow());

ipcMain.handle("tongpin:closeBrowser", () => browserWindow?.close());

ipcMain.handle("tongpin:browserGetState", () => ({
  members: browserMembers(),
  sync: { enabled: browserSyncEnabled, leaderId: browserLeaderId, scope: store.get("browserSyncScope", "current"), videoEpoch: browserVideoEpoch },
  currentUrl: browserView?.webContents.getURL() ?? "",
  ownMemberId: parsedSession?.memberId ?? "",
  bookmarks: bookmarkSnapshot,
  activeTabId: browserActiveTabId ?? "",
  loading: browserActiveTabId ? browserLoadingTabs.has(browserActiveTabId) : false,
  tabs: [...browserTabs.entries()].map(([tabId, view]) => ({ tabId, url: view.webContents.getURL(), title: view.webContents.getTitle() })),
  settings: {
    defaultPage: store.get("browserDefaultPage", "https://www.bilibili.com"),
    newTabDefault: store.get("browserNewTabDefault", true),
    resetOnSync: store.get("browserResetOnSync", false),
    syncScope: store.get("browserSyncScope", "current"),
    videoSync: store.get("browserVideoSync", true),
  },
}));

ipcMain.handle("tongpin:browserNavigate", (_event, url: string) => {
  if (!/^https?:\/\//i.test(url)) throw new Error("仅支持 HTTP 或 HTTPS 地址");
  browserView?.webContents.loadURL(url);
});

ipcMain.handle("tongpin:browserBack", () => {
  if (browserView?.webContents.navigationHistory.canGoBack()) browserView.webContents.goBack();
});

ipcMain.handle("tongpin:browserForward", () => {
  if (browserView?.webContents.navigationHistory.canGoForward()) browserView.webContents.goForward();
});

ipcMain.handle("tongpin:browserRefresh", () => browserView?.webContents.reload());

ipcMain.handle("tongpin:browserOpenExternal", (_event, url: string) => {
  if (!/^https?:\/\//i.test(url)) throw new Error("仅支持 HTTP 或 HTTPS 地址");
  return shell.openExternal(url);
});

ipcMain.handle("tongpin:browserSetSync", (_event, enabled: boolean) => {
  browserSyncEnabled = enabled;
  if (enabled) {
    browserLeaderId = parsedSession?.memberId ?? "";
    socket?.send(JSON.stringify({ type: "browser.leader", leaderId: browserLeaderId }));
    sendActiveBrowserNavigation();
  } else {
    browserLeaderId = undefined;
  }
  publishBrowser({ type: "browser.syncState", sync: { enabled: browserSyncEnabled, leaderId: browserLeaderId, scope: store.get("browserSyncScope", "current") } });
  publishVideoRole();
});

ipcMain.handle("tongpin:browserSetLeader", (_event, leaderId: string) => {
  browserSyncEnabled = true;
  browserLeaderId = leaderId;
  publishBrowser({ type: "browser.syncState", sync: { enabled: browserSyncEnabled, leaderId: browserLeaderId, scope: store.get("browserSyncScope", "current") } });
  publishVideoRole();
  socket?.send(JSON.stringify({ type: "browser.leader", leaderId }));
  if (leaderId === parsedSession?.memberId) sendActiveBrowserNavigation();
});

ipcMain.handle("tongpin:browserOpenTab", (_event, url?: string) => {
  const target = url && /^https?:\/\//i.test(url) ? url : store.get("browserDefaultPage", "https://www.bilibili.com");
  activateTab(createBrowserTab(target));
  broadcastTabs();
});

ipcMain.handle("tongpin:browserCloseTab", (_event, tabId: string) => {
  const view = browserTabs.get(tabId);
  browserNavigationSignatures.delete(tabId);
  clearBrowserNavigationTimer(tabId);
  browserLoadingTabs.delete(tabId);
  const loadingTimer = browserLoadingTimers.get(tabId);
  if (loadingTimer) clearTimeout(loadingTimer);
  browserLoadingTimers.delete(tabId);
  if (browserFullscreenTabId === tabId) setBrowserFullscreenState(tabId, false);
  browserTabs.delete(tabId);
  if (view) {
    if (browserView === view) browserWindow?.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }
  if (browserActiveTabId === tabId) browserActiveTabId = undefined;
  const next = [...browserTabs.keys()][0];
  if (next) {
    activateTab(next);
  } else {
    browserWindow?.close();
  }
  broadcastTabs();
});

ipcMain.handle("tongpin:browserSwitchTab", (_event, tabId: string) => {
  if (browserTabs.has(tabId)) activateTab(tabId);
});

ipcMain.handle("tongpin:browserHome", () => {
  const defaultPage = store.get("browserDefaultPage", "https://www.bilibili.com");
  browserView?.webContents.loadURL(defaultPage);
});

ipcMain.handle("tongpin:browserSetSidebar", (_event, collapsed: boolean) => {
  browserSidebarCollapsed = collapsed;
  layoutBrowserView();
  return true;
});

ipcMain.handle("tongpin:browserVideoControl", (_event, action: string) => {
  if (Date.now() < browserVideoCooldownUntil) return;
  if (!browserView || browserView.webContents.isDestroyed()) return;
  if (browserLeaderId === parsedSession?.memberId) {
    browserView.webContents.send("tongpin:event", { type: "video.control", action });
  } else if (browserSyncEnabled) {
    publishBrowser({ type: "browser.videoTakeover" });
  }
});

ipcMain.handle("tongpin:browserSetSettings", (_event, settings: { defaultPage?: string; newTabDefault?: boolean; resetOnSync?: boolean; syncScope?: "current" | "all"; videoSync?: boolean }) => {
  if (settings.defaultPage !== undefined) {
    const value = settings.defaultPage.trim();
    const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    if (!/^https?:\/\//i.test(withScheme)) throw new Error("仅支持 HTTP 或 HTTPS 地址");
    store.set("browserDefaultPage", withScheme);
  }
  if (settings.newTabDefault !== undefined) store.set("browserNewTabDefault", settings.newTabDefault);
  if (settings.resetOnSync !== undefined) store.set("browserResetOnSync", settings.resetOnSync);
  if (settings.syncScope !== undefined) store.set("browserSyncScope", settings.syncScope);
  if (settings.videoSync !== undefined) store.set("browserVideoSync", settings.videoSync);
  return true;
});

ipcMain.handle("tongpin:bookmarkList", () => bookmarkSnapshot);

ipcMain.handle("tongpin:openSettings", () => createSettingsWindow());
ipcMain.handle("tongpin:closeSettings", () => settingsWindow?.close());
ipcMain.handle("tongpin:openAnnouncement", () => createAnnouncementWindow());
ipcMain.handle("tongpin:openBrowserSettings", () => createBrowserSettingsWindow());

ipcMain.handle("tongpin:getAnnouncement", () => ({
  version: app.getVersion(),
  lastSeen: store.get("lastSeenAnnouncementVersion"),
}));
ipcMain.handle("tongpin:markAnnouncementSeen", () => {
  store.set("lastSeenAnnouncementVersion", app.getVersion());
  return true;
});

ipcMain.handle("tongpin:quit", () => gracefulQuit());
