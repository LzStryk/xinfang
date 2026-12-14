import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const packageJson = JSON.parse(readFileSync(join(desktopDirectory, "package.json"), "utf8"));
const version = packageJson.version;
const source = join(desktopDirectory, "release", "win-unpacked");
const releaseDirectory = join(desktopDirectory, "release");
const staging = join(releaseDirectory, ".portable-staging");
const output = join(releaseDirectory, `XinFang-${version}-portable-install.zip`);

if (!existsSync(join(source, "心房.exe"))) {
  console.error("找不到 release/win-unpacked/心房.exe，请先运行 electron-builder 生成 win-unpacked。");
  process.exit(1);
}

rmSync(staging, { recursive: true, force: true });
rmSync(output, { force: true });
mkdirSync(join(staging, "app"), { recursive: true });

cpSync(source, join(staging, "app"), { recursive: true });
for (const file of ["Install.ps1", "Install.cmd"]) {
  cpSync(join(desktopDirectory, "installer", file), join(staging, file));
}
writeFileSync(
  join(staging, "说明.txt"),
  "解压后双击 Install.cmd，即可安装到本机并创建桌面快捷方式。不需要 Temp 目录。\r\n",
  "utf8",
);

const quote = (value) => `'${value.replace(/'/g, "''")}'`;
const command = [
  "$ErrorActionPreference = 'Stop'",
  `Compress-Archive -Path (Join-Path ${quote(staging)} '*') -DestinationPath ${quote(output)} -CompressionLevel Optimal -Force`,
].join("; ");

const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
  stdio: "inherit",
  windowsHide: true,
});

rmSync(staging, { recursive: true, force: true });

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
if (result.status !== 0 || !existsSync(output)) {
  console.error("便携安装包生成失败。");
  process.exit(result.status ?? 1);
}
console.info(`便携安装包已生成：${output}`);
