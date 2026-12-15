import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = join(desktop, "assets", "lan");
const system = process.env.SystemRoot || "C:\\Windows";
const name = "easytier-windows-x86_64-v2.6.4.zip";
const archive = process.env.XINFANG_EASYTIER_ZIP ? resolve(process.env.XINFANG_EASYTIER_ZIP) : join(desktop, "node_modules", name);
const binaries = {
  "easytier-core.exe": "da7eb2d24b5416f3d3407636949e964a0750e3f9dc53a828cb6799a57ead445d",
  "easytier-cli.exe": "d8783e851e944b44a9b71b39fd02f227ec0a2a82b3165c55ead5dd32dcde53a1",
  "wintun.dll": "e5da8447dc2c320edc0fc52fa01885c103de8c118481f683643cacc3220dafce",
};
function valid(file, expected) {
  return existsSync(file) && createHash("sha256").update(readFileSync(file)).digest("hex") === expected;
}
const ready = () => Object.entries(binaries).every(([file, hash]) => valid(join(dir, file), hash));
const archiveHash = "27af91e270e554709b048bd32327fefd2dfce5062ae1e8701af7550c6f525f84";
if (!ready()) {
  if (!process.env.XINFANG_EASYTIER_ZIP && !valid(archive, archiveHash)) {
    execFileSync(join(system, "System32", "curl.exe"), [
      "-fsSL", "--retry", "3", "--retry-all-errors", "--max-time", "180",
      "https://github.com/EasyTier/EasyTier/releases/download/v2.6.4/" + name, "-o", archive,
    ], { stdio: "inherit" });
  }
  if (!valid(archive, archiveHash)) throw new Error("EasyTier archive SHA-256 mismatch");
  execFileSync(join(system, "System32", "tar.exe"), [
    "-xf", archive, "-C", dir, "--strip-components", "1",
    ...Object.keys(binaries).map(file => "easytier-windows-x86_64/" + file),
  ]);
  if (!ready()) throw new Error("EasyTier binary SHA-256 mismatch");
}
execFileSync(join(system, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), [
  "/nologo", "/target:winexe", "/out:" + join(dir, "XinFangLan.exe"), join(desktop, "lan", "LanHost.cs"),
], { stdio: "inherit" });
