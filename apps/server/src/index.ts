import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, statSync, statfsSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import {
  authSchema,
  clientEventSchema,
  createRoomSchema,
  joinRoomSchema,
  type SessionCredentials,
} from "@tongpin/shared";
import { WebSocket, WebSocketServer } from "ws";

const MAX_FILE_SIZE = 10 * 1024 * 1024 * 1024;

interface RoomRow {
  id: string;
  room_code: string;
  password_hash: string;
  status: string;
  leader_id: string | null;
  video_epoch: number;
}

interface MemberRow {
  id: string;
  room_id: string;
  device_id: string;
  nickname: string;
  token_hash: string;
  mood: string;
  mood_updated_at: string;
  mood_revision: number;
  last_seen_at: string | null;
  is_host: number;
  avatar: string | null;
  allow_apps_view: number;
}

interface FileRow {
  id: string;
  room_id: string;
  sender_id: string;
  client_msg_id: string;
  file_name: string;
  size: number;
  mime: string;
  sha256: string | null;
  status: string;
  created_at: string;
}

interface AuthenticatedSocket {
  room: RoomRow;
  member: MemberRow;
}

export type DissolveRoomResult =
  | { status: "dissolved" | "already_dissolved" }
  | { status: "error"; code: string; message: string };

type LeaveMemberResult =
  | { status: "left" }
  | { status: "error"; code: string; message: string };

interface DissolutionExecution {
  result: DissolveRoomResult;
  newlyDissolved: boolean;
  memberIds: string[];
}

class DissolutionError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

class MemberLeaveError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export interface RoomServerOptions {
  host?: string;
  port?: number;
  dataDirectory?: string;
  databasePath?: string;
}

export class RoomServer {
  private readonly db: Database.Database;
  private readonly host: string;
  private readonly port: number;
  private readonly sockets = new Map<string, WebSocket>();
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();
  private readonly eventRates = new Map<string, { count: number; resetAt: number }>();
  private readonly lastPoke = new Map<string, number>();
  private readonly completedDissolutions = new Map<string, { roomCode: string; memberId: string; expiresAt: number }>();
  private readonly socketCleanup = new Map<WebSocket, () => void>();
  private readonly filesDirectory: string;
  private httpServer: HttpServer | undefined;
  private wsServer: WebSocketServer | undefined;

  constructor(options: RoomServerOptions = {}) {
    this.host = options.host ?? "0.0.0.0";
    this.port = options.port ?? 8787;
    const dataDirectory = resolve(options.dataDirectory ?? process.env.TONGPIN_DATA_DIR ?? "./data");
    const databasePath = options.databasePath ?? resolve(dataDirectory, "tongpin.sqlite");
    this.filesDirectory = resolve(dataDirectory, "files");
    if (databasePath !== ":memory:") mkdirSync(dirname(databasePath), { recursive: true });
    mkdirSync(this.filesDirectory, { recursive: true });
    this.db = new Database(databasePath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.initializeDatabase();
  }

  get address(): { host: string; port: number; running: boolean } {
    const address = this.httpServer?.address();
    return {
      host: this.host,
      port: typeof address === "object" && address ? address.port : this.port,
      running: this.httpServer?.listening ?? false,
    };
  }

  async start(): Promise<void> {
    if (this.httpServer?.listening) return;
    const httpServer = createServer((request, response) => {
      void this.handleHttp(request, response);
    });
    const wsServer = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
    httpServer.on("upgrade", (request, socket, head) => {
      if (request.url !== "/ws") {
        socket.destroy();
        return;
      }
      wsServer.handleUpgrade(request, socket, head, (webSocket) => {
        wsServer.emit("connection", webSocket, request);
      });
    });
    wsServer.on("connection", (socket) => this.handleSocket(socket));
    this.httpServer = httpServer;
    this.wsServer = wsServer;
    await new Promise<void>((resolveStart, rejectStart) => {
      httpServer.once("error", rejectStart);
      httpServer.listen(this.port, this.host, () => {
        httpServer.removeListener("error", rejectStart);
        resolveStart();
      });
    }).catch((error: unknown) => {
      this.httpServer = undefined;
      this.wsServer = undefined;
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
        throw new Error(`端口 ${this.port} 已被占用，请在设置中修改主机端口。`, { cause: error });
      }
      throw error;
    });
  }

  async stop(): Promise<void> {
    for (const socket of this.wsServer?.clients ?? []) {
      this.socketCleanup.get(socket)?.();
      socket.close(1001, "server stopping");
    }
    this.sockets.clear();
    if (this.wsServer) {
      await new Promise<void>((resolveClose) => this.wsServer?.close(() => resolveClose()));
      this.wsServer = undefined;
    }
    if (this.httpServer?.listening) {
      await new Promise<void>((resolveClose, rejectClose) =>
        this.httpServer?.close((error) => (error ? rejectClose(error) : resolveClose())),
      );
    }
    this.httpServer = undefined;
  }

  close(): void {
    this.db.close();
  }

  dissolveRoom(input: { roomCode: string; memberId: string; token: string; requestId: string }): DissolveRoomResult {
    const execution = this.executeDissolution(
      input.roomCode,
      input.memberId,
      this.hashToken(input.token),
      input.requestId,
    );
    if (execution.newlyDissolved) {
      this.finishDissolution(execution.memberIds, input.memberId, false);
    }
    return execution.result;
  }

  private initializeDatabase(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        dissolved_at TEXT,
        leader_id TEXT,
        video_epoch INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        device_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        mood TEXT NOT NULL DEFAULT 'calm',
        mood_updated_at TEXT NOT NULL,
        last_seen_at TEXT,
        joined_at TEXT NOT NULL,
        is_host INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        avatar TEXT,
        allow_apps_view INTEGER NOT NULL DEFAULT 0,
        UNIQUE(room_id, device_id)
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_id TEXT NOT NULL REFERENCES members(id),
        client_msg_id TEXT NOT NULL,
        content TEXT NOT NULL,
        seq INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(room_id, client_msg_id),
        UNIQUE(room_id, seq)
      );
      CREATE TABLE IF NOT EXISTS dissolved_rooms (
        room_code TEXT PRIMARY KEY COLLATE NOCASE,
        dissolved_at TEXT NOT NULL
      );
    `);
    const memberColumns = this.db.prepare("PRAGMA table_info(members)").all() as Array<{ name: string }>;
    if (!memberColumns.some((column) => column.name === "is_active")) {
      this.db.exec("ALTER TABLE members ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1");
    }
    if (!memberColumns.some((column) => column.name === "avatar")) {
      this.db.exec("ALTER TABLE members ADD COLUMN avatar TEXT");
    }
    if (!memberColumns.some((column) => column.name === "allow_apps_view")) {
      this.db.exec("ALTER TABLE members ADD COLUMN allow_apps_view INTEGER NOT NULL DEFAULT 0");
    }
    if (!memberColumns.some((column) => column.name === "mood_revision")) {
      this.db.exec("ALTER TABLE members ADD COLUMN mood_revision INTEGER NOT NULL DEFAULT 0");
    }
    const fileColumns = this.db.prepare("PRAGMA table_info(files)").all() as Array<{ name: string }>;
    if (fileColumns.length > 0 && !fileColumns.some((column) => column.name === "revision")) {
      this.db.exec("ALTER TABLE files ADD COLUMN revision INTEGER NOT NULL DEFAULT 0");
    }
    const roomColumns = this.db.prepare("PRAGMA table_info(rooms)").all() as Array<{ name: string }>;
    if (!roomColumns.some((column) => column.name === "leader_id")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN leader_id TEXT");
    }
    if (!roomColumns.some((column) => column.name === "video_epoch")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN video_epoch INTEGER NOT NULL DEFAULT 0");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_id TEXT NOT NULL REFERENCES members(id),
        client_msg_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        size INTEGER NOT NULL,
        mime TEXT NOT NULL,
        sha256 TEXT,
        status TEXT NOT NULL DEFAULT 'uploading',
        revision INTEGER NOT NULL DEFAULT 0,
        sticker INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(room_id, id)
      );
      CREATE TABLE IF NOT EXISTS room_bookmarks (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        favicon_url TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(room_id, url)
      );
    `);
    const fileColumnsAfterCreate = this.db.prepare("PRAGMA table_info(files)").all() as Array<{ name: string }>;
    if (!fileColumnsAfterCreate.some((column) => column.name === "sticker")) {
      this.db.exec("ALTER TABLE files ADD COLUMN sticker INTEGER NOT NULL DEFAULT 0");
    }
  }

  private async handleHttp(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Access-Control-Allow-Origin", "http://localhost:5173");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && url.pathname === "/health") {
      this.sendJson(response, 200, { status: "ok" });
      return;
    }
    const fileMatch = /^\/api\/files\/([0-9a-fA-F-]{36})\/(upload|download)$/.exec(url.pathname);
    if (fileMatch) {
      await this.handleFileRequest(request, response, fileMatch[1]!, fileMatch[2]!);
      return;
    }
    const statusMatch = /^\/api\/files\/([0-9a-fA-F-]{36})\/status$/.exec(url.pathname);
    if (statusMatch && request.method === "GET") {
      this.handleFileStatus(request, response, statusMatch[1]!);
      return;
    }
    if (request.method !== "POST" || !["/api/rooms", "/api/rooms/join"].includes(url.pathname)) {
      this.sendJson(response, 404, { error: "NOT_FOUND", message: "未找到请求的接口" });
      return;
    }
    const ip = request.socket.remoteAddress ?? "unknown";
    if (!this.allowAttempt(ip)) {
      this.sendJson(response, 429, { error: "RATE_LIMITED", message: "尝试次数过多，请稍后再试" });
      return;
    }
    try {
      const body = await this.readJson(request);
      if (url.pathname === "/api/rooms") {
        const input = createRoomSchema.parse(body);
        this.sendJson(response, 201, await this.createRoom(input));
      } else {
        const input = joinRoomSchema.parse(body);
        this.sendJson(response, 200, await this.joinRoom(input));
      }
    } catch (error) {
      const validation = error instanceof Error && "issues" in error;
      const message = error instanceof Error ? error.message : "请求处理失败";
      const status = validation ? 400 : this.errorStatus(message);
      this.sendJson(response, status, {
        error: validation ? "INVALID_INPUT" : this.errorCode(message),
        message: validation ? "输入信息格式不正确" : message,
      });
    }
  }

  private authenticateToken(request: IncomingMessage): MemberRow | undefined {
    const header = request.headers.authorization ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) return undefined;
    const tokenHash = this.hashToken(match[1]!);
    return this.db.prepare(
      "SELECT * FROM members WHERE token_hash = ? AND is_active = 1",
    ).get(tokenHash) as MemberRow | undefined;
  }

  private handleFileStatus(request: IncomingMessage, response: ServerResponse, fileId: string): void {
    const member = this.authenticateToken(request);
    if (!member) {
      this.sendJson(response, 401, { error: "UNAUTHORIZED", message: "登录状态已失效，请重新加入房间" });
      return;
    }
    const file = this.db.prepare(
      "SELECT id, room_id AS roomId, sender_id AS senderId, client_msg_id AS clientMsgId, file_name AS fileName, size, mime, sha256, status, revision, created_at AS createdAt FROM files WHERE id = ? AND room_id = ?",
    ).get(fileId, member.room_id) as (FileRow & { revision: number; createdAt: string; fileName: string; clientMsgId: string; sha256: string | null; mime: string }) | undefined;
    if (!file) {
      this.sendJson(response, 404, { error: "FILE_NOT_FOUND", message: "文件不存在或已过期" });
      return;
    }
    this.sendJson(response, 200, { transferId: file.id, status: file.status, fileId: file.id, size: file.size, hash: file.sha256, createdAt: file.createdAt, revision: file.revision, fileName: file.fileName, mime: file.mime });
  }

  private async handleFileRequest(
    request: IncomingMessage,
    response: ServerResponse,
    fileId: string,
    action: string,
  ): Promise<void> {
    const member = this.authenticateToken(request);
    if (!member) {
      this.sendJson(response, 401, { error: "UNAUTHORIZED", message: "登录状态已失效，请重新加入房间" });
      return;
    }
    const file = this.db.prepare(
      "SELECT * FROM files WHERE id = ? AND room_id = ?",
    ).get(fileId, member.room_id) as FileRow | undefined;
    if (!file) {
      this.sendJson(response, 404, { error: "FILE_NOT_FOUND", message: "文件不存在或已过期" });
      return;
    }
    if (action === "upload") await this.handleFileUpload(request, response, member, file);
    else await this.handleFileDownload(request, response, file);
  }

  private async handleFileUpload(
    request: IncomingMessage,
    response: ServerResponse,
    member: MemberRow,
    file: FileRow,
  ): Promise<void> {
    if (file.sender_id !== member.id || file.status !== "uploading") {
      this.sendJson(response, 403, { error: "FORBIDDEN", message: "无权上传此文件" });
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      this.sendJson(response, 413, { error: "FILE_TOO_LARGE", message: "文件超过单文件大小上限" });
      return;
    }
    try {
      const stat = statfsSync(this.filesDirectory);
      if (stat.bavail * stat.bsize < file.size) {
        this.sendJson(response, 507, { error: "INSUFFICIENT_STORAGE", message: "主机磁盘剩余空间不足" });
        return;
      }
    } catch {
      // 磁盘空间查询失败时继续，由后续写盘失败兜底
    }
    const filePath = join(this.filesDirectory, file.id);
    const hash = createHash("sha256");
    let received = 0;
    try {
      await pipeline(request, async function* (source) {
        for await (const chunk of source) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          received += buffer.length;
          hash.update(buffer);
          yield buffer;
        }
      }, createWriteStream(filePath));
    } catch {
      if (existsSync(filePath)) unlinkSync(filePath);
      this.markFileFailed(file, "上传中断");
      if (!response.headersSent) this.sendJson(response, 500, { error: "UPLOAD_FAILED", message: "文件上传中断" });
      return;
    }
    if (received !== file.size) {
      if (existsSync(filePath)) unlinkSync(filePath);
      this.markFileFailed(file, "文件大小与声明不一致");
      this.sendJson(response, 400, { error: "SIZE_MISMATCH", message: "文件大小与声明不一致" });
      return;
    }
    const sha256 = hash.digest("hex");
    this.db.prepare("UPDATE files SET status = 'ready', sha256 = ?, revision = revision + 1 WHERE id = ?").run(sha256, file.id);
    const revision = (this.db.prepare("SELECT revision FROM files WHERE id = ?").get(file.id) as { revision: number }).revision;
    const createdAt = (this.db.prepare("SELECT created_at AS createdAt FROM files WHERE id = ?").get(file.id) as { createdAt: string }).createdAt;
    const readyEvent = { type: "file.ready", transferId: file.id, fileId: file.id, size: received, hash: sha256, createdAt, revision };
    this.sendJson(response, 200, { status: "ready", transferId: file.id, fileId: file.id, size: received, hash: sha256, createdAt, revision });
    this.broadcast(file.room_id, readyEvent);
  }

  private markFileFailed(file: FileRow, reason: string): void {
    this.db.prepare("UPDATE files SET status = 'failed', revision = revision + 1 WHERE id = ?").run(file.id);
    const revision = (this.db.prepare("SELECT revision FROM files WHERE id = ?").get(file.id) as { revision: number }).revision;
    this.broadcast(file.room_id, { type: "file.failed", transferId: file.id, fileId: file.id, reason, revision });
  }

  private async handleFileDownload(
    request: IncomingMessage,
    response: ServerResponse,
    file: FileRow,
  ): Promise<void> {
    if (file.status !== "ready") {
      this.sendJson(response, 409, { error: "NOT_READY", message: "文件尚未上传完成" });
      return;
    }
    const filePath = join(this.filesDirectory, file.id);
    if (!existsSync(filePath)) {
      this.sendJson(response, 404, { error: "FILE_MISSING", message: "文件已被清理，无法下载" });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": file.size,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.file_name)}`,
    });
    await pipeline(createReadStream(filePath), response);
  }

  cleanupFiles(maxAgeMs: number): { removed: number; freedBytes: number } {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const expired = this.db.prepare("SELECT * FROM files WHERE created_at < ?").all(cutoff) as FileRow[];
    let freedBytes = 0;
    for (const file of expired) {
      const filePath = join(this.filesDirectory, file.id);
      if (existsSync(filePath)) {
        try {
          freedBytes += statSync(filePath).size;
          unlinkSync(filePath);
        } catch {
          // 忽略单个文件清理失败
        }
      }
      this.db.prepare("DELETE FROM files WHERE id = ?").run(file.id);
    }
    return { removed: expired.length, freedBytes };
  }

  private async createRoom(input: { roomCode: string; password: string; nickname: string; avatar?: string | null | undefined; deviceId?: string | undefined }): Promise<SessionCredentials> {
    this.validateAvatarData(input.avatar);
    const existing = this.db.prepare("SELECT id FROM rooms WHERE room_code = ? AND status = 'active'").get(input.roomCode);
    if (existing) throw new Error("房间号已存在");
    const now = new Date().toISOString();
    const roomId = randomUUID();
    const memberId = randomUUID();
    const token = randomBytes(32).toString("base64url");
    const transaction = this.db.transaction(() => {
      this.db.prepare("INSERT INTO rooms (id, room_code, password_hash, created_at) VALUES (?, ?, ?, ?)")
        .run(roomId, input.roomCode, bcrypt.hashSync(input.password, 12), now);
      this.db.prepare("DELETE FROM dissolved_rooms WHERE room_code = ?").run(input.roomCode);
      this.db.prepare(
        "INSERT INTO members (id, room_id, device_id, nickname, token_hash, mood_updated_at, joined_at, is_host, avatar) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
      ).run(memberId, roomId, input.deviceId ?? randomUUID(), input.nickname, this.hashToken(token), now, now, input.avatar ?? null);
    });
    transaction();
    return { roomCode: input.roomCode, token, memberId, nickname: input.nickname, isHost: true };
  }

  private async joinRoom(input: {
    roomCode: string;
    password: string;
    nickname: string;
    avatar?: string | null | undefined;
    deviceId?: string | undefined;
    previousMemberId?: string | undefined;
  }): Promise<SessionCredentials> {
    this.validateAvatarData(input.avatar);
    const room = this.db.prepare("SELECT * FROM rooms WHERE room_code = ? COLLATE NOCASE AND status = 'active'")
      .get(input.roomCode) as RoomRow | undefined;
    if (!room) {
      const dissolved = this.db.prepare("SELECT 1 FROM dissolved_rooms WHERE room_code = ? COLLATE NOCASE")
        .get(input.roomCode);
      if (dissolved) throw new Error("房间已解散，无法加入。");
      throw new Error("房间号或密码错误");
    }
    if (!bcrypt.compareSync(input.password, room.password_hash)) {
      throw new Error("房间号或密码错误");
    }
    const now = new Date().toISOString();
    const token = randomBytes(32).toString("base64url");
    const deviceId = input.deviceId ?? randomUUID();
    const existingDevice = this.db.prepare(
      "SELECT id, is_host FROM members WHERE room_id = ? AND device_id = ?",
    ).get(room.id, deviceId) as { id: string; is_host: number } | undefined;
    const recoveryMember = existingDevice ?? (input.previousMemberId
      ? this.db.prepare(
        "SELECT id, is_host FROM members WHERE room_id = ? AND id = ? AND is_host = 0",
      ).get(room.id, input.previousMemberId) as { id: string; is_host: number } | undefined
      : undefined);
    let memberId: string;
    if (recoveryMember) {
      if (recoveryMember.is_host === 1) throw new Error("此设备已是房间主机，不能作为客户端重复加入。");
      const currentRecord = this.db.prepare("SELECT is_active FROM members WHERE id = ?").get(recoveryMember.id) as { is_active: number };
      if (currentRecord.is_active !== 1) {
        const count = this.db.prepare("SELECT COUNT(*) AS count FROM members WHERE room_id = ? AND is_active = 1").get(room.id) as { count: number };
        if (count.count >= 2) throw new Error("房间已满，无法加入");
      }
      const transaction = this.db.transaction(() => {
        this.db.prepare(`
          UPDATE members SET nickname = ?, token_hash = ?, mood_updated_at = ?, last_seen_at = NULL,
            joined_at = ?, is_active = 1, avatar = ?, allow_apps_view = 0
          WHERE id = ? AND room_id = ? AND is_host = 0
        `).run(
          input.nickname,
          this.hashToken(token),
          now,
          now,
          input.avatar ?? null,
          recoveryMember.id,
          room.id,
        );
      });
      transaction();
      memberId = recoveryMember.id;
      const previousSocket = this.sockets.get(memberId);
      if (previousSocket) {
        this.sockets.delete(memberId);
        previousSocket.close(4001, "device session replaced");
      }
    } else {
      const count = this.db.prepare("SELECT COUNT(*) AS count FROM members WHERE room_id = ? AND is_active = 1").get(room.id) as { count: number };
      if (count.count >= 2) throw new Error("房间已满，无法加入");
      memberId = randomUUID();
      this.db.prepare(
        "INSERT INTO members (id, room_id, device_id, nickname, token_hash, mood_updated_at, joined_at, is_host, avatar) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
      ).run(memberId, room.id, deviceId, input.nickname, this.hashToken(token), now, now, input.avatar ?? null);
    }
    this.broadcast(room.id, { type: "member.joined", memberId, nickname: input.nickname, avatar: input.avatar ?? null });
    return { roomCode: room.room_code, token, memberId, nickname: input.nickname, isHost: false };
  }

  private handleSocket(socket: WebSocket): void {
    let identity: AuthenticatedSocket | undefined;
    let authenticated = false;
    let probeAt: number | undefined;
    const probe = () => {
      if (!identity || socket.readyState !== WebSocket.OPEN) return;
      if (probeAt !== undefined) {
        if (performance.now() - probeAt < 25000) return;
        socket.terminate();
        return;
      }
      probeAt = performance.now();
      socket.ping(String(probeAt));
    };
    const heartbeat = setInterval(probe, 5000);
    heartbeat.unref();
    socket.on("pong", (payload: Buffer) => {
      if (!identity || probeAt === undefined || payload.toString() !== String(probeAt)) return;
      const latencyMs = Math.max(1, Math.round(performance.now() - probeAt));
      probeAt = undefined;
      // The host connects over loopback. Only the guest measures the path between devices.
      if (!identity.member.is_host && this.sockets.get(identity.member.id) === socket) {
        this.broadcast(identity.room.id, { type: "network.latency", latencyMs });
      }
    });
    const authTimeout = setTimeout(() => {
      if (!authenticated) socket.close(4401, "authentication required");
    }, 5000);
    const cleanupTimers = (): void => {
      clearTimeout(authTimeout);
      clearInterval(heartbeat);
      this.socketCleanup.delete(socket);
    };
    this.socketCleanup.set(socket, cleanupTimers);
    socket.on("message", (raw) => {
      const rawLength = Buffer.isBuffer(raw)
        ? raw.length
        : Array.isArray(raw)
          ? raw.reduce((size, chunk) => size + chunk.length, 0)
          : raw.byteLength;
      if (rawLength > 16 * 1024 * 1024) {
        socket.close(4400, "message too large");
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        this.send(socket, { type: "error", code: "INVALID_JSON", message: "消息格式错误" });
        return;
      }
      if (!authenticated) {
        const result = authSchema.safeParse(parsed);
        if (!result.success) {
          socket.close(4401, "invalid authentication");
          return;
        }
        const room = this.db.prepare("SELECT * FROM rooms WHERE room_code = ? COLLATE NOCASE AND status = 'active'")
          .get(result.data.roomCode) as RoomRow | undefined;
        const tokenHash = this.hashToken(result.data.token);
        const member = room
          ? this.db.prepare("SELECT * FROM members WHERE room_id = ? AND token_hash = ? AND is_active = 1").get(room.id, tokenHash) as MemberRow | undefined
          : undefined;
        if (!room || !member) {
          const dissolved = this.db.prepare("SELECT 1 FROM dissolved_rooms WHERE room_code = ? COLLATE NOCASE")
            .get(result.data.roomCode);
          if (dissolved) {
            this.send(socket, { type: "room.dissolved" });
            socket.close(4004, "room dissolved");
          } else {
            socket.close(4403, "invalid token");
          }
          return;
        }
        if (result.data.deviceId) {
          const deviceOwner = this.db.prepare(
            "SELECT id FROM members WHERE room_id = ? AND device_id = ? AND id != ?",
          ).get(room.id, result.data.deviceId, member.id);
          if (!deviceOwner) {
            this.db.prepare("UPDATE members SET device_id = ? WHERE id = ?").run(result.data.deviceId, member.id);
          }
        }
        clearTimeout(authTimeout);
        authenticated = true;
        identity = { room, member };
        const oldSocket = this.sockets.get(member.id);
        if (oldSocket && oldSocket !== socket) oldSocket.close(4001, "session replaced");
        this.sockets.set(member.id, socket);
        this.db.prepare("UPDATE members SET last_seen_at = ? WHERE id = ?").run(new Date().toISOString(), member.id);
        const history = this.db.prepare(
          "SELECT id, sender_id AS senderId, content, seq, created_at AS createdAt, client_msg_id AS clientMsgId FROM messages WHERE room_id = ? AND created_at >= ? ORDER BY seq DESC LIMIT 1000",
        ).all(room.id, new Date(Date.now() - 7 * 86400000).toISOString()).reverse();
        const members = (this.db.prepare(
          "SELECT id, nickname, mood, avatar, mood_updated_at AS moodUpdatedAt, mood_revision AS moodRevision, last_seen_at AS lastSeenAt, is_host AS isHost FROM members WHERE room_id = ? AND is_active = 1",
        ).all(room.id) as Array<Record<string, unknown> & { id: string }>).map((member) => ({
          ...member,
          online: this.sockets.has(member.id),
        }));
        const bookmarks = this.db.prepare(
          "SELECT url, title, favicon_url AS faviconUrl, sort_order AS sortOrder, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt FROM room_bookmarks WHERE room_id = ? ORDER BY sort_order",
        ).all(room.id);
        this.send(socket, { type: "auth.ok", memberId: member.id, nickname: member.nickname, isHost: !!member.is_host, history, members, bookmarks, leaderId: room.leader_id ?? null, videoEpoch: room.video_epoch });
        this.broadcast(room.id, { type: "presence.update", memberId: member.id, online: true });
        probe();
        return;
      }
      const result = clientEventSchema.safeParse(parsed);
      if (!result.success || !identity) {
        this.send(socket, { type: "error", code: "INVALID_EVENT", message: "不支持的操作或参数无效" });
        return;
      }
      if (!this.allowMemberEvent(identity.member.id)) {
        this.send(socket, { type: "error", code: "RATE_LIMITED", message: "操作过于频繁，请稍后再试" });
        return;
      }
      if (result.data.type === "member.avatar.updated") {
        try {
          this.validateAvatarData(result.data.avatar);
        } catch {
          this.send(socket, { type: "error", code: "INVALID_AVATAR", message: "头像格式无效，请重新上传图片" });
          return;
        }
      }
      this.handleEvent(socket, identity, result.data);
    });
    socket.on("close", () => {
      cleanupTimers();
      if (!identity || this.sockets.get(identity.member.id) !== socket) return;
      this.sockets.delete(identity.member.id);
      const lastSeen = new Date().toISOString();
      this.db.prepare("UPDATE members SET last_seen_at = ? WHERE id = ?").run(lastSeen, identity.member.id);
      this.broadcast(identity.room.id, { type: "presence.update", memberId: identity.member.id, online: false, lastSeenAt: lastSeen });
    });
    socket.on("error", (error) => console.error("WebSocket connection error:", error.message));
  }

  private handleEvent(socket: WebSocket, identity: AuthenticatedSocket, event: ReturnType<typeof clientEventSchema.parse>): void {
    const { room, member } = identity;
    if (event.type === "room.dissolve") {
      const execution = this.executeDissolution(room.room_code, member.id, member.token_hash, event.requestId);
      this.send(socket, { type: "room.dissolve.result", requestId: event.requestId, ...execution.result });
      if (execution.newlyDissolved) {
        this.finishDissolution(execution.memberIds, member.id, true);
      }
      return;
    }
    if (event.type === "member.leave") {
      const result = this.executeMemberLeave(room.id, member.id, member.token_hash, member.is_host === 1);
      this.send(socket, { type: "member.leave.result", requestId: event.requestId, ...result });
      if (result.status === "left") this.finishMemberLeave(room.id, member.id);
      return;
    }
    if (event.type === "message.send") {
      const existing = this.db.prepare(
        "SELECT id, sender_id AS senderId, content, seq, created_at AS createdAt, client_msg_id AS clientMsgId FROM messages WHERE room_id = ? AND client_msg_id = ?",
      ).get(room.id, event.clientMsgId);
      if (existing) {
        this.send(socket, { type: "message.ack", ...existing });
        return;
      }
      const createdAt = new Date().toISOString();
      const seq = (this.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE room_id = ?").get(room.id) as { seq: number }).seq;
      const id = randomUUID();
      this.db.prepare(
        "INSERT INTO messages (id, room_id, sender_id, client_msg_id, content, seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(id, room.id, member.id, event.clientMsgId, event.content, seq, createdAt);
      const message = { id, senderId: member.id, content: event.content, seq, createdAt, clientMsgId: event.clientMsgId };
      this.send(socket, { type: "message.ack", ...message });
      this.broadcast(room.id, { type: "message.new", ...message }, member.id);
      this.db.prepare(
        "DELETE FROM messages WHERE room_id = ? AND (created_at < ? OR id IN (SELECT id FROM messages WHERE room_id = ? ORDER BY seq DESC LIMIT -1 OFFSET 1000))",
      ).run(room.id, new Date(Date.now() - 7 * 86400000).toISOString(), room.id);
      return;
    }
    if (event.type === "mood.update") {
      const updatedAt = new Date().toISOString();
      this.db.prepare("UPDATE members SET mood = ?, mood_updated_at = ?, mood_revision = mood_revision + 1 WHERE id = ?")
        .run(event.mood, updatedAt, member.id);
      const revision = (this.db.prepare("SELECT mood_revision AS revision FROM members WHERE id = ?").get(member.id) as { revision: number }).revision;
      member.mood_revision = revision;
      this.broadcast(room.id, { type: "mood.changed", memberId: member.id, mood: event.mood, updatedAt, revision }, member.id);
      return;
    }
    if (event.type === "mood.pull") {
      const moods = (this.db.prepare(
        "SELECT id AS memberId, mood, mood_updated_at AS updatedAt, mood_revision AS revision FROM members WHERE room_id = ? AND is_active = 1",
      ).all(room.id) as Array<{ memberId: string; mood: string; updatedAt: string; revision: number }>)
        .map((row) => ({ ...row, online: this.sockets.has(row.memberId) }));
      this.send(socket, { type: "mood.state", requestId: event.requestId, moods });
      return;
    }
    if (event.type === "file.send") {
      const existing = this.db.prepare("SELECT id, status FROM files WHERE id = ? AND room_id = ?").get(event.fileId, room.id) as { id: string; status: string } | undefined;
      if (existing) {
        if (existing.status === "failed") {
          const isSticker = event.sticker === true;
          this.db.prepare(
            "UPDATE files SET status = 'uploading', file_name = ?, size = ?, mime = ?, sticker = ?, sha256 = NULL, revision = revision + 1 WHERE id = ? AND room_id = ?",
          ).run(event.fileName, event.size, event.mime, isSticker ? 1 : 0, event.fileId, room.id);
          const retryMessage = {
            type: "file.ack",
            fileId: event.fileId,
            clientMsgId: event.clientMsgId,
            senderId: member.id,
            fileName: event.fileName,
            size: event.size,
            mime: event.mime,
            sticker: isSticker,
            status: "uploading",
          };
          this.send(socket, retryMessage);
          this.broadcast(room.id, { ...retryMessage, type: "file.new" }, member.id);
          return;
        }
        this.send(socket, { type: "file.ack", fileId: event.fileId, clientMsgId: event.clientMsgId });
        const ready = this.db.prepare(
          "SELECT size, sha256, revision, created_at AS createdAt FROM files WHERE id = ? AND room_id = ? AND status = 'ready'",
        ).get(event.fileId, room.id) as { size: number; sha256: string | null; revision: number; createdAt: string } | undefined;
        if (ready) {
          this.send(socket, {
            type: "file.ready", transferId: event.fileId, fileId: event.fileId,
            size: ready.size, hash: ready.sha256 ?? "", createdAt: ready.createdAt, revision: ready.revision,
          });
        }
        return;
      }
      const createdAt = new Date().toISOString();
      const isSticker = event.sticker === true;
      this.db.prepare(
        "INSERT INTO files (id, room_id, sender_id, client_msg_id, file_name, size, mime, sticker, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(event.fileId, room.id, member.id, event.clientMsgId, event.fileName, event.size, event.mime, isSticker ? 1 : 0, createdAt);
      const fileMessage = {
        id: event.fileId,
        clientMsgId: event.clientMsgId,
        senderId: member.id,
        fileId: event.fileId,
        fileName: event.fileName,
        size: event.size,
        mime: event.mime,
        sticker: isSticker,
        status: "uploading",
        createdAt,
      };
      this.send(socket, { type: "file.ack", ...fileMessage });
      this.broadcast(room.id, { type: "file.new", ...fileMessage }, member.id);
      return;
    }
    if (event.type === "file.cancel") {
      const file = this.db.prepare("SELECT * FROM files WHERE id = ? AND room_id = ?").get(event.fileId, room.id) as FileRow | undefined;
      if (!file || file.sender_id !== member.id) return;
      const filePath = join(this.filesDirectory, file.id);
      if (existsSync(filePath)) unlinkSync(filePath);
      this.db.prepare("UPDATE files SET status = 'failed' WHERE id = ?").run(file.id);
      this.broadcast(room.id, { type: "file.cancel", fileId: event.fileId }, member.id);
      return;
    }
    if (event.type === "browser.nav") {
      this.broadcast(room.id, { type: "browser.nav", memberId: member.id, url: event.url }, member.id);
      return;
    }
    if (event.type === "browser.closed") {
      this.broadcast(room.id, { type: "browser.closed", memberId: member.id }, member.id);
      return;
    }
    if (event.type === "browser.leader") {
      const validLeader = this.db.prepare("SELECT id FROM members WHERE room_id = ? AND id = ? AND is_active = 1").get(room.id, event.leaderId);
      if (!validLeader) {
        this.send(socket, { type: "error", code: "INVALID_LEADER", message: "主导者无效" });
        return;
      }
      this.db.prepare("UPDATE rooms SET leader_id = ?, video_epoch = video_epoch + 1 WHERE id = ?").run(event.leaderId, room.id);
      const epochRow = this.db.prepare("SELECT video_epoch FROM rooms WHERE id = ?").get(room.id) as { video_epoch: number } | undefined;
      this.broadcast(room.id, { type: "browser.leader", memberId: member.id, leaderId: event.leaderId, videoEpoch: epochRow?.video_epoch ?? 0 });
      return;
    }
    if (event.type === "bookmark.add") {
      const now = new Date().toISOString();
      const nextOrder = (this.db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM room_bookmarks WHERE room_id = ?").get(room.id) as { n: number }).n;
      this.db.prepare(
        "INSERT INTO room_bookmarks (id, room_id, url, title, favicon_url, sort_order, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(room_id, url) DO UPDATE SET title = excluded.title, favicon_url = excluded.favicon_url, updated_at = excluded.updated_at",
      ).run(randomUUID(), room.id, event.url, event.title, event.faviconUrl ?? null, nextOrder, member.id, now, now);
      const record = this.db.prepare("SELECT url, title, favicon_url AS faviconUrl, sort_order AS sortOrder, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt FROM room_bookmarks WHERE room_id = ? AND url = ?").get(room.id, event.url) as Record<string, unknown>;
      this.broadcast(room.id, { type: "bookmark.added", ...record });
      return;
    }
    if (event.type === "bookmark.remove") {
      this.db.prepare("DELETE FROM room_bookmarks WHERE room_id = ? AND url = ?").run(room.id, event.url);
      this.broadcast(room.id, { type: "bookmark.removed", url: event.url });
      return;
    }
    if (event.type === "bookmark.update") {
      this.db.prepare("UPDATE room_bookmarks SET title = ?, updated_at = ? WHERE room_id = ? AND url = ?").run(event.title, new Date().toISOString(), room.id, event.url);
      this.broadcast(room.id, { type: "bookmark.updated", url: event.url, title: event.title });
      return;
    }
    if (event.type === "bookmark.reorder") {
      const update = this.db.prepare("UPDATE room_bookmarks SET sort_order = ? WHERE room_id = ? AND url = ?");
      this.db.transaction(() => { event.urls.forEach((url, index) => update.run(index, room.id, url)); })();
      this.broadcast(room.id, { type: "bookmark.reordered", urls: event.urls });
      return;
    }
    if (event.type === "video.state" || event.type === "video.control") {
      // The room captured at authentication predates subsequent leader changes.
      const current = this.db.prepare("SELECT leader_id, video_epoch FROM rooms WHERE id = ?").get(room.id) as
        Pick<RoomRow, "leader_id" | "video_epoch"> | undefined;
      if (!current || current.leader_id !== member.id) return;
      if (event.type === "video.state" && event.videoEpoch !== undefined && event.videoEpoch !== current.video_epoch) return;
      this.broadcast(room.id, { ...event, memberId: member.id, videoEpoch: current.video_epoch }, member.id);
      return;
    }
    if (event.type === "danmaku.send") {
      if (event.kind === "sticker" ? !event.sticker : !event.text) {
        this.send(socket, { type: "error", code: "INVALID_DANMAKU", message: "弹幕内容无效" });
        return;
      }
      this.broadcast(room.id, {
        type: "danmaku.message",
        id: event.id,
        memberId: member.id,
        nickname: member.nickname,
        kind: event.kind,
        ...(event.text ? { text: event.text } : {}),
        ...(event.sticker ? { sticker: event.sticker } : {}),
        ...(event.stickerName ? { stickerName: event.stickerName } : {}),
        sentAt: Date.now(),
      }, member.id);
      return;
    }
    if (event.type === "browser.tabs" || event.type === "browser.tab.event") {
      this.broadcast(room.id, { ...event, memberId: member.id }, member.id);
      return;
    }
    if (event.type === "poke.send") {
      const peer = this.db.prepare("SELECT id FROM members WHERE room_id = ? AND id != ?").get(room.id, member.id) as { id: string } | undefined;
      if (!peer || this.sockets.get(peer.id)?.readyState !== WebSocket.OPEN) {
        this.send(socket, { type: "error", code: "PARTNER_OFFLINE", message: "对方当前离线" });
        return;
      }
      const previous = this.lastPoke.get(member.id) ?? 0;
      const remaining = 10000 - (Date.now() - previous);
      if (remaining > 0) {
        this.send(socket, { type: "error", code: "POKE_COOLDOWN", message: "戳一戳冷却中", retryAfterMs: remaining });
        return;
      }
      this.lastPoke.set(member.id, Date.now());
      this.broadcast(room.id, { type: "poke.received", memberId: member.id }, member.id);
      this.send(socket, { type: "poke.ack" });
      return;
    }
    if (event.type === "member.avatar.updated") {
      const avatar = event.avatar ?? null;
      this.db.prepare("UPDATE members SET avatar = ? WHERE id = ?").run(avatar, member.id);
      member.avatar = avatar;
      this.broadcast(room.id, { type: "member.avatar.updated", memberId: member.id, avatar }, member.id);
      return;
    }
    if (event.type === "member.remove") {
      if (!member.is_host) {
        this.send(socket, { type: "error", code: "FORBIDDEN", message: "只有主机可以移除成员" });
        return;
      }
      const target = this.db.prepare(
        "SELECT id FROM members WHERE room_id = ? AND is_host = 0 ORDER BY is_active DESC, joined_at DESC LIMIT 1",
      ).get(room.id) as { id: string } | undefined;
      if (!target) {
        this.send(socket, { type: "error", code: "MEMBER_NOT_FOUND", message: "没有可移除的成员" });
        return;
      }
      const targetSocket = this.sockets.get(target.id);
      this.sockets.delete(target.id);
      this.db.prepare("UPDATE members SET is_active = 0, token_hash = ?, allow_apps_view = 0 WHERE id = ?")
        .run(this.hashToken(randomBytes(32).toString("base64url")), target.id);
      this.broadcast(room.id, { type: "member.left", memberId: target.id }, target.id);
      this.send(targetSocket, { type: "member.removed" });
      targetSocket?.close(4403, "removed by host");
      this.send(socket, { type: "member.remove.ack" });
      return;
    }
    throw new Error("未处理的服务端事件");
  }

  private executeDissolution(
    roomCode: string,
    memberId: string,
    tokenHash: string,
    requestId: string,
  ): DissolutionExecution {
    const now = Date.now();
    for (const [id, completed] of this.completedDissolutions) {
      if (completed.expiresAt <= now) this.completedDissolutions.delete(id);
    }
    const previous = this.completedDissolutions.get(requestId);
    if (previous) {
      if (previous.roomCode !== roomCode || previous.memberId !== memberId) {
        return { result: { status: "error", code: "FORBIDDEN", message: "无权解散此房间。" }, newlyDissolved: false, memberIds: [] };
      }
      return { result: { status: "already_dissolved" }, newlyDissolved: false, memberIds: [] };
    }

    try {
      const transaction = this.db.transaction(() => {
        const room = this.db.prepare(
          "SELECT * FROM rooms WHERE room_code = ? COLLATE NOCASE AND status = 'active'",
        ).get(roomCode) as RoomRow | undefined;
        if (!room) throw new DissolutionError("ROOM_NOT_FOUND", "房间不存在或已经解散。");
        const member = this.db.prepare(
          "SELECT id FROM members WHERE id = ? AND room_id = ? AND token_hash = ? AND is_active = 1",
        ).get(memberId, room.id, tokenHash);
        if (!member) throw new DissolutionError("FORBIDDEN", "当前成员无权解散此房间。");

        const memberIds = (this.db.prepare("SELECT id FROM members WHERE room_id = ?").all(room.id) as Array<{ id: string }>)
          .map((row) => row.id);
        this.db.prepare("INSERT OR REPLACE INTO dissolved_rooms (room_code, dissolved_at) VALUES (?, ?)")
          .run(room.room_code, new Date().toISOString());
        this.db.prepare("DELETE FROM messages WHERE room_id = ?").run(room.id);
        this.db.prepare("DELETE FROM members WHERE room_id = ?").run(room.id);
        this.db.prepare("DELETE FROM rooms WHERE id = ?").run(room.id);
        return memberIds;
      });
      const memberIds = transaction();
      this.completedDissolutions.set(requestId, { roomCode, memberId, expiresAt: now + 10 * 60_000 });
      return { result: { status: "dissolved" }, newlyDissolved: true, memberIds };
    } catch (error) {
      if (error instanceof DissolutionError) {
        return { result: { status: "error", code: error.code, message: error.message }, newlyDissolved: false, memberIds: [] };
      }
      console.error("解散房间事务失败：", error instanceof Error ? error.stack ?? error.message : error);
      return {
        result: { status: "error", code: "DATABASE_ERROR", message: "数据库错误，房间未解散，请重试。" },
        newlyDissolved: false,
        memberIds: [],
      };
    }
  }

  private executeMemberLeave(roomId: string, memberId: string, tokenHash: string, isHost: boolean): LeaveMemberResult {
    if (isHost) {
      return {
        status: "error",
        code: "HOST_CANNOT_LEAVE",
        message: "主机不能单独退出房间；如需结束房间，请解散房间。",
      };
    }

    try {
      const transaction = this.db.transaction(() => {
        const member = this.db.prepare(
          "SELECT id FROM members WHERE id = ? AND room_id = ? AND token_hash = ? AND is_active = 1 AND is_host = 0",
        ).get(memberId, roomId, tokenHash);
        if (!member) throw new MemberLeaveError("FORBIDDEN", "当前成员无权退出此房间。");
        this.db.prepare(
          "UPDATE members SET is_active = 0, token_hash = ?, allow_apps_view = 0, last_seen_at = ? WHERE id = ?",
        ).run(this.hashToken(randomBytes(32).toString("base64url")), new Date().toISOString(), memberId);
      });
      transaction();
      return { status: "left" };
    } catch (error) {
      if (error instanceof MemberLeaveError) {
        return { status: "error", code: error.code, message: error.message };
      }
      console.error("成员退出房间事务失败：", error instanceof Error ? error.stack ?? error.message : error);
      return {
        status: "error",
        code: "DATABASE_ERROR",
        message: "数据库错误，未能退出房间，请重试。",
      };
    }
  }

  private finishMemberLeave(roomId: string, memberId: string): void {
    this.broadcast(roomId, { type: "member.left", memberId }, memberId);
    const socket = this.sockets.get(memberId);
    if (socket) {
      this.sockets.delete(memberId);
      this.socketCleanup.get(socket)?.();
      socket.close(4005, "member left room");
    }
    this.eventRates.delete(memberId);
    this.lastPoke.delete(memberId);
  }

  private finishDissolution(memberIds: string[], requesterId: string, notifyRequester: boolean): void {
    for (const memberId of memberIds) {
      const socket = this.sockets.get(memberId);
      if (memberId !== requesterId || notifyRequester) this.send(socket, { type: "room.dissolved" });
      if (socket) {
        this.sockets.delete(memberId);
        this.socketCleanup.get(socket)?.();
        socket.close(4004, "room dissolved");
      }
      this.eventRates.delete(memberId);
      this.lastPoke.delete(memberId);
    }
  }

  private allowAttempt(ip: string): boolean {
    const now = Date.now();
    const attempt = this.attempts.get(ip);
    if (!attempt || attempt.resetAt <= now) {
      this.attempts.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (attempt.count >= 10) return false;
    attempt.count += 1;
    return true;
  }

  private allowMemberEvent(memberId: string): boolean {
    const now = Date.now();
    const rate = this.eventRates.get(memberId);
    if (!rate || rate.resetAt <= now) {
      this.eventRates.set(memberId, { count: 1, resetAt: now + 10000 });
      return true;
    }
    if (rate.count >= 30) return false;
    rate.count += 1;
    return true;
  }

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  private getPeer(roomId: string, memberId: string): MemberRow | undefined {
    return this.db.prepare("SELECT * FROM members WHERE room_id = ? AND id != ? AND is_active = 1")
      .get(roomId, memberId) as MemberRow | undefined;
  }

  private validateAvatarData(data: string | null | undefined): void {
    if (data == null) return;
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
    if (!match || match[2]!.length > 100 * 1024) throw new Error("头像格式无效");
    const bytes = Buffer.from(match[2]!, "base64");
    if (bytes.length === 0 || bytes.toString("base64").replace(/=+$/, "") !== match[2]!.replace(/=+$/, "")) {
      throw new Error("头像编码无效");
    }
    const mime = match[1];
    const validSignature = mime === "png"
      ? bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : mime === "jpeg"
        ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        : bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    if (!validSignature) throw new Error("头像图片类型与内容不匹配");
  }

  private send(socket: WebSocket | undefined, value: unknown): void {
    if (socket?.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(value), (error) => {
        if (error) console.error("WebSocket 事件发送失败：", error.message);
      });
    } catch (error) {
      console.error("WebSocket 事件发送失败：", error instanceof Error ? error.message : error);
    }
  }

  private broadcast(roomId: string, value: unknown, exceptMemberId?: string): void {
    const members = this.db.prepare("SELECT id FROM members WHERE room_id = ?").all(roomId) as Array<{ id: string }>;
    for (const member of members) {
      if (member.id !== exceptMemberId) this.send(this.sockets.get(member.id), value);
    }
  }

  private async readJson(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += Buffer.byteLength(chunk);
      if (size > 160 * 1024) throw new Error("请求内容过大");
      chunks.push(Buffer.from(chunk));
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } catch {
      throw new Error("请求必须是有效的 JSON");
    }
  }

  private sendJson(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status).end(JSON.stringify(body));
  }

  private errorStatus(message: string): number {
    if (message.includes("房间已解散")) return 410;
    if (message.includes("已存在") || message.includes("已满")) return 409;
    if (message.includes("号或密码")) return 401;
    if (message.includes("过大")) return 413;
    return 400;
  }

  private errorCode(message: string): string {
    if (message.includes("房间已解散")) return "ROOM_DISSOLVED";
    if (message.includes("已存在")) return "ROOM_EXISTS";
    if (message.includes("已满")) return "ROOM_FULL";
    if (message.includes("号或密码")) return "INVALID_CREDENTIALS";
    return "BAD_REQUEST";
  }
}
