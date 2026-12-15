import { Sketch, settingsArt } from "./sketch";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./controls.css";
import "./cottage.css";

type Mood = "happy" | "calm" | "excited" | "annoyed" | "sad";
const MOODS: Record<Mood, { emoji: string; label: string }> = {
  happy: { emoji: "😊", label: "愉快" },
  calm: { emoji: "😌", label: "平淡" },
  excited: { emoji: "😆", label: "兴奋" },
  annoyed: { emoji: "😣", label: "心烦" },
  sad: { emoji: "🥺", label: "悲伤" },
};
const THEMES = [
  ["燕麦米", "#ad5734", "#faf5eb", "#f5dfc1"],
  ["樱粉", "#bf8296", "#fbf0f3", "#f5dce4"],
  ["云白", "#7b8794", "#f5f6f7", "#e8edf1"],
  ["曜黑", "#a18bd0", "#24232b", "#393641"],
  ["薄荷绿", "#65a391", "#edf7f2", "#d5eee5"],
  ["暮光紫", "#927cb7", "#f3eff9", "#e6dcf3"],
  ["蜜桃橙", "#c98d68", "#fff4eb", "#f9e1cf"],
  ["雾蓝", "#7894ae", "#edf3f8", "#dce9f3"],
];

function initials(name: string): string { return name.trim().slice(0, 1).toLocaleUpperCase() || "?"; }
function hexToRgb(hex: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return [74, 52, 47];
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
}
function rgbToHex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}
function contrastRatio(foreground: string, background: string): number {
  const luminance = (hex: string): number => {
    const channels = hexToRgb(hex).map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
  };
  const [first, second] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (first! + 0.05) / (second! + 0.05);
}
function friendlyError(cause: unknown, fallback: string): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (/主机不在线|ECONNREFUSED|ENETUNREACH|ETIMEDOUT|EHOSTUNREACH/i.test(message)) return "主机不在线，请检查主机地址及网络连接。";
  if (/超时|TIMEOUT/i.test(message)) return "请求超时，请检查连接后重试。";
  if (/房间已解散|ROOM_DISSOLVED/i.test(message)) return "房间已解散，无法继续连接。";
  if (/登录状态失效|INVALID_TOKEN/i.test(message)) return "登录状态已失效，请重新加入房间。";
  if (/无权|没有权限|FORBIDDEN/i.test(message)) return "当前操作没有权限。";
  return message.slice(0, 240) || fallback;
}
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function Avatar({ src, name, className = "" }: { src?: string | null; name: string; className?: string }): React.JSX.Element {
  const [failedSrc, setFailedSrc] = useState("");
  const showImage = Boolean(src && src !== failedSrc);
  return <div className={`avatar ${className}`}>{showImage ? <img src={src!} alt="" onError={() => setFailedSrc(src!)} /> : <span>{initials(name)}</span>}</div>;
}

function AvatarCropper({ file, name, onConfirm, onCancel }: { file: File; name: string; onConfirm: (v: string) => void; onCancel: () => void }): React.JSX.Element {
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [error, setError] = useState("");
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ sx: number; sy: number; x: number; y: number } | null>(null);
  const CROP = 260;
  useEffect(() => {
    let cancelled = false;
    (async () => { try { const b = await createImageBitmap(file, { imageOrientation: "from-image" }); if (!cancelled) setImg(b); } catch { if (!cancelled) setError("无法读取这张图片。"); } })();
    return () => { cancelled = true; };
  }, [file]);
  const base = (): number => (img ? Math.max(CROP / img.width, CROP / img.height) : 1);
  const clamp = (x: number, y: number, s: number): { x: number; y: number } => {
    if (!img) return { x: 0, y: 0 };
    const dw = img.width * base() * s, dh = img.height * base() * s;
    return { x: Math.min(0, Math.max(CROP - dw, x)), y: Math.min(0, Math.max(CROP - dh, y)) };
  };
  const confirm = (): void => {
    if (!img) return;
    const c = document.createElement("canvas"); c.width = 256; c.height = 256;
    const ctx = c.getContext("2d"); if (!ctx) return;
    const eff = base() * scale;
    ctx.drawImage(img, -pos.x / eff, -pos.y / eff, CROP / eff, CROP / eff, 0, 0, 256, 256);
    for (const q of [0.88, 0.8, 0.72, 0.64, 0.56, 0.48]) { const d = c.toDataURL("image/webp", q); if (d.slice(d.indexOf(",") + 1).length <= 150 * 1024) { onConfirm(d); return; } }
    setError("压缩后仍超过限制，请选择更简单的图片。");
  };
  if (!img) return <div className="cropper-overlay"><div className="cropper-box"><p>{error || "正在加载图片…"}</p><button className="secondary-button" onClick={onCancel}>取消</button></div></div>;
  return <div className="cropper-overlay"><div className="cropper-box">
    <h3>裁剪头像</h3>
    <div className="cropper-stage"><div className="cropper-preview"><Avatar name={name} className="avatar-preview" /></div>
      <div className="cropper-crop" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragRef.current = { sx: e.clientX, sy: e.clientY, x: pos.x, y: pos.y }; }}
        onPointerMove={(e) => { if (!dragRef.current) return; setPos(clamp(dragRef.current.x + e.clientX - dragRef.current.sx, dragRef.current.y + e.clientY - dragRef.current.sy, scale)); }}
        onPointerUp={() => { dragRef.current = null; }}>
        <img src={URL.createObjectURL(file)} alt="" draggable={false} style={{ width: img.width * base() * scale, height: img.height * base() * scale, transform: `translate(${pos.x}px, ${pos.y}px)` }} />
      </div>
    </div>
    <label className="range-setting">缩放 <span>{Math.round(scale * 100)}%</span><input type="range" min="1" max="3" step="0.01" value={scale} onChange={(e) => { const s = Number(e.target.value); setScale(s); setPos(clamp(pos.x, pos.y, s)); }} /></label>
    {error && <p className="error-message">{error}</p>}
    <div className="dialog-actions"><button className="secondary-button" onClick={() => { setScale(1); setPos({ x: 0, y: 0 }); }}>重置</button><button className="secondary-button" onClick={onCancel}>取消</button><button className="primary-button" onClick={confirm}>确认</button></div>
  </div></div>;
}

function AvatarPicker({ name, avatar, onChange }: { name: string; avatar: string; onChange: (v: string) => void }): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<File | null>(null);
  return <>
    <div className="avatar-picker">
      <Avatar src={avatar || null} name={name} className="avatar-preview" />
      <div><button type="button" className="secondary-button" onClick={() => inputRef.current?.click()}>上传头像</button>
        {avatar && <button type="button" className="text-inline-button" onClick={() => onChange("")}>移除</button>}
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setPending(f); }} />
      </div>
    </div>
    {pending && <AvatarCropper file={pending} name={name} onConfirm={(v) => { setPending(null); onChange(v); }} onCancel={() => setPending(null)} />}
  </>;
}

function SettingsApp(): React.JSX.Element {
  const [page, setPage] = useState("房间");
  const [session, setSession] = useState<{ roomCode: string; nickname: string; isHost: boolean; memberId: string } | undefined>();
  const [hostAddress, setHostAddress] = useState("");
  const [port, setPort] = useState(8787);
  const [invite, setInvite] = useState("");
  const [connection, setConnection] = useState("offline");
  const [avatar, setAvatar] = useState("");
  const [hiddenUnlocked, setHiddenUnlocked] = useState(false);
  const [accessDialog, setAccessDialog] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [accessError, setAccessError] = useState("");
  const [theme, setTheme] = useState(0);
  const [fontSize, setFontSize] = useState(15);
  const [fontColor, setFontColor] = useState("");
  const [fontColorDraft, setFontColorDraft] = useState("");
  const [fontBold, setFontBold] = useState(false);
  const [opacity, setOpacity] = useState(100);
  const [bgColor, setBgColor] = useState("");
  const [bgColorDraft, setBgColorDraft] = useState("");
  const [desktopWidgetMode, setDesktopWidgetMode] = useState(false);
  const [muted, setMuted] = useState(false);
  const [notifications, setNotifications] = useState(true);
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pokeSoundEnabled, setPokeSoundEnabled] = useState(false);
  const [pokeSoundVolume, setPokeSoundVolume] = useState(35);
  const [closeBehavior, setCloseBehavior] = useState<"ask" | "hide" | "quit">("ask");
  const [fileMaxSizeMb, setFileMaxSizeMb] = useState(10240);
  const [fileRetentionDays, setFileRetentionDays] = useState(7);
  const [about, setAbout] = useState({ version: "1.4.0", author: "LzStryk" });
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isDissolving, setIsDissolving] = useState(false);
  const [isLeavingRoom, setIsLeavingRoom] = useState(false);
  const [dissolveError, setDissolveError] = useState("");
  const [leaveRoomError, setLeaveRoomError] = useState("");
  const [fileNotice, setFileNotice] = useState("");

  useEffect(() => {
    void window.tongpin.getState().then((state) => {
      setSession(state.session);
      setHostAddress(state.hostAddress ?? "");
      setPort(state.port);
      setInvite(state.invite ?? "");
      setConnection(state.connection);
      setAvatar(state.avatar ?? "");
      setHiddenUnlocked(state.hiddenFeaturesUnlocked);
      setAbout({ version: state.version, author: state.author });
      setTheme(state.settings.theme);
      setFontSize(state.settings.fontSize);
      setFontColor(state.settings.fontColor);
      setFontColorDraft(state.settings.fontColor);
      setFontBold(state.settings.fontBold);
      setOpacity(state.settings.bgOpacity);
      setBgColor(state.settings.bgColor);
      setBgColorDraft(state.settings.bgColor);
      setDesktopWidgetMode(state.settings.desktopWidgetMode);
      setMuted(state.settings.muted);
      setNotifications(state.settings.notifications);
      setAutoLaunch(state.settings.autoLaunch);
      setAlwaysOnTop(state.settings.alwaysOnTop);
      setPokeSoundEnabled(state.settings.pokeSoundEnabled);
      setPokeSoundVolume(state.settings.pokeSoundVolume);
      setCloseBehavior(state.settings.closeBehavior);
      setFileMaxSizeMb(state.settings.fileMaxSizeMb);
      setFileRetentionDays(state.settings.fileRetentionDays);
    });
  }, []);

  async function saveSetting(key: string, value: unknown): Promise<void> {
    try { await window.tongpin.setSettings({ [key]: value }); } catch (e) { /* ignore */ }
  }
  async function changeAvatar(value: string): Promise<void> {
    setAvatar(value);
    if (!session) return;
    try { await window.tongpin.updateAvatar(value || null); } catch (e) { setAvatar(value); }
  }
  async function reconnectToHost(): Promise<void> {
    if (!session || session.isHost || isReconnecting) return;
    setIsReconnecting(true);
    try { await window.tongpin.setSettings({ hostAddress: hostAddress.trim(), port }); } catch (e) { /* ignore */ } finally { setIsReconnecting(false); }
  }
  async function dissolveRoom(): Promise<void> {
    if (isDissolving || !session) return;
    if (!window.confirm("确定解散房间吗？此操作无法撤销。")) return;
    setIsDissolving(true); setDissolveError("");
    try { await window.tongpin.dissolveRoom(); window.close(); } catch (e) { setDissolveError(friendlyError(e, "解散房间失败")); } finally { setIsDissolving(false); }
  }
  async function leaveRoom(): Promise<void> {
    if (isLeavingRoom || !session || session.isHost) return;
    if (!window.confirm("确定退出当前房间吗？房间和聊天记录会保留。")) return;
    setIsLeavingRoom(true); setLeaveRoomError("");
    try { await window.tongpin.leaveRoom(); window.close(); } catch (e) { setLeaveRoomError(friendlyError(e, "退出房间失败")); } finally { setIsLeavingRoom(false); }
  }
  async function cleanupFiles(): Promise<void> {
    try { const r = await window.tongpin.cleanupFiles(); setFileNotice(`已清理 ${r.removed} 个文件，释放 ${formatBytes(r.freedBytes)}。`); } catch (e) { setFileNotice(String(e)); }
  }
  async function unlockHidden(): Promise<void> {
    const r = await window.tongpin.unlockHidden(accessCode);
    if (r.success) { setHiddenUnlocked(true); setAccessDialog(false); setAccessCode(""); setAccessError(""); }
    else setAccessError(r.message ?? "访问码错误。");
  }
  async function relockHidden(): Promise<void> {
    await window.tongpin.lockHidden();
    setHiddenUnlocked(false);
    setPage("通用");
  }

  const themeData = THEMES[theme] ?? THEMES[0]!;
  const otherBubbleColor = theme === 3 ? "#393641" : "#ffffff";
  const selfBubbleColor = themeData[3] ?? "#dce9f3";
  const themeVars = { "--accent": themeData[1], "--surface": themeData[2], "--bubble-self": selfBubbleColor } as React.CSSProperties;

  return (
    <main className={theme === 3 ? "app-shell settings-root dark" : "app-shell settings-root"} style={themeVars}>
      <nav className="settings-nav"><div className="settings-logo"><div className="brand-mark"/>设置</div>{["房间", "外观与字体", "通知", "文件", "通用", ...(hiddenUnlocked ? ["隐藏功能"] : []), "关于"].map((p) =>
        <button className={page === p ? "selected" : ""} key={p} onClick={() => setPage(p)}><Sketch name={settingsArt[p]!}/>{p}</button>)}</nav>
      <div className="settings-content">
        {page === "房间" && <div className="setting-group">
          <div className="settings-cover"><small>我的房间</small><strong>{session?.roomCode || "尚未加入"}</strong></div><p>主机地址　{hostAddress || "本机"}</p><p>服务端口　{port}</p>
          {!session?.isHost && <p>连接状态：{connection === "online" ? "已连接" : connection === "connecting" || connection === "reconnecting" ? "连接中" : connection === "address-error" ? "地址错误" : "主机不在线"}</p>}
          <AvatarPicker name={session?.nickname ?? "我"} avatar={avatar} onChange={(v) => void changeAvatar(v)} />
          {!session?.isHost && <>
            <label className="entry-form">主机地址<input value={hostAddress} onChange={(e) => setHostAddress(e.target.value)} /></label>
            <label className="entry-form">服务端口<input type="number" min="1" max="65535" value={port} onChange={(e) => setPort(Number(e.target.value))} /></label>
            <button className="secondary-button" disabled={isReconnecting} onClick={() => void reconnectToHost()}>{isReconnecting ? "正在保存并重连…" : "保存并重连"}</button>
          </>}
          {session?.isHost && <label className="entry-form">主机服务端口<input type="number" min="1" max="65535" value={port} onChange={(e) => setPort(Number(e.target.value))} onBlur={() => void saveSetting("port", port)} /></label>}
          {invite && <button className="secondary-button" onClick={() => void navigator.clipboard.writeText(invite)}>复制邀请信息</button>}
          {session?.isHost && <button className="danger-button" onClick={() => { if (window.confirm("确定移除对方设备吗？")) void window.tongpin.send({ type: "member.remove" }); }}>移除对方设备</button>}
          {!session?.isHost && <button className="danger-button" disabled={isLeavingRoom} onClick={() => void leaveRoom()}>{isLeavingRoom ? "正在退出…" : "退出房间"}</button>}
          <button className="danger-button" disabled={isDissolving || (!session?.isHost && connection !== "online")} onClick={() => void dissolveRoom()}>{isDissolving ? "正在解散…" : "解散房间"}</button>
          {dissolveError && <p className="error-message">{dissolveError}</p>}
          {leaveRoomError && <p className="error-message">{leaveRoomError}</p>}
        </div>}
        {page === "外观与字体" && <div className="setting-group">
          <h3>主题</h3><div className="theme-grid">{THEMES.map(([name, color], index) =>
            <button key={name} className={index === theme ? "active" : ""} onClick={() => { setTheme(index); void saveSetting("theme", index); }}><i style={{ background: color }} />{name}</button>)}</div>
          <label className="range-setting">聊天字号 <span>{fontSize}px</span><input type="range" min="12" max="24" value={fontSize} onChange={(e) => { const v = Number(e.target.value); setFontSize(v); void saveSetting("fontSize", v); }} /></label>
          <h3>聊天字体颜色</h3><p>默认跟随主题。</p>
          <label className="range-setting">红色 R <span>{hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f"))[0]}</span><input type="range" min="0" max="255" value={hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f"))[0]} onChange={(e) => { const rgb = hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f")); rgb[0] = Number(e.target.value); const v = rgbToHex(...rgb); setFontColor(v); setFontColorDraft(v); void saveSetting("fontColor", v); }} /></label>
          <label className="range-setting">绿色 G <span>{hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f"))[1]}</span><input type="range" min="0" max="255" value={hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f"))[1]} onChange={(e) => { const rgb = hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f")); rgb[1] = Number(e.target.value); const v = rgbToHex(...rgb); setFontColor(v); setFontColorDraft(v); void saveSetting("fontColor", v); }} /></label>
          <label className="range-setting">蓝色 B <span>{hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f"))[2]}</span><input type="range" min="0" max="255" value={hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f"))[2]} onChange={(e) => { const rgb = hexToRgb(fontColor || (theme === 3 ? "#f1edf7" : "#4a342f")); rgb[2] = Number(e.target.value); const v = rgbToHex(...rgb); setFontColor(v); setFontColorDraft(v); void saveSetting("fontColor", v); }} /></label>
          <label className="hex-setting">HEX<input value={fontColorDraft} maxLength={7} onChange={(e) => { const v = e.target.value; setFontColorDraft(v); if (/^#[0-9a-fA-F]{6}$/.test(v)) { setFontColor(v); void saveSetting("fontColor", v); } else if (v === "") { setFontColor(""); void saveSetting("fontColor", ""); } }} /></label>
          <label className="color-picker-setting">取色器<input type="color" value={fontColor || (theme === 3 ? "#f1edf7" : "#4a342f")} onChange={(e) => { setFontColor(e.target.value); setFontColorDraft(e.target.value); void saveSetting("fontColor", e.target.value); }} /></label>
          <button className="secondary-button" onClick={() => { setFontColor(""); setFontColorDraft(""); void saveSetting("fontColor", ""); }}>恢复主题默认</button>
          {fontColor && (contrastRatio(fontColor, otherBubbleColor) < 4.5 || contrastRatio(fontColor, selfBubbleColor) < 4.5) && <div className="contrast-warning"><p>当前颜色对比度较低。</p><button className="secondary-button" onClick={() => { const b = Math.min(contrastRatio("#000000", otherBubbleColor), contrastRatio("#000000", selfBubbleColor)); const w = Math.min(contrastRatio("#ffffff", otherBubbleColor), contrastRatio("#ffffff", selfBubbleColor)); const v = b >= w ? "#000000" : "#ffffff"; setFontColor(v); setFontColorDraft(v); void saveSetting("fontColor", v); }}>自动修正为黑色/白色</button></div>}
          <label className="toggle-setting">聊天字体加粗<input type="checkbox" checked={fontBold} onChange={(e) => { setFontBold(e.target.checked); void saveSetting("fontBold", e.target.checked); }} /></label>
          <h3>窗口底色</h3>
          <label className="range-setting">底色透明度 <span>{opacity}%</span><input type="range" min="0" max="100" value={opacity} onChange={(e) => { const v = Number(e.target.value); setOpacity(v); void saveSetting("bgOpacity", v); }} /></label>
          <label className="range-setting">红色 R <span>{hexToRgb(bgColor || "#f7f3ee")[0]}</span><input type="range" min="0" max="255" value={hexToRgb(bgColor || "#f7f3ee")[0]} onChange={(e) => { const rgb = hexToRgb(bgColor || "#f7f3ee"); rgb[0] = Number(e.target.value); const v = rgbToHex(...rgb); setBgColor(v); setBgColorDraft(v); void saveSetting("bgColor", v); }} /></label>
          <label className="range-setting">绿色 G <span>{hexToRgb(bgColor || "#f7f3ee")[1]}</span><input type="range" min="0" max="255" value={hexToRgb(bgColor || "#f7f3ee")[1]} onChange={(e) => { const rgb = hexToRgb(bgColor || "#f7f3ee"); rgb[1] = Number(e.target.value); const v = rgbToHex(...rgb); setBgColor(v); setBgColorDraft(v); void saveSetting("bgColor", v); }} /></label>
          <label className="range-setting">蓝色 B <span>{hexToRgb(bgColor || "#f7f3ee")[2]}</span><input type="range" min="0" max="255" value={hexToRgb(bgColor || "#f7f3ee")[2]} onChange={(e) => { const rgb = hexToRgb(bgColor || "#f7f3ee"); rgb[2] = Number(e.target.value); const v = rgbToHex(...rgb); setBgColor(v); setBgColorDraft(v); void saveSetting("bgColor", v); }} /></label>
          <label className="hex-setting">HEX<input value={bgColorDraft} placeholder="#f7f3ee" maxLength={7} onChange={(e) => { const v = e.target.value; setBgColorDraft(v); if (/^#[0-9a-fA-F]{6}$/.test(v)) { setBgColor(v); void saveSetting("bgColor", v); } else if (v === "") { setBgColor(""); void saveSetting("bgColor", ""); } }} /></label>
          <label className="color-picker-setting">取色器<input type="color" value={bgColor || "#f7f3ee"} onChange={(e) => { setBgColor(e.target.value); setBgColorDraft(e.target.value); void saveSetting("bgColor", e.target.value); }} /></label>
          <button className="secondary-button" onClick={() => { setBgColor(""); setBgColorDraft(""); void saveSetting("bgColor", ""); }}>恢复主题默认底色</button>
          <label className="toggle-setting">窗口置顶<input type="checkbox" checked={alwaysOnTop} onChange={(e) => { setAlwaysOnTop(e.target.checked); void saveSetting("alwaysOnTop", e.target.checked); }} /></label>
        </div>}
        {page === "通知" && <div className="setting-group"><h3>通知与声音</h3>
          <label className="toggle-setting">静音<input type="checkbox" checked={muted} onChange={(e) => { setMuted(e.target.checked); void saveSetting("muted", e.target.checked); }} /></label>
          <label className="toggle-setting">显示系统通知<input type="checkbox" checked={notifications} onChange={(e) => { setNotifications(e.target.checked); void saveSetting("notifications", e.target.checked); }} /></label>
          <label className="toggle-setting">戳一戳音效<input type="checkbox" checked={pokeSoundEnabled} onChange={(e) => { setPokeSoundEnabled(e.target.checked); void saveSetting("pokeSoundEnabled", e.target.checked); }} /></label>
          <label className="range-setting">音效音量 <span>{pokeSoundVolume}%</span><input type="range" min="0" max="100" value={pokeSoundVolume} onChange={(e) => { const v = Number(e.target.value); setPokeSoundVolume(v); void saveSetting("pokeSoundVolume", v); }} /></label>
        </div>}
        {page === "文件" && <div className="setting-group"><h3>文件传输</h3>
          <p>文件通过房间主机在双人网络或局域网内传输，暂存于主机 userData/files，默认保留 7 天。</p>
          <label className="range-setting">单文件大小上限 <span>{fileMaxSizeMb} MB</span><input type="range" min="1" max="10240" step="1" value={fileMaxSizeMb} onChange={(e) => { const v = Number(e.target.value); setFileMaxSizeMb(v); void saveSetting("fileMaxSizeMb", v); }} /></label>
          <label className="range-setting">保留天数 <span>{fileRetentionDays} 天</span><input type="range" min="1" max="90" step="1" value={fileRetentionDays} onChange={(e) => { const v = Number(e.target.value); setFileRetentionDays(v); void saveSetting("fileRetentionDays", v); }} /></label>
          {session?.isHost && <button className="secondary-button" onClick={() => void cleanupFiles()}>清理过期文件</button>}
          {fileNotice && <p className="setting-hint">{fileNotice}</p>}
        </div>}
        {page === "通用" && <div className="setting-group"><h3>应用行为</h3>
          <label className="toggle-setting">桌面插件模式（隐藏任务栏图标，仅托盘）<input type="checkbox" checked={desktopWidgetMode} onChange={(e) => { setDesktopWidgetMode(e.target.checked); void saveSetting("desktopWidgetMode", e.target.checked); }} /></label>
          <label className="toggle-setting">开机自启动<input type="checkbox" checked={autoLaunch} onChange={(e) => { setAutoLaunch(e.target.checked); void saveSetting("autoLaunch", e.target.checked); }} /></label>
          <label className="select-setting">关闭按钮行为<select value={closeBehavior} onChange={(e) => { const v = e.target.value as "ask" | "hide" | "quit"; setCloseBehavior(v); void saveSetting("closeBehavior", v); }}>
            <option value="ask">每次询问</option><option value="hide">关闭窗口（隐藏到托盘）</option><option value="quit">关闭应用（退出）</option>
          </select></label>
          <button className="secondary-button" onClick={() => { setCloseBehavior("ask"); void saveSetting("closeBehavior", "ask"); }}>重置为每次询问</button>
          <p>网络状态：{connection === "online" ? "已连接" : "等待主机上线"}</p>
        </div>}
        {page === "隐藏功能" && hiddenUnlocked && <div className="setting-group">
          <h3>隐藏功能</h3><p className="placeholder-note">新功能筹备中</p><p>此入口仅用于隐藏界面，不是安全边界。</p>
          <button className="secondary-button" onClick={() => void relockHidden()}>重新锁定隐藏功能</button>
        </div>}
        {page === "关于" && <div className="about-card"><div className="brand-mark" aria-hidden="true" /><h3>心房</h3><p>版本 V{about.version}　制作人 {about.author}</p><button className="secondary-button" onClick={() => void window.tongpin.openAnnouncement()}>更新公告</button><small>给彼此一个心房，让距离近一点。</small><small>Copyright © 2026 {about.author}</small></div>}
      </div>
      {accessDialog && <div className="modal-backdrop"><form className="confirm-dialog" onSubmit={(e) => { e.preventDefault(); void unlockHidden(); }}>
        <h2>输入访问码</h2><label className="entry-form">访问码<input autoFocus type="text" inputMode="numeric" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} /></label>
        {accessError && <p className="error-message">{accessError}</p>}
        <div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setAccessDialog(false)}>取消</button><button type="submit" className="primary-button">确认</button></div>
      </form></div>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><SettingsApp /></React.StrictMode>);
