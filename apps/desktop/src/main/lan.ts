import { createHash, randomBytes } from "node:crypto";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export function lanPair(code: string) {
  if (!/^XF-[a-f0-9]{32}$/.test(code)) throw new Error("请输入完整的 XF- 邀请码");
  const hash = createHash("sha256").update(code.slice(3)).digest();
  const subnet = "10." + (160 + hash[0]! % 64) + "." + hash[1];
  return { host: subnet + ".1", guest: subnet + ".2" };
}

export function readPeer(json: string, local: string, remote: string) {
  const rows: {ipv4: string; cost: string; lat_ms: string; loss_rate: string}[] = JSON.parse(json);
  if (!rows.some(row => row.ipv4 === local && row.cost === "Local")) return;
  const peer = rows.find(row => row.ipv4 === remote && row.cost !== "Local");
  if (peer) return { direct: peer.cost === "p2p", latency: Number(peer.lat_ms) || null, loss: peer.loss_rate };
}

export class CoupleLan {
  private child: ChildProcess | undefined;
  private code = "";
  private host = false;
  private error = "";
  private stopping = false;
  private started = 0;
  constructor(private directory: string) {}

  get local() {
    if (!this.child || !this.code) return "";
    const pair = lanPair(this.code);
    const address = this.host ? pair.host : pair.guest;
    return networkInterfaces().XinFang?.some(n => n.address === address) ? address : "";
  }

  start(host: boolean, invitation: string) {
    if (this.child) throw new Error("请先断开当前网络");
    const code = invitation.trim() || (host ? "XF-" + randomBytes(16).toString("hex") : "");
    lanPair(code);
    if (networkInterfaces().XinFang?.some(n => n.family === "IPv4")) throw new Error("心房网卡正被占用，请先退出其他心房实例");
    this.host = host;
    this.code = code;
    this.error = "";
    this.started = Date.now();
    this.stopping = false;
    const child = spawn(join(this.directory,"XinFangLan.exe"), [], {
      cwd: this.directory, stdio: ["pipe","ignore","ignore"], windowsHide: true,
    });
    this.child = child;
    child.stdin.on("error", () => {});
    child.stdin.write(code.slice(3) + (host ? " 1\n" : " 2\n"));
    child.once("error", () => { this.error = "组网组件未能启动，请完整解压心房"; });
    child.once("close", status => {
      if (this.child !== child) return;
      if (!this.stopping && !this.error) this.error = status === 6 ? "已取消 Windows 授权" :
        status === 3 ? "组网文件校验失败，请重新解压" : "组网启动失败，请检查网卡和授权（" + status + "）";
      this.child = undefined;
      this.stopping = false;
      this.code = "";
    });
    return code;
  }

  stop() {
    if (this.child && !this.stopping) {
      this.stopping = true;
      this.child.stdin?.end("stop\n");
    }
  }

  async status() {
    const current = this.child;
    const local = this.local;
    const pair = this.code ? lanPair(this.code) : undefined;
    const remote = pair && (this.host ? pair.guest : pair.host);
    let peer;
    if (local && remote && !this.stopping) {
      try {
        const result = await promisify(execFile)(join(this.directory,"easytier-cli.exe"),
          ["-p","127.0.0.1:28763","-o","json","peer"], { timeout: 2200, windowsHide: true });
        peer = readPeer(result.stdout, local, remote);
      } catch { /* Never infer peer connectivity from an adapter alone. */ }
    }
    if (this.child !== current) return { active: false, error: this.error };
    return { active: !!current, stopping: this.stopping, local, remote, peer, host: this.host,
      error: this.error || (current && !local && Date.now()-this.started > 30000 ? "网卡尚未就绪，请确认 Windows 授权或断开后重试" : "") };
  }
}
