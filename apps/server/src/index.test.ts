import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { WebSocket } from "ws";
import { RoomServer } from "./index.js";

const activeServers: RoomServer[] = [];
const temporaryDirectories: string[] = [];
const databasePaths = new WeakMap<RoomServer, string>();
const inspectionDatabases: Database.Database[] = [];

async function createStartedServer(databasePath?: string): Promise<RoomServer> {
  const directory = databasePath ? undefined : mkdtempSync(join(tmpdir(), "tongpin-test-"));
  if (directory) temporaryDirectories.push(directory);
  const path = databasePath ?? join(directory!, "tongpin.sqlite");
  const server = new RoomServer({
    host: "127.0.0.1",
    port: 0,
    databasePath: path,
  });
  databasePaths.set(server, path);
  await server.start();
  activeServers.push(server);
  return server;
}

async function postJson(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function inspectDatabase(server: RoomServer): Database.Database {
  const path = databasePaths.get(server);
  if (!path) throw new Error("测试数据库路径未记录");
  const database = new Database(path);
  inspectionDatabases.push(database);
  return database;
}

async function createRoomPair(server: RoomServer, roomCode: string): Promise<{ host: any; guest: any }> {
  const baseUrl = `http://127.0.0.1:${server.address.port}`;
  const host = await postJson(`${baseUrl}/api/rooms`, { roomCode, password: "secret123", nickname: "主机" });
  const guest = await postJson(`${baseUrl}/api/rooms/join`, { roomCode, password: "secret123", nickname: "对方" });
  expect(host.status).toBe(201);
  expect(guest.status).toBe(200);
  return { host: host.body, guest: guest.body };
}

async function authenticateSocket(server: RoomServer, roomCode: string, token: string, deviceId?: string): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  const authenticated = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("等待 auth.ok 超时")), 3000);
    const listener = (data: Buffer): void => {
      const event = JSON.parse(data.toString()) as { type: string };
      if (event.type !== "auth.ok") return;
      clearTimeout(timer);
      socket.removeListener("message", listener);
      resolve();
    };
    socket.on("message", listener);
  });
  socket.send(JSON.stringify({ type: "auth", roomCode, token, deviceId }));
  await authenticated;
  return socket;
}

function waitForEvent(socket: WebSocket, type: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const listener = (data: Buffer): void => {
      const event = JSON.parse(data.toString()) as { type: string };
      if (event.type !== type) return;
      clearTimeout(timeout);
      socket.removeListener("message", listener);
      resolve(event);
    };
    const timeout = setTimeout(() => {
      socket.removeListener("message", listener);
      reject(new Error(`等待 ${type} 超时`));
    }, 3000);
    socket.on("message", listener);
  });
}

function waitForClose(socket: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    socket.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (inspectionDatabases.length) inspectionDatabases.pop()?.close();
  while (activeServers.length) {
    const server = activeServers.pop();
    await server?.stop();
    server?.close();
  }
  while (temporaryDirectories.length) {
    const directory = temporaryDirectories.pop();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
});

describe("RoomServer", () => {
  it("creates a room, joins its second member and rejects a third", async () => {
    const server = await createStartedServer();
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const host = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "Our_Room",
      password: "secret123",
      nickname: "小频",
    });
    expect(host.status).toBe(201);
    expect(host.body.isHost).toBe(true);

    const guest = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "our_room",
      password: "secret123",
      nickname: "小同",
    });
    expect(guest.status).toBe(200);

    const full = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "our_room",
      password: "secret123",
      nickname: "访客",
    });
    expect(full.status).toBe(409);
    expect(full.body.error).toBe("ROOM_FULL");
  });

  it("authenticates sockets and delivers persisted chat messages", async () => {
    const server = await createStartedServer();
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const hostResponse = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "chat-room",
      password: "secure123",
      nickname: "主机",
    });
    const guestResponse = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "chat-room",
      password: "secure123",
      nickname: "对方",
    });
    const hostSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    const guestSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);

    const waitFor = (socket: WebSocket, type: string): Promise<any> =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`等待 ${type} 超时`)), 3000);
        socket.on("message", (data) => {
          const event = JSON.parse(data.toString()) as { type: string };
          if (event.type === type) {
            clearTimeout(timeout);
            resolve(event);
          }
        });
      });

    await Promise.all([
      new Promise<void>((resolve) => hostSocket.once("open", resolve)),
      new Promise<void>((resolve) => guestSocket.once("open", resolve)),
    ]);
    const hostAuthenticated = waitFor(hostSocket, "auth.ok");
    const guestAuthenticated = waitFor(guestSocket, "auth.ok");
    hostSocket.send(JSON.stringify({ type: "auth", roomCode: "chat-room", token: hostResponse.body.token }));
    guestSocket.send(JSON.stringify({ type: "auth", roomCode: "chat-room", token: guestResponse.body.token }));
    await Promise.all([hostAuthenticated, guestAuthenticated]);

    const received = waitFor(guestSocket, "message.new");
    const acknowledged = waitFor(hostSocket, "message.ack");
    hostSocket.send(JSON.stringify({
      type: "message.send",
      clientMsgId: "fcb57d14-2916-4e23-a329-52e0c70f465a",
      content: "你好",
    }));
    expect((await acknowledged).seq).toBe(1);
    expect((await received).content).toBe("你好");
    hostSocket.close();
    guestSocket.close();
  });

  it("returns one generic error for a missing room or wrong password", async () => {
    const server = await createStartedServer();
    const result = await postJson(`http://127.0.0.1:${server.address.port}/api/rooms/join`, {
      roomCode: "unknown",
      password: "wrongpass",
      nickname: "访客",
    });
    expect(result.status).toBe(401);
    expect(result.body.error).toBe("INVALID_CREDENTIALS");
  });

  it("retains a dissolved-room notice for an offline member", async () => {
    const server = await createStartedServer();
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const host = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "goodbye",
      password: "secure123",
      nickname: "主机",
    });
    const guest = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "goodbye",
      password: "secure123",
      nickname: "对方",
    });
    const hostSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => hostSocket.once("open", resolve));
    const authenticated = new Promise<void>((resolve) => {
      hostSocket.on("message", (data) => {
        if ((JSON.parse(data.toString()) as { type: string }).type === "auth.ok") resolve();
      });
    });
    hostSocket.send(JSON.stringify({ type: "auth", roomCode: "goodbye", token: host.body.token }));
    await authenticated;
    hostSocket.send(JSON.stringify({
      type: "room.dissolve",
      requestId: "94e182f0-8f7c-4261-9001-1eef5f715c2f",
    }));
    await new Promise<void>((resolve) => hostSocket.once("close", () => resolve()));

    const offlineGuest = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => offlineGuest.once("open", resolve));
    const dissolved = new Promise<any>((resolve) => {
      offlineGuest.on("message", (data) => {
        const event = JSON.parse(data.toString()) as { type: string };
        if (event.type === "room.dissolved") resolve(event);
      });
    });
    offlineGuest.send(JSON.stringify({ type: "auth", roomCode: "goodbye", token: guest.body.token }));
    expect(await dissolved).toEqual({ type: "room.dissolved" });
    hostSocket.close();
    offlineGuest.close();
  });

  it("dissolves a populated room transactionally when the host requests it", async () => {
    const server = await createStartedServer();
    const { host, guest } = await createRoomPair(server, "host-dissolve");
    const hostSocket = await authenticateSocket(server, "host-dissolve", host.token);
    const guestSocket = await authenticateSocket(server, "host-dissolve", guest.token);
    const database = inspectDatabase(server);
    database.pragma("foreign_keys = ON");

    const messageAck = waitForEvent(hostSocket, "message.ack");
    hostSocket.send(JSON.stringify({
      type: "message.send",
      clientMsgId: "455f388a-0add-49c9-a871-efac1a501ab5",
      content: "private history to remove",
    }));
    await messageAck;

    const hostResult = waitForEvent(hostSocket, "room.dissolve.result");
    const hostNotice = waitForEvent(hostSocket, "room.dissolved");
    const guestNotice = waitForEvent(guestSocket, "room.dissolved");
    const hostClosed = waitForClose(hostSocket);
    const guestClosed = waitForClose(guestSocket);
    hostSocket.send(JSON.stringify({
      type: "room.dissolve",
      requestId: "4900b1bb-2424-44db-ad59-303cf7620f92",
    }));

    expect((await hostResult).status).toBe("dissolved");
    expect(await hostNotice).toEqual({ type: "room.dissolved" });
    expect(await guestNotice).toEqual({ type: "room.dissolved" });
    expect((await hostClosed).code).toBe(4004);
    expect((await guestClosed).code).toBe(4004);
    expect(database.prepare("SELECT COUNT(*) AS count FROM rooms").get()).toEqual({ count: 0 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM members").get()).toEqual({ count: 0 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM messages").get()).toEqual({ count: 0 });
    expect(database.pragma("foreign_key_check")).toEqual([]);

    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    expect((await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "host-dissolve",
      password: "secret123",
      nickname: "旧设备",
    })).status).toBe(410);
    const replacement = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "host-dissolve",
      password: "secret123",
      nickname: "新主机",
    });
    expect(replacement.status).toBe(201);
    expect(replacement.body.token).not.toBe(host.token);

    const staleSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => staleSocket.once("open", resolve));
    const staleClose = waitForClose(staleSocket);
    staleSocket.send(JSON.stringify({ type: "auth", roomCode: "host-dissolve", token: host.token }));
    expect((await staleClose).code).toBe(4403);
  });

  it("allows a client member to request dissolution through the host server", async () => {
    const server = await createStartedServer();
    const { host, guest } = await createRoomPair(server, "client-dissolve");
    const hostSocket = await authenticateSocket(server, "client-dissolve", host.token);
    const guestSocket = await authenticateSocket(server, "client-dissolve", guest.token);
    const hostNotice = waitForEvent(hostSocket, "room.dissolved");
    const guestResult = waitForEvent(guestSocket, "room.dissolve.result");
    const guestNotice = waitForEvent(guestSocket, "room.dissolved");
    const hostClosed = waitForClose(hostSocket);
    const guestClosed = waitForClose(guestSocket);
    guestSocket.send(JSON.stringify({
      type: "room.dissolve",
      requestId: "5e04765f-c523-4b7f-bc02-68cd9aed743e",
    }));

    expect((await guestResult).status).toBe("dissolved");
    expect(await hostNotice).toEqual({ type: "room.dissolved" });
    expect(await guestNotice).toEqual({ type: "room.dissolved" });
    expect((await hostClosed).code).toBe(4004);
    expect((await guestClosed).code).toBe(4004);
    const database = inspectDatabase(server);
    expect(database.pragma("foreign_key_check")).toEqual([]);
  });

  it("lets a guest leave without dissolving the room and allows a replacement member to join", async () => {
    const server = await createStartedServer();
    const { host, guest } = await createRoomPair(server, "guest-leave");
    const hostSocket = await authenticateSocket(server, "guest-leave", host.token);
    const guestSocket = await authenticateSocket(server, "guest-leave", guest.token);
    const database = inspectDatabase(server);

    const hostLeaveResult = waitForEvent(hostSocket, "member.leave.result");
    hostSocket.send(JSON.stringify({
      type: "member.leave",
      requestId: "76007f79-8029-48ea-bb8c-edf6bc1b2b10",
    }));
    expect(await hostLeaveResult).toMatchObject({
      status: "error",
      code: "HOST_CANNOT_LEAVE",
    });

    const messageAck = waitForEvent(guestSocket, "message.ack");
    guestSocket.send(JSON.stringify({
      type: "message.send",
      clientMsgId: "45f6b764-a679-4400-b53f-292a1b414a19",
      content: "message retained after leaving",
    }));
    await messageAck;

    const leaveResult = waitForEvent(guestSocket, "member.leave.result");
    const leaveNotice = waitForEvent(hostSocket, "member.left");
    const guestClosed = waitForClose(guestSocket);
    guestSocket.send(JSON.stringify({
      type: "member.leave",
      requestId: "655086d6-1886-4865-b283-677c14565d55",
    }));

    expect(await leaveResult).toMatchObject({ status: "left" });
    expect(await leaveNotice).toEqual({ type: "member.left", memberId: guest.memberId });
    expect(await guestClosed).toMatchObject({ code: 4005, reason: "member left room" });
    expect(hostSocket.readyState).toBe(WebSocket.OPEN);
    expect(database.prepare("SELECT COUNT(*) AS count FROM rooms").get()).toEqual({ count: 1 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM members WHERE is_active = 1").get()).toEqual({ count: 1 });
    expect(database.prepare("SELECT is_active FROM members WHERE id = ?").get(guest.memberId)).toEqual({ is_active: 0 });
    expect(database.prepare("SELECT content FROM messages").get()).toEqual({ content: "message retained after leaving" });
    expect(database.pragma("foreign_key_check")).toEqual([]);

    const staleSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => staleSocket.once("open", resolve));
    const staleClose = waitForClose(staleSocket);
    staleSocket.send(JSON.stringify({ type: "auth", roomCode: "guest-leave", token: guest.token }));
    expect((await staleClose).code).toBe(4403);

    const replacement = await postJson(`http://127.0.0.1:${server.address.port}/api/rooms/join`, {
      roomCode: "guest-leave",
      password: "secret123",
      nickname: "新成员",
    });
    expect(replacement.status).toBe(200);
    expect(database.prepare("SELECT COUNT(*) AS count FROM members WHERE is_active = 1").get()).toEqual({ count: 2 });
    hostSocket.close();
    staleSocket.close();
  });

  it("restores the same device in a full room after rotating its old token", async () => {
    const server = await createStartedServer();
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const host = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "device-restore",
      password: "secret123",
      nickname: "主机",
      deviceId: "4de0df2a-8008-43c2-a5c7-ef76d5d764a5",
    });
    const guest = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "device-restore",
      password: "secret123",
      nickname: "客户端",
      deviceId: "68cdf920-e0a7-4886-96c8-f23012cdf7a3",
    });
    expect(host.status).toBe(201);
    expect(guest.status).toBe(200);
    const wrongPassword = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "device-restore",
      password: "wrongpass",
      nickname: "客户端",
      deviceId: "68cdf920-e0a7-4886-96c8-f23012cdf7a3",
    });
    expect(wrongPassword.status).toBe(401);

    const restored = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "device-restore",
      password: "secret123",
      nickname: "客户端恢复",
      deviceId: "68cdf920-e0a7-4886-96c8-f23012cdf7a3",
    });
    expect(restored.status).toBe(200);
    expect(restored.body.memberId).toBe(guest.body.memberId);
    expect(restored.body.token).not.toBe(guest.body.token);

    const staleSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => staleSocket.once("open", resolve));
    const staleClose = waitForClose(staleSocket);
    staleSocket.send(JSON.stringify({
      type: "auth",
      roomCode: "device-restore",
      token: guest.body.token,
    }));
    expect((await staleClose).code).toBe(4403);
    const currentSocket = await authenticateSocket(server, "device-restore", restored.body.token);
    const database = inspectDatabase(server);
    expect(database.prepare("SELECT COUNT(*) AS count FROM members WHERE room_id = (SELECT id FROM rooms WHERE room_code = ?) AND is_active = 1")
      .get("device-restore")).toEqual({ count: 2 });
    expect(database.prepare("SELECT device_id FROM members WHERE id = ?").get(restored.body.memberId))
      .toEqual({ device_id: "68cdf920-e0a7-4886-96c8-f23012cdf7a3" });
    currentSocket.close();
    staleSocket.close();
  });

  it("upgrades a legacy member record to the stable device ID at authentication", async () => {
    const server = await createStartedServer();
    const { guest } = await createRoomPair(server, "legacy-device");
    const stableDeviceId = "bca3e035-0484-401c-9a6c-dcba3f752f31";
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const restored = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "legacy-device",
      password: "secret123",
      nickname: "客户端恢复",
      deviceId: stableDeviceId,
      previousMemberId: guest.memberId,
    });
    expect(restored.status).toBe(200);
    expect(restored.body.memberId).toBe(guest.memberId);
    expect(restored.body.token).not.toBe(guest.token);
    const staleSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => staleSocket.once("open", resolve));
    const staleClose = waitForClose(staleSocket);
    staleSocket.send(JSON.stringify({ type: "auth", roomCode: "legacy-device", token: guest.token }));
    expect((await staleClose).code).toBe(4403);
    const socket = await authenticateSocket(server, "legacy-device", restored.body.token, stableDeviceId);
    const database = inspectDatabase(server);
    expect(database.prepare("SELECT device_id FROM members WHERE id = ?").get(guest.memberId))
      .toEqual({ device_id: stableDeviceId });
    socket.close();
    staleSocket.close();
  });

  it("rolls back a failed member leave and leaves the member connected", async () => {
    const server = await createStartedServer();
    const { host, guest } = await createRoomPair(server, "leave-rollback");
    const hostSocket = await authenticateSocket(server, "leave-rollback", host.token);
    const guestSocket = await authenticateSocket(server, "leave-rollback", guest.token);
    const database = inspectDatabase(server);
    database.exec(`
      CREATE TRIGGER fail_member_leave BEFORE UPDATE OF is_active ON members
      WHEN OLD.id = '${guest.memberId}' AND NEW.is_active = 0
      BEGIN
        SELECT RAISE(ABORT, 'simulated member leave failure');
      END;
    `);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const hostNotices: unknown[] = [];
    const hostListener = (data: Buffer): void => {
      const event = JSON.parse(data.toString()) as { type: string };
      if (event.type === "member.left") hostNotices.push(event);
    };
    hostSocket.on("message", hostListener);

    const leaveResult = waitForEvent(guestSocket, "member.leave.result");
    guestSocket.send(JSON.stringify({
      type: "member.leave",
      requestId: "16fdb663-c8ee-4fe0-8968-c1b377353183",
    }));
    expect(await leaveResult).toMatchObject({
      status: "error",
      code: "DATABASE_ERROR",
      message: "数据库错误，未能退出房间，请重试。",
    });
    expect(guestSocket.readyState).toBe(WebSocket.OPEN);
    expect(database.prepare("SELECT is_active FROM members WHERE id = ?").get(guest.memberId)).toEqual({ is_active: 1 });
    expect(hostNotices).toEqual([]);
    expect(database.pragma("foreign_key_check")).toEqual([]);
    const logged = log.mock.calls.flat().map(String).join("\n");
    expect(logged).not.toContain(host.token);
    expect(logged).not.toContain(guest.token);
    expect(logged).not.toContain("secret123");

    hostSocket.removeListener("message", hostListener);
    hostSocket.close();
    guestSocket.close();
  });

  it("returns an idempotent result for a repeated dissolution request", async () => {
    const server = await createStartedServer();
    const { host } = await createRoomPair(server, "repeat-dissolve");
    const request = {
      roomCode: "repeat-dissolve",
      memberId: host.memberId,
      token: host.token,
      requestId: "50dde5f9-e799-47f6-b57d-bca1289e70c8",
    };

    expect(server.dissolveRoom(request)).toEqual({ status: "dissolved" });
    expect(server.dissolveRoom(request)).toEqual({ status: "already_dissolved" });
  });

  it("rolls back a failed dissolution and does not disclose private room data in logs", async () => {
    const server = await createStartedServer();
    const { host, guest } = await createRoomPair(server, "rollback-fail");
    const hostSocket = await authenticateSocket(server, "rollback-fail", host.token);
    const guestSocket = await authenticateSocket(server, "rollback-fail", guest.token);
    const database = inspectDatabase(server);
    database.pragma("foreign_keys = ON");
    database.exec(`
      CREATE TRIGGER fail_room_delete BEFORE DELETE ON rooms
      BEGIN
        SELECT RAISE(ABORT, 'simulated room deletion failure');
      END;
    `);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const guestDissolveEvents: unknown[] = [];
    const guestEventListener = (data: Buffer): void => {
      const event = JSON.parse(data.toString()) as { type: string };
      if (event.type === "room.dissolved") guestDissolveEvents.push(event);
    };
    guestSocket.on("message", guestEventListener);
    const guestMessage = waitForEvent(guestSocket, "message.new");
    hostSocket.send(JSON.stringify({
      type: "message.send",
      clientMsgId: "055dcc99-70b6-4e70-baa0-3a9ac204fdbc",
      content: "do not write this to logs",
    }));
    await guestMessage;
    const failureResult = waitForEvent(hostSocket, "room.dissolve.result");
    hostSocket.send(JSON.stringify({
      type: "room.dissolve",
      requestId: "3dd71a2c-c8d1-4161-b107-92acf0f7eff6",
    }));

    expect(await failureResult).toMatchObject({
      status: "error",
      code: "DATABASE_ERROR",
      message: "数据库错误，房间未解散，请重试。",
    });
    expect(database.prepare("SELECT COUNT(*) AS count FROM rooms").get()).toEqual({ count: 1 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM members").get()).toEqual({ count: 2 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM messages").get()).toEqual({ count: 1 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM dissolved_rooms").get()).toEqual({ count: 0 });
    expect(database.pragma("foreign_key_check")).toEqual([]);
    expect(guestDissolveEvents).toEqual([]);
    const logged = log.mock.calls.flat().map(String).join("\n");
    expect(logged).not.toContain(host.token);
    expect(logged).not.toContain(guest.token);
    expect(logged).not.toContain("secret123");
    expect(logged).not.toContain("do not write this to logs");

    database.exec("DROP TRIGGER fail_room_delete");
    guestSocket.removeListener("message", guestEventListener);
    const retryResult = waitForEvent(hostSocket, "room.dissolve.result");
    const retryNotice = waitForEvent(guestSocket, "room.dissolved");
    const hostClosed = waitForClose(hostSocket);
    const guestClosed = waitForClose(guestSocket);
    hostSocket.send(JSON.stringify({
      type: "room.dissolve",
      requestId: "2ed2f7fc-4c15-41dd-85fd-24d902ce66c7",
    }));
    expect((await retryResult).status).toBe("dissolved");
    expect(await retryNotice).toEqual({ type: "room.dissolved" });
    expect((await hostClosed).code).toBe(4004);
    expect((await guestClosed).code).toBe(4004);
  });

  it("rejects dissolution from a member whose token is not valid", async () => {
    const server = await createStartedServer();
    const { host } = await createRoomPair(server, "noauth-dissolve");
    expect(server.dissolveRoom({
      roomCode: "noauth-dissolve",
      memberId: host.memberId,
      token: "not-the-room-token",
      requestId: "1d680d6b-e7d1-4e40-8252-5af93531ab1e",
    })).toMatchObject({ status: "error", code: "FORBIDDEN" });
    const database = inspectDatabase(server);
    expect(database.prepare("SELECT COUNT(*) AS count FROM rooms").get()).toEqual({ count: 1 });
  });

  it("revokes a removed token and allows a replacement member without deleting chat history", async () => {
    const server = await createStartedServer();
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const host = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "replacement",
      password: "secure123",
      nickname: "主机",
    });
    const guest = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "replacement",
      password: "secure123",
      nickname: "旧设备",
    });
    const hostSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => hostSocket.once("open", resolve));
    const waitFor = (type: string): Promise<any> =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`等待 ${type} 超时`)), 3000);
        hostSocket.on("message", (data) => {
          const event = JSON.parse(data.toString()) as { type: string };
          if (event.type === type) {
            clearTimeout(timeout);
            resolve(event);
          }
        });
      });
    const authenticated = waitFor("auth.ok");
    hostSocket.send(JSON.stringify({ type: "auth", roomCode: "replacement", token: host.body.token }));
    await authenticated;
    const messageAck = waitFor("message.ack");
    hostSocket.send(JSON.stringify({
      type: "message.send",
      clientMsgId: "cbb3f729-dd40-4bd0-960a-4e9d24852057",
      content: "历史消息保留",
    }));
    await messageAck;
    const removalAck = waitFor("member.remove.ack");
    const memberLeft = waitFor("member.left");
    hostSocket.send(JSON.stringify({ type: "member.remove" }));
    await removalAck;
    expect(await memberLeft).toEqual({ type: "member.left", memberId: guest.body.memberId });
    const database = inspectDatabase(server);
    expect(database.prepare("SELECT is_active FROM members WHERE id = ?").get(guest.body.memberId)).toEqual({ is_active: 0 });
    expect(database.pragma("foreign_key_check")).toEqual([]);
    const staleSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => staleSocket.once("open", resolve));
    const staleClose = waitForClose(staleSocket);
    staleSocket.send(JSON.stringify({ type: "auth", roomCode: "replacement", token: guest.body.token }));
    expect((await staleClose).code).toBe(4403);
    const replacement = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "replacement",
      password: "secure123",
      nickname: "新设备",
    });
    expect(replacement.status).toBe(200);

    const newSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => newSocket.once("open", resolve));
    const history = new Promise<any>((resolve) => {
      newSocket.on("message", (data) => {
        const event = JSON.parse(data.toString()) as { type: string };
        if (event.type === "auth.ok") resolve(event);
      });
    });
    newSocket.send(JSON.stringify({ type: "auth", roomCode: "replacement", token: replacement.body.token }));
    expect((await history).history[0].content).toBe("历史消息保留");
    hostSocket.close();
    newSocket.close();
    staleSocket.close();
  });

  it("keeps room and message data across a complete server restart", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tongpin-restart-"));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, "tongpin.sqlite");
    let server = await createStartedServer(databasePath);
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const host = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "persistent",
      password: "secure123",
      nickname: "主机",
    });
    const socket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => socket.once("open", resolve));
    const waitForAuth = new Promise<any>((resolve) => {
      socket.on("message", (data) => {
        const event = JSON.parse(data.toString()) as { type: string };
        if (event.type === "auth.ok") resolve(event);
      });
    });
    socket.send(JSON.stringify({ type: "auth", roomCode: "persistent", token: host.body.token }));
    await waitForAuth;
    const messageAck = new Promise<void>((resolve) => {
      socket.on("message", (data) => {
        if ((JSON.parse(data.toString()) as { type: string }).type === "message.ack") resolve();
      });
    });
    socket.send(JSON.stringify({
      type: "message.send",
      clientMsgId: "ca331bf2-e79f-47c4-9b6d-48d87f4c68c5",
      content: "重启后仍然保留",
    }));
    await messageAck;
    socket.close();
    await server.stop();
    server.close();
    activeServers.splice(activeServers.indexOf(server), 1);

    server = await createStartedServer(databasePath);
    const restartedSocket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => restartedSocket.once("open", resolve));
    const recovered = new Promise<any>((resolve) => {
      restartedSocket.on("message", (data) => {
        const event = JSON.parse(data.toString()) as { type: string };
        if (event.type === "auth.ok") resolve(event);
      });
    });
    restartedSocket.send(JSON.stringify({ type: "auth", roomCode: "persistent", token: host.body.token }));
    const authEvent = await recovered;
    expect(authEvent.history).toHaveLength(1);
    expect(authEvent.history[0].content).toBe("重启后仍然保留");
    restartedSocket.close();
  });

  it("validates, stores, and restores room member avatars", async () => {
    const server = await createStartedServer();
    const baseUrl = `http://127.0.0.1:${server.address.port}`;
    const avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WioAAAAASUVORK5CYII=";
    const host = await postJson(`${baseUrl}/api/rooms`, {
      roomCode: "avatars",
      password: "secure123",
      nickname: "主机",
      avatar,
    });
    expect(host.status).toBe(201);
    expect((await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "avatars",
      password: "secure123",
      nickname: "错误头像",
      avatar: "data:image/png;base64,AA==",
    })).status).toBe(400);

    const guest = await postJson(`${baseUrl}/api/rooms/join`, {
      roomCode: "avatars",
      password: "secure123",
      nickname: "对方",
      avatar,
    });
    expect(guest.status).toBe(200);
    const socket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
    await new Promise<void>((resolve) => socket.once("open", resolve));
    const authenticated = new Promise<any>((resolve) => {
      socket.on("message", (data) => {
        const event = JSON.parse(data.toString()) as { type: string };
        if (event.type === "auth.ok") resolve(event);
      });
    });
    socket.send(JSON.stringify({ type: "auth", roomCode: "avatars", token: guest.body.token }));
    const authEvent = await authenticated;
    expect(authEvent.members.find((member: { id: string }) => member.id === host.body.memberId).avatar).toBe(avatar);
    expect(authEvent.members.find((member: { id: string }) => member.id === guest.body.memberId).avatar).toBe(avatar);
    socket.close();
  });

});
it("uses the current leader after reconnect and rejects obsolete video epochs", async () => {
  const server = await createStartedServer();
  const code = "video-pair";
  const { host, guest } = await createRoomPair(server, code);
  const a = await authenticateSocket(server, code, host.token);
  const first = waitForEvent(a, "browser.leader");
  a.send(JSON.stringify({ type: "browser.leader", leaderId: host.memberId }));
  await first;
  const b = await authenticateSocket(server, code, guest.token);
  const changed = waitForEvent(b, "browser.leader");
  a.send(JSON.stringify({ type: "browser.leader", leaderId: guest.memberId }));
  const { videoEpoch } = await changed;
  const next = waitForEvent(a, "video.state");
  const state = { type: "video.state", tabId: "tab", videoSessionId: "video", currentTime: 23,
    duration: 100, playbackRate: 1, paused: false, sentAt: Date.now() };
  b.send(JSON.stringify({ ...state, revision: 1, videoEpoch: videoEpoch - 1 }));
  b.send(JSON.stringify({ ...state, revision: 2, videoEpoch }));
  expect(await next).toMatchObject({ memberId: guest.memberId, videoEpoch, revision: 2 });
  a.close();
  b.close();
});

it("measures the guest connection and shares the result with the host", async () => {
  const server = await createStartedServer();
  const code = "lan-pair";
  const { host, guest } = await createRoomPair(server, code);
  const a = await authenticateSocket(server, code, host.token);
  const measured = waitForEvent(a, "network.latency");
  const b = await authenticateSocket(server, code, guest.token);
  expect((await measured).latencyMs).toBeGreaterThan(0);
  a.close();
  b.close();
});
