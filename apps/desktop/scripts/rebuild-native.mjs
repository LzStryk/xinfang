import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const packageJson = JSON.parse(readFileSync(join(desktopDirectory, "package.json"), "utf8"));
const electronVersion = packageJson.devDependencies.electron;
const pythonProbe = "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}'); print(sys.executable)";

function run(command, args) {
  return spawnSync(command, args, { encoding: "utf8", windowsHide: true });
}

function findPython311() {
  const candidates = [];
  if (process.env.npm_config_python) candidates.push([process.env.npm_config_python, []]);
  if (process.platform === "win32") candidates.push(["py", ["-3.11"]]);
  candidates.push(["python3.11", []], ["python", []], ["python3", []]);

  for (const [command, args] of candidates) {
    const result = run(command, [...args, "-c", pythonProbe]);
    if (result.status !== 0) continue;
    const [version, executable] = result.stdout.trim().split(/\r?\n/);
    if (version === "3.11" && executable) return executable;
  }
  throw new Error("原生模块重建需要 Python 3.11；请安装 Python 3.11 并确保 Windows Python Launcher 可用。");
}

let python;
try {
  python = findPython311();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

console.info(`Rebuilding better-sqlite3 for Electron ${electronVersion} with Python ${python}`);
const environment = {
  ...process.env,
  npm_config_python: python,
  ...(process.platform === "win32" ? { GYP_MSVS_VERSION: "2022" } : {}),
};
const result = spawnSync(
  "electron-rebuild",
  [
    "--force",
    "--build-from-source",
    "--which-module",
    "better-sqlite3",
    "--version",
    electronVersion,
    "--module-dir",
    ".",
  ],
  {
    cwd: desktopDirectory,
    env: environment,
    stdio: "inherit",
    shell: process.platform === "win32",
    windowsHide: true,
  },
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
