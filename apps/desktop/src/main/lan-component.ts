import { net } from "electron";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";


const release = "https://github.com/EasyTier/EasyTier/releases/download/v2.6.4/easytier-windows-x86_64-v2.6.4.zip";
const archiveHash = "27af91e270e554709b048bd32327fefd2dfce5062ae1e8701af7550c6f525f84";
const packetHash = "c7c03a87eac7243ccbe331554624b18803010b740e311fc8cfddb573096eacac";
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export function needsComponent(dir: string) {
  return !existsSync(join(dir, "Packet.dll"));
}

// The shareable build obtains this dependency directly from the upstream release.
export async function prepareLan(dir: string) {
  if (!needsComponent(dir)) return;
  const archive = join(dir, "easytier-windows-x86_64-v2.6.4.zip");
  let data: Buffer;
  try {
    if (existsSync(archive)) {
      data = await readFile(archive);
    } else {
      const response = await net.fetch(release, { signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw new Error("download");
      data = Buffer.from(await response.arrayBuffer());
    }
  } catch {
    throw new Error("下载失败，请重试或将官方 EasyTier 2.6.4 Windows x86_64 压缩包放入 resources/assets/lan。");
  }
  if (sha(data) !== archiveHash) throw new Error("组网压缩包校验失败，请重新下载官方版本");
  const packet = await new Promise<Buffer>((resolve, reject) => {
    const tar = execFile(join(process.env.SystemRoot || "C:\\Windows","System32","tar.exe"),
      ["-xOf", "-", "easytier-windows-x86_64/Packet.dll"], { encoding: "buffer", windowsHide: true, timeout: 30000 },
      (error, out) => error ? reject(new Error("Windows 解压失败，请检查系统 tar.exe")) : resolve(out));
    tar.stdin?.on("error", () => {});
    tar.stdin?.end(data);
  });
  if (sha(packet) !== packetHash) throw new Error("组网依赖校验失败");
  await writeFile(join(dir,"Packet.dll"),packet,{flag:"wx"}).catch(() => { throw new Error("请将心房完整解压到可写目录后重试"); });
}
