import { RoomServer } from "./index.js";

const server = new RoomServer({
  host: process.env.TONGPIN_HOST ?? "0.0.0.0",
  port: Number(process.env.TONGPIN_PORT ?? 8787),
  dataDirectory: process.env.TONGPIN_DATA_DIR ?? "./data",
});

try {
  await server.start();
  console.log(`心房房间服务已启动：${server.address.host}:${server.address.port}`);
} catch (error) {
  console.error("心房房间服务启动失败：", error);
  server.close();
  process.exitCode = 1;
}

const shutdown = async (): Promise<void> => {
  await server.stop();
  server.close();
};

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
