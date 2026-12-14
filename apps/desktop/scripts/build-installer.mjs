import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const packageJson = JSON.parse(readFileSync(join(desktopDirectory, "package.json"), "utf8"));
const version = packageJson.version;
const sourceDirectory = join(desktopDirectory, "release", "win-unpacked");
const outputFile = join(desktopDirectory, "release", `XinFang-${version}-setup.exe`);
const iconFile = join(desktopDirectory, "assets", "branding", "app-icon.ico");
const innoScript = join(desktopDirectory, "installer", "inno.iss");
const nsisScript = join(desktopDirectory, "installer", "installer.nsi");

if (!existsSync(join(sourceDirectory, "心房.exe"))) {
  console.error("找不到 release/win-unpacked/心房.exe，请先运行 electron-builder 生成 win-unpacked。");
  process.exit(1);
}

const isccCandidates = [
  process.env.ISCC ?? "",
  "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe",
  "ISCC.exe",
].filter((candidate) => candidate && (!candidate.includes("\\") || existsSync(candidate)));

if (isccCandidates.length > 0) {
  const result = spawnSync(isccCandidates[0], [
    `/DAPP_VERSION=${version}`,
    `/DSOURCE_DIR=${sourceDirectory}`,
    `/DICON_FILE=${iconFile}`,
    innoScript,
  ], { stdio: "inherit", windowsHide: true });
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
  if (!existsSync(outputFile)) {
    console.error("安装包未生成：" + outputFile);
    process.exit(1);
  }
  console.info(`安装包已生成：${outputFile}`);
  process.exit(0);
}

const candidates = [
  join(process.env.LOCALAPPDATA ?? "", "electron-builder", "Cache", "nsis", "nsis-3.0.4.1", "Bin", "makensis.exe"),
  "makensis.exe",
  "makensis",
];
const makensis = candidates.find((candidate) => !candidate.includes("\\") || existsSync(candidate));
if (!makensis) {
  console.error("找不到 Inno Setup（ISCC.exe）或 makensis，请先安装其中一个打包工具。");
  process.exit(1);
}

const result = spawnSync(makensis, [
  "-INPUTCHARSET", "UTF8",
  `-DAPP_VERSION=${version}`,
  `-DSOURCE_DIR=${sourceDirectory}`,
  `-DOUTPUT_FILE=${outputFile}`,
  `-DICON_FILE=${iconFile}`,
  nsisScript,
], { stdio: "inherit", windowsHide: true });

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);
if (!existsSync(outputFile)) {
  console.error("安装包未生成：" + outputFile);
  process.exit(1);
}
console.info(`安装包已生成：${outputFile}`);
