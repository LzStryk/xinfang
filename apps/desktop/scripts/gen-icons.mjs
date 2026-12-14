import { app, BrowserWindow, nativeImage } from "electron";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const brandingDir = join(root, "assets", "branding");
mkdirSync(brandingDir, { recursive: true });

const svg = readFileSync(join(brandingDir, "app-icon.svg"), "utf8");

function buildIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const dir = Buffer.alloc(count * 16);
  const datas = [];
  let offset = 6 + count * 16;
  entries.forEach((entry, i) => {
    const base = i * 16;
    dir.writeUInt8(entry.size === 256 ? 0 : entry.size, base);
    dir.writeUInt8(entry.size === 256 ? 0 : entry.size, base + 1);
    dir.writeUInt8(0, base + 2);
    dir.writeUInt8(0, base + 3);
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(entry.buf.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    datas.push(entry.buf);
    offset += entry.buf.length;
  });
  return Buffer.concat([header, dir, ...datas]);
}

function finish(pngBuffer) {
  const sizes = [256, 64, 48, 32, 16];
  const entries = sizes.map((size) => ({
    size,
    buf: nativeImage.createFromBuffer(pngBuffer).resize({ width: size, height: size }).toPNG(),
  }));
  writeFileSync(join(brandingDir, "app-icon-512.png"), pngBuffer);
  writeFileSync(join(brandingDir, "app-icon.ico"), buildIco(entries));
  writeFileSync(join(brandingDir, "tray-icon.ico"), buildIco(entries.filter((e) => e.size <= 64)));
  writeFileSync(join(brandingDir, "tray-icon.png"), nativeImage.createFromBuffer(pngBuffer).resize({ width: 64, height: 64 }).toPNG());
  writeFileSync(join(brandingDir, "about-logo.svg"), svg);
  writeFileSync(join(root, "assets", "icon.ico"), buildIco(entries));
  console.log("ICONS_GENERATED");
  app.exit(0);
}

const html = `<!doctype html><html><head><style>html,body{margin:0;padding:0;width:512px;height:512px;background:transparent}</style></head><body>${svg}</body></html>`;
const htmlPath = join(brandingDir, "_render.html");
writeFileSync(htmlPath, html);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 512,
    height: 512,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: false },
  });
  await win.loadFile(htmlPath);
  await new Promise((r) => setTimeout(r, 1200));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  const pngBuffer = image.toPNG();
  if (!pngBuffer || pngBuffer.length < 100) {
    console.error("CAPTURE_FAILED");
    app.exit(1);
    return;
  }
  finish(pngBuffer);
}).catch((e) => { console.error("ERR", e); app.exit(1); });

setTimeout(() => { console.error("TIMEOUT"); app.exit(1); }, 15000);
