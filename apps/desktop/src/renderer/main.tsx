import { Sketch } from "./sketch";
import { Emote, MessageText } from "./emote";
import { expressions } from "../expressions";
import { NetworkButton } from "./network";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import pokeSoundUrl from "../../assets/poke.wav";
import "./style.css";
import "./controls.css";
import "./cottage.css";

type Session = { roomCode: string; nickname: string; isHost: boolean; memberId?: string };
type Mood = "happy" | "calm" | "excited" | "annoyed" | "sad";
type MoodInfo = { emoji: string; label: string };
type Message = {
  id: string;
  clientMsgId: string;
  senderId: string;
  content: string;
  seq: number;
  createdAt: string;
  status?: string;
  kind?: "text" | "file" | "sticker";
  fileId?: string;
  fileName?: string;
  size?: number;
  mime?: string;
  sha256?: string;
  fileStatus?: "uploading" | "uploaded" | "failed" | "canceled" | "available" | "downloading" | "downloaded" | "download_failed";
  fileRevision?: number;
  localPath?: string;
  progress?: number;
  speed?: number;
  filePath?: string;
};
type Sticker = { id: string; name: string; fileName: string; mime: string; createdAt: string; path: string; size: number };

function mediaUrl(filePath: string | undefined): string | undefined {
  if (!filePath) return undefined;
  const bytes = new TextEncoder().encode(filePath);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const token = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `tongpin-media://media/${token}`;
}

function mediaKind(mime: string | undefined, fileName: string | undefined): "image" | "video" | undefined {
  const normalizedMime = (mime ?? "").toLowerCase();
  if (normalizedMime.startsWith("image/")) return "image";
  if (normalizedMime.startsWith("video/")) return "video";
  const extension = (fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp"].includes(extension)) return "image";
  if (["mp4", "webm", "ogg", "mov", "mkv", "m4v"].includes(extension)) return "video";
  return undefined;
}

function isArchive(fileName: string | undefined): boolean {
  return /\.zip$/i.test(fileName ?? "");
}
const LARGE_PREVIEW_BYTES = 50 * 1024 * 1024;
const MOODS: Record<Mood, MoodInfo> = {
  happy: { emoji: "😊", label: "愉快" },
  calm: { emoji: "😌", label: "平淡" },
  excited: { emoji: "😆", label: "兴奋" },
  annoyed: { emoji: "😣", label: "心烦" },
  sad: { emoji: "🥺", label: "悲伤" },
};
const MOOD_KEYS = Object.keys(MOODS) as Mood[];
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

function initials(name: string): string {
  return name.trim().slice(0, 1).toLocaleUpperCase() || "?";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function Avatar({ src, name, className = "" }: { src?: string | null | undefined; name: string; className?: string }): React.JSX.Element {
  const [failedSrc, setFailedSrc] = useState("");
  const showImage = Boolean(src && src !== failedSrc);
  return <div className={`avatar ${className}`} aria-label={`${name}的头像`}>
    {showImage ? <img src={src!} alt="" onError={() => setFailedSrc(src!)} /> : <span>{initials(name)}</span>}
  </div>;
}

function MoodPicker({ value, onChange, onClose }: { value: Mood; onChange: (mood: Mood) => void; onClose: () => void }): React.JSX.Element {
  return <div className="mood-picker" role="listbox" aria-label="选择心情">
    {MOOD_KEYS.map((mood) => (
      <button key={mood} role="option" aria-selected={mood === value} title={MOODS[mood].label}
        className={mood === value ? "active" : ""} onClick={() => onChange(mood)}>
        <span className="mood-emoji"><Emote value={MOODS[mood].emoji}/></span>
        <span className="mood-label">{MOODS[mood].label}</span>
      </button>
    ))}
  </div>;
}

function AvatarCropper({ file, name, onConfirm, onCancel }: {
  file: File;
  name: string;
  onConfirm: (dataUrl: string) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [error, setError] = useState("");
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  const CROP = 260;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
        if (!cancelled) setImg(bitmap);
      } catch {
        if (!cancelled) setError("无法读取这张图片。");
      }
    })();
    return () => { cancelled = true; };
  }, [file]);

  function baseScale(): number {
    if (!img) return 1;
    return Math.max(CROP / img.width, CROP / img.height);
  }

  function clampPos(x: number, y: number, s: number): { x: number; y: number } {
    if (!img) return { x: 0, y: 0 };
    const drawW = img.width * baseScale() * s;
    const drawH = img.height * baseScale() * s;
    const minX = CROP - drawW;
    const minY = CROP - drawH;
    return {
      x: Math.min(0, Math.max(minX, x)),
      y: Math.min(0, Math.max(minY, y)),
    };
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startY: event.clientY, x: pos.x, y: pos.y };
  }
  function onPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (!dragRef.current) return;
    const next = clampPos(
      dragRef.current.x + event.clientX - dragRef.current.startX,
      dragRef.current.y + event.clientY - dragRef.current.startY,
      scale,
    );
    setPos(next);
  }
  function onPointerUp(): void {
    dragRef.current = null;
  }

  function confirm(): void {
    if (!img) return;
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) return;
    const effectiveScale = baseScale() * scale;
    const sx = -pos.x / effectiveScale;
    const sy = -pos.y / effectiveScale;
    const sw = CROP / effectiveScale;
    const sh = CROP / effectiveScale;
    context.drawImage(img, sx, sy, sw, sh, 0, 0, 256, 256);
    for (const quality of [0.88, 0.8, 0.72, 0.64, 0.56, 0.48]) {
      const dataUrl = canvas.toDataURL("image/webp", quality);
      if (dataUrl.slice(dataUrl.indexOf(",") + 1).length <= 150 * 1024) {
        onConfirm(dataUrl);
        return;
      }
    }
    setError("压缩后仍超过限制，请选择更简单的图片。");
  }

  if (!img) {
    return <div className="cropper-overlay">
      <div className="cropper-box">{error ? <p className="error-message">{error}</p> : <p>正在加载图片…</p>}
        <button className="secondary-button" onClick={onCancel}>取消</button>
      </div>
    </div>;
  }

  return <div className="cropper-overlay">
    <div className="cropper-box">
      <h3>裁剪头像</h3>
      <div className="cropper-stage">
        <div className="cropper-preview"><Avatar src={undefined} name={name} className="avatar-preview" /></div>
        <div className="cropper-crop" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <img
            src={URL.createObjectURL(file)}
            alt=""
            draggable={false}
            style={{
              width: `${img.width * baseScale() * scale}px`,
              height: `${img.height * baseScale() * scale}px`,
              transform: `translate(${pos.x}px, ${pos.y}px)`,
            }}
          />
        </div>
      </div>
      <label className="range-setting">缩放 <span>{Math.round(scale * 100)}%</span>
        <input type="range" min="1" max="3" step="0.01" value={scale} onChange={(event) => {
          const next = Number(event.target.value);
          setScale(next);
          setPos(clampPos(pos.x, pos.y, next));
        }} />
      </label>
      {error && <p className="error-message">{error}</p>}
      <div className="dialog-actions">
        <button className="secondary-button" onClick={() => { setScale(1); setPos({ x: 0, y: 0 }); }}>重置</button>
        <button className="secondary-button" onClick={onCancel}>取消</button>
        <button className="primary-button" onClick={confirm}>确认</button>
      </div>
    </div>
  </div>;
}

function AvatarPicker({ name, avatar, onChange }: {
  name: string;
  avatar: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  return <>
    <div className="avatar-picker">
      <Avatar src={avatar || undefined} name={name} className="avatar-preview" />
      <div>
        <button type="button" className="secondary-button" onClick={() => inputRef.current?.click()} aria-label="上传头像" title="上传头像">＋</button>
        {avatar && <button type="button" className="text-inline-button" onClick={() => onChange("")}>移除</button>}
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) setPendingFile(file); }} />
      </div>
    </div>
    {pendingFile && <AvatarCropper file={pendingFile} name={name}
      onConfirm={(dataUrl) => { setPendingFile(null); onChange(dataUrl); }}
      onCancel={() => setPendingFile(null)} />}
  </>;
}

function FileCard({ message, own, onDownload, onRetry, onCancel, onPreview, onExtract, onImageContextMenu }: {
  message: Message;
  own: boolean;
  onDownload: (message: Message) => void;
  onRetry: (message: Message) => void;
  onCancel: (message: Message) => void;
  onPreview: (message: Message) => void;
  onExtract: (message: Message) => void;
  onImageContextMenu: (message: Message, event: React.MouseEvent) => void;
}): React.JSX.Element {
  const fileStatus = message.fileStatus ?? "uploading";
  const progress = message.progress ?? 0;
  const kind = mediaKind(message.mime, message.fileName);
  const mediaPath = message.localPath || message.filePath;
  const archived = isArchive(message.fileName);
  const speedText = message.speed && (fileStatus === "uploading" || fileStatus === "downloading") ? ` · ${formatBytes(message.speed)}/s` : "";
  const statusText = own
    ? ({ uploading: "上传中", uploaded: "已发送", failed: "发送失败", canceled: "已取消" } as Record<string, string>)[fileStatus]
    : ({ available: "可下载", downloading: "下载中", downloaded: "已保存", download_failed: "下载失败" } as Record<string, string>)[fileStatus];
  return <div className={`file-card ${kind ? "media-card" : ""}`} onContextMenu={kind === "image" ? (event) => onImageContextMenu(message, event) : undefined}>
    {kind && mediaPath
      ? <button type="button" className={`file-thumb ${kind}`} onClick={() => onPreview(message)} title={kind === "video" ? "播放视频" : "查看图片"}>
          {kind === "image"
            ? <img src={mediaUrl(mediaPath)} alt="" draggable={false} />
            : <><video src={mediaUrl(mediaPath)} preload="metadata" muted /><span className="play-badge">▶</span></>}
        </button>
      : <div className="file-icon">{kind === "video" ? "🎬" : kind === "image" ? "🖼️" : archived ? "🗜️" : "📄"}</div>}
    <div className="file-info">
      <div className="file-name">{message.fileName}</div>
      <div className="file-meta">{formatBytes(message.size ?? 0)}{speedText}{message.sha256 ? ` · SHA-256 ${message.sha256.slice(0, 12)}…` : ""}</div>
      {(fileStatus === "uploading" || fileStatus === "downloading") && <div className="file-progress"><div className="file-progress-bar" style={{ width: `${Math.min(100, progress)}%` }} /></div>}
      {statusText && <div className={`file-status ${fileStatus === "failed" || fileStatus === "download_failed" ? "error" : ""}`}>{statusText}</div>}
    </div>
    <div className="file-actions">
      {kind && fileStatus === "available" && <button className="file-action" onClick={() => onPreview(message)}>预览</button>}
      {fileStatus === "available" && !own && <button className="file-action" onClick={() => onDownload(message)}>另存为</button>}
      {own && fileStatus === "uploaded" && message.localPath && <button className="file-action" onClick={() => kind ? onPreview(message) : void window.tongpin.openPath(message.localPath!).catch(() => {})}>打开</button>}
      {fileStatus === "downloaded" && message.filePath && <button className="file-action" onClick={() => kind ? onPreview(message) : void window.tongpin.openPath(message.filePath!).catch(() => {})}>打开</button>}
      {archived && (fileStatus === "available" || fileStatus === "downloaded" || fileStatus === "uploaded") && <button className="file-action" onClick={() => onExtract(message)}>解压</button>}
      {fileStatus === "downloaded" && message.filePath && <button className="file-action" onClick={() => void window.tongpin.openFileFolder(message.filePath!)}>文件夹</button>}
      {fileStatus === "download_failed" && !own && <button className="file-action" onClick={() => onDownload(message)}>重试</button>}
      {fileStatus === "failed" && own && <button className="file-action" onClick={() => onRetry(message)}>重试</button>}
      {fileStatus === "uploading" && own && <button className="file-action danger" onClick={() => onCancel(message)}>取消</button>}
    </div>
  </div>;
}

function StickerBubble({ message, onOpen, onRetry, onContextMenu }: {
  message: Message;
  onOpen: (message: Message) => void;
  onRetry: (message: Message) => void;
  onContextMenu: (message: Message, event: React.MouseEvent) => void;
}): React.JSX.Element {
  const src = mediaUrl(message.localPath || message.filePath);
  const failed = message.fileStatus === "failed" || message.fileStatus === "download_failed";
  if (!src) {
    if (failed && message.localPath) {
      return <button type="button" className="sticker-bubble placeholder error" onClick={() => onRetry(message)}>发送失败，点击重试</button>;
    }
    return <div className={`sticker-bubble placeholder ${failed ? "error" : ""}`}>{failed ? "表情发送失败" : "表情加载中…"}</div>;
  }
  return <button type="button" className="sticker-bubble" onClick={() => onOpen(message)} onContextMenu={(event) => onContextMenu(message, event)} title={message.fileName ?? "表情"}>
    <img src={src} alt="" draggable={false} />
  </button>;
}

function hexToRgb(hex: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return [74, 52, 47];
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
}

function rgbToHex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

function friendlyError(cause: unknown, fallback: string): string {
  let message = cause instanceof Error ? cause.message : String(cause);
  if (message.includes("Error invoking remote method")) {
    message = message.match(/:\s*Error:\s*([\s\S]*)$/)?.[1] ?? fallback;
  }
  if (/HOST_OFFLINE|主机不在线|ECONNREFUSED|ENETUNREACH|ETIMEDOUT|EHOSTUNREACH|AbortError/i.test(message)) return "主机不在线，请检查主机地址及网络连接。";
  if (/TIMEOUT|超时/i.test(message)) return "请求超时，请检查连接后重试。";
  if (/ROOM_DISSOLVED|房间已解散/i.test(message)) return "房间已解散，无法继续连接。";
  if (/INVALID_TOKEN|登录状态失效|token.*无效/i.test(message)) return "登录状态已失效，请重新加入房间。";
  if (/FORBIDDEN|无权|没有权限/i.test(message)) return "当前操作没有权限。";
  if (/DATABASE_ERROR|SQLITE_|数据库错误|数据库组件/i.test(message)) return "房间数据操作失败，请查看日志后重试。";
  return message.slice(0, 240) || fallback;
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

function App(): React.JSX.Element {
  const [session, setSession] = useState<Session>();
  const [hostAddress, setHostAddress] = useState("");
  const [port, setPort] = useState(8787);
  const [connection, setConnection] = useState("offline");
  const [mode, setMode] = useState<"create" | "join">("create");
  const [roomCode, setRoomCode] = useState("");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState("");
  const [myAvatar, setMyAvatar] = useState("");
  const ownMemberId = useRef("");
  const [partnerAvatar, setPartnerAvatar] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState("房间");
  const [closeDialog, setCloseDialog] = useState(false);
  const [closeDontAsk, setCloseDontAsk] = useState(false);
  const [ownMood, setOwnMood] = useState<Mood>("calm");
  const [partnerMood, setPartnerMood] = useState<Mood>("calm");
  const [partnerMoodUpdatedAt, setPartnerMoodUpdatedAt] = useState("");
  const [partnerMoodRevision, setPartnerMoodRevision] = useState(0);
  const [partnerNickname, setPartnerNickname] = useState("对方");
  const [latency, setLatency] = useState<number>();
  const [partnerOnline, setPartnerOnline] = useState(false);
  const [hiddenUnlocked, setHiddenUnlocked] = useState(false);
  const [accessDialog, setAccessDialog] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [accessError, setAccessError] = useState("");
  const [toast, setToast] = useState("");
  const [pinned, setPinned] = useState(false);
  const [minimalMode, setMinimalMode] = useState(false);
  const [showMoodWindow, setShowMoodWindow] = useState(true);
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [partnerLastSeenAt, setPartnerLastSeenAt] = useState("");
  const [composerCollapsed, setComposerCollapsed] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [emojiTab, setEmojiTab] = useState<"emoji" | "sticker">("emoji");
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const stickerCachingRef = useRef(new Set<string>());
  const [dragActive, setDragActive] = useState(false);
  const [stickerDragActive, setStickerDragActive] = useState(false);
  const [stickerMenu, setStickerMenu] = useState<{ x: number; y: number; message: Message } | null>(null);
  const dragDepthRef = useRef(0);
  const [isHostCloseDialog, setIsHostCloseDialog] = useState(false);
  const [isDissolving, setIsDissolving] = useState(false);
  const [dissolveError, setDissolveError] = useState("");
  const [isLeavingRoom, setIsLeavingRoom] = useState(false);
  const [leaveRoomError, setLeaveRoomError] = useState("");
  const [isReconnecting, setIsReconnecting] = useState(false);
  const partnerMemberId = useRef("");
  const [coverOpen, setCoverOpen] = useState(true);
  const [moodPicker, setMoodPicker] = useState(false);
  const [pokeCooldown, setPokeCooldown] = useState(0);
  const [about, setAbout] = useState({ version: "1.4.0", author: "LzStryk" });
  const [fontSize, setFontSize] = useState(15);
  const [fontColor, setFontColor] = useState("");
  const [fontColorDraft, setFontColorDraft] = useState("");
  const [fontBold, setFontBold] = useState(false);
  const [muted, setMuted] = useState(false);
  const [notifications, setNotifications] = useState(true);
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pokeSoundEnabled, setPokeSoundEnabled] = useState(false);
  const [pokeSoundVolume, setPokeSoundVolume] = useState(35);
  const [closeBehavior, setCloseBehavior] = useState<"ask" | "hide" | "quit">("ask");
  const [theme, setTheme] = useState(0);
  const [opacity, setOpacity] = useState(100);
  const [bgColor, setBgColor] = useState("");
  const [fileMaxSizeMb, setFileMaxSizeMb] = useState(10240);
  const [fileRetentionDays, setFileRetentionDays] = useState(7);
  const [fileSaveNotice, setFileSaveNotice] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const scrollPosRef = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const soundPrefsRef = useRef({ muted: false, enabled: false, volume: 0.35 });
  soundPrefsRef.current = { muted, enabled: pokeSoundEnabled, volume: pokeSoundVolume / 100 };
  const minimal = minimalMode && !!session;

  useEffect(() => {
    void window.tongpin.getState().then((state) => {
      setSession(state.session);
      ownMemberId.current = state.session?.memberId ?? "";
      setHostAddress(state.hostAddress ?? "");
      setPort(state.port);
      setInvite(state.invite ?? "");
      setConnection(state.connection);
      setAvatar(state.avatar ?? "");
      setMyAvatar(state.avatar ?? "");
      setPinned(state.pinned);
      setMinimalMode(state.minimalMode);
      setHiddenUnlocked(state.hiddenFeaturesUnlocked);
      setMessages(state.history.map((message) => ({ ...message, status: "sent" })));
      const partner = state.members.find((member) => member.id !== state.session?.memberId);
      if (partner) {
        setPartnerMood(partner.mood);
        setPartnerMoodUpdatedAt(partner.moodUpdatedAt ?? "");
        setPartnerMoodRevision(partner.moodRevision ?? 0);
        setPartnerNickname(partner.nickname);
        setPartnerAvatar(partner.avatar ?? "");
        setPartnerOnline(partner.online);
        setPartnerLastSeenAt(partner.lastSeenAt ?? "");
        partnerMemberId.current = partner.id;
      }
      setAbout({ version: state.version, author: state.author });
      setMuted(state.settings.muted);
      setNotifications(state.settings.notifications);
      setAutoLaunch(state.settings.autoLaunch);
      setAlwaysOnTop(state.settings.alwaysOnTop);
      setOpacity(state.settings.bgOpacity);
      setBgColor(state.settings.bgColor);
      setFontSize(state.settings.fontSize);
      setFontColor(state.settings.fontColor);
      setFontColorDraft(state.settings.fontColor);
      setFontBold(state.settings.fontBold);
      setPokeSoundEnabled(state.settings.pokeSoundEnabled);
      setPokeSoundVolume(state.settings.pokeSoundVolume);
      setCloseBehavior(state.settings.closeBehavior);
      setTheme(state.settings.theme);
      setFileMaxSizeMb(state.settings.fileMaxSizeMb);
      setFileRetentionDays(state.settings.fileRetentionDays);
      setComposerCollapsed(state.settings.composerCollapsed);
    });
    return window.tongpin.onEvent((event) => {
      if (!event || typeof event !== "object") return;
      if (event.type === "ui.focused") pullMood();
      if (event.type === "settings.updated" && event.settings) {
        const s = event.settings;
        if (typeof s.theme === "number") setTheme(s.theme);
        if (typeof s.fontSize === "number") setFontSize(s.fontSize);
        if (typeof s.fontColor === "string") { setFontColor(s.fontColor); setFontColorDraft(s.fontColor); }
        if (typeof s.fontBold === "boolean") setFontBold(s.fontBold);
        if (typeof s.bgOpacity === "number") setOpacity(s.bgOpacity);
        if (typeof s.bgColor === "string") setBgColor(s.bgColor);
        if (typeof s.muted === "boolean") setMuted(s.muted);
        if (typeof s.notifications === "boolean") setNotifications(s.notifications);
        if (typeof s.autoLaunch === "boolean") setAutoLaunch(s.autoLaunch);
        if (typeof s.alwaysOnTop === "boolean") setAlwaysOnTop(s.alwaysOnTop);
        if (typeof s.pokeSoundEnabled === "boolean") setPokeSoundEnabled(s.pokeSoundEnabled);
        if (typeof s.pokeSoundVolume === "number") setPokeSoundVolume(s.pokeSoundVolume);
        if (typeof s.closeBehavior === "string") setCloseBehavior(s.closeBehavior);
        if (typeof s.fileMaxSizeMb === "number") setFileMaxSizeMb(s.fileMaxSizeMb);
        if (typeof s.fileRetentionDays === "number") setFileRetentionDays(s.fileRetentionDays);
      }
      if (event.type === "ui.closeRequested") {
        setIsHostCloseDialog(event.isHost === true);
        setCloseDontAsk(false);
        setCloseDialog(true);
      }
      if (event.type === "window.pinned") setPinned(event.pinned === true);
      if (event.type === "minimalMode.changed") setMinimalMode(event.minimalMode === true);
      if (event.type === "invite.updated") setInvite(event.invite);
      if (event.type === "network.latency" && Number.isFinite(event.latencyMs)) setLatency(event.latencyMs);
      if (event.type === "connection.state" || (event.type === "presence.update" && !event.online)) setLatency(undefined);
      if (event.type === "connection.state") {
        setConnection(event.state);
        if (event.state === "online") pullMood();
        if (event.state !== "online") setPartnerOnline(false);
        if (event.state === "removed") {
          setSession(undefined);
          setMessages([]);
          setPartnerAvatar("");
          setError("登录状态已失效，主机已移除本设备，请重新加入房间。");
        }
      }
      if (event.type === "auth.ok") {
        setSession((current) => current ? { ...current, memberId: event.memberId } : current);
        setMessages((event.history ?? []).map((message: Message) => ({ ...message, status: "sent" })));
        const partner = (event.members ?? []).find((member: { id: string; mood: Mood }) => member.id !== event.memberId);
        if (partner) {
          if (partner.mood in MOODS) setPartnerMood(partner.mood);
          setPartnerMoodUpdatedAt(partner.moodUpdatedAt ?? "");
          setPartnerMoodRevision(partner.moodRevision ?? 0);
          setPartnerNickname(partner.nickname ?? "对方");
          setPartnerAvatar(partner.avatar ?? "");
          setPartnerOnline(partner.online === true);
          partnerMemberId.current = partner.id;
        } else {
          setPartnerOnline(false);
          setPartnerAvatar("");
          partnerMemberId.current = "";
        }
        const own = (event.members ?? []).find((member: { id: string }) => member.id === event.memberId);
        ownMemberId.current = event.memberId;
        if (own?.avatar) {
          setMyAvatar(own.avatar);
          setAvatar(own.avatar);
        }
        pullMood();
      }
      if (event.type === "presence.update" && event.memberId === partnerMemberId.current) setPartnerOnline(event.online === true);
      if (event.type === "member.joined") {
        partnerMemberId.current = event.memberId;
        setPartnerNickname(event.nickname ?? "对方");
        setPartnerAvatar(event.avatar ?? "");
        setPartnerOnline(true);
      }
      if (event.type === "member.avatar.updated") {
        if (event.memberId === partnerMemberId.current) setPartnerAvatar(event.avatar ?? "");
        if (event.memberId === ownMemberId.current) setMyAvatar(event.avatar ?? "");
      }
      if (event.type === "room.dissolved") clearRoomUiState();
      if (event.type === "room.left") clearRoomUiState("已退出房间");
      if (event.type === "member.left" && event.memberId === partnerMemberId.current) {
        partnerMemberId.current = "";
        setPartnerNickname("对方");
        setPartnerAvatar("");
        setPartnerOnline(false);
      }
      if (event.type === "message.ack") {
        setMessages((current) => {
          const existing = current.find((message) => message.clientMsgId === event.clientMsgId);
          if (existing) return current.map((message) =>
            message.clientMsgId === event.clientMsgId ? { ...message, id: event.id, seq: event.seq, createdAt: event.createdAt, status: "sent" } : message);
          return [...current, { ...event, status: "sent" }].sort((a, b) => a.seq - b.seq);
        });
      }
      if (event.type === "message.new") {
        setMessages((current) => current.some((message) => message.clientMsgId === event.clientMsgId)
          ? current : [...current, { ...event, status: "sent" }].sort((a, b) => a.seq - b.seq));
      }
      if (event.type === "mood.changed" && event.memberId === partnerMemberId.current) {
        const revision = event.revision ?? 0;
        if (revision >= partnerMoodRevision) {
          setPartnerMood(event.mood);
          setPartnerMoodUpdatedAt(event.updatedAt ?? "");
          setPartnerMoodRevision(revision);
        }
      }
      if (event.type === "mood.state" && Array.isArray(event.moods)) {
        for (const row of event.moods) {
          if (row.memberId === partnerMemberId.current && (row.revision ?? 0) >= partnerMoodRevision) {
            setPartnerMood(row.mood);
            setPartnerMoodUpdatedAt(row.updatedAt ?? "");
            setPartnerMoodRevision(row.revision ?? 0);
            setPartnerOnline(row.online === true);
          }
        }
      }
      if (event.type === "error") {
        setError(event.message ?? "操作失败");
        if (event.code === "PARTNER_OFFLINE" || event.code === "POKE_COOLDOWN") setPokeCooldown(0);
      }
      if (event.type === "poke.received") {
        document.body.classList.remove("poke");
        requestAnimationFrame(() => document.body.classList.add("poke"));
        playPokeSound();
      }
      if (event.type === "file.ack") {
        setMessages((current) => upsertFileMessage(current, event, true));
      }
      if (event.type === "file.new") {
        setMessages((current) => upsertFileMessage(current, event, false));
      }
      if (event.type === "file.ready") {
        setMessages((current) => current.map((m) => {
          if (m.fileId !== event.fileId) return m;
          if (typeof event.revision === "number" && typeof m.fileRevision === "number" && event.revision < m.fileRevision) return m;
          const own = m.senderId === ownMemberId.current;
          return { ...m, sha256: event.hash ?? event.sha256, size: event.size ?? m.size, fileStatus: own ? "uploaded" : "available", fileRevision: event.revision };
        }));
      }
      if (event.type === "file.failed") {
        setMessages((current) => current.map((m) => {
          if (m.fileId !== event.fileId) return m;
          if (typeof event.revision === "number" && typeof m.fileRevision === "number" && event.revision <= m.fileRevision) return m;
          return { ...m, fileStatus: "failed", fileRevision: event.revision };
        }));
      }
      if (event.type === "file.progress") {
        setMessages((current) => current.map((m) => m.fileId === event.fileId
          ? { ...m, progress: Math.round((event.uploaded / event.total) * 100), speed: Number(event.speed) || 0 } : m));
      }
      if (event.type === "file.cancel") {
        setMessages((current) => current.map((m) => m.fileId === event.fileId
          ? { ...m, fileStatus: m.senderId === ownMemberId.current ? "canceled" : "failed", speed: 0 } : m));
      }
      if (event.type === "file.downloadProgress") {
        setMessages((current) => current.map((m) => m.fileId === event.fileId
          ? { ...m, fileStatus: "downloading", progress: Math.round((event.downloaded / event.total) * 100), speed: Number(event.speed) || 0 } : m));
      }
      if (event.type === "file.downloaded") {
        setMessages((current) => current.map((m) => m.fileId === event.fileId
          ? { ...m, fileStatus: "downloaded", filePath: event.filePath, speed: 0 } : m));
        showToast("文件已保存");
      }
      if (event.type === "stickers.updated" && Array.isArray(event.stickers)) {
        setStickers(event.stickers);
      }
    });
  }, []);

  useEffect(() => {
    void window.tongpin.getAnnouncement().then((state) => {
      if (state.lastSeen !== state.version) void window.tongpin.openAnnouncement();
    });
  }, []);

  useEffect(() => {
    void window.tongpin.listStickers().then(setStickers).catch(() => {});
  }, []);

  useEffect(() => {
    for (const message of messages) {
      if (message.kind !== "sticker" || message.fileStatus !== "available" || message.filePath || message.localPath || !message.fileId) continue;
      if ((message.size ?? 0) > LARGE_PREVIEW_BYTES) continue;
      if (stickerCachingRef.current.has(message.fileId)) continue;
      stickerCachingRef.current.add(message.fileId);
      void window.tongpin.cacheFile({
        fileId: message.fileId,
        fileName: message.fileName ?? "sticker.gif",
        size: message.size ?? 0,
        ...(message.sha256 ? { sha256: message.sha256 } : {}),
      }).then(({ filePath }) => {
        setMessages((current) => current.map((item) => item.fileId === message.fileId
          ? { ...item, filePath, fileStatus: "downloaded" }
          : item));
      }).catch(() => {
        stickerCachingRef.current.delete(message.fileId!);
      });
    }
  }, [messages]);

  function toggleComposerCollapsed(): void {
    const next = !composerCollapsed;
    setComposerCollapsed(next);
    void saveSetting("composerCollapsed", next);
  }

  const EMOJIS = Object.keys(expressions);
  function insertEmoji(emoji: string): void {
    setDraft((current) => current + emoji);
    setEmojiPickerOpen(false);
    inputRef.current?.focus();
  }

  function upsertFileMessage(current: Message[], event: any, own: boolean): Message[] {
    const message: Message = {
      id: event.fileId,
      clientMsgId: event.clientMsgId,
      senderId: event.senderId,
      content: "",
      seq: Number.MAX_SAFE_INTEGER,
      createdAt: event.createdAt ?? new Date().toISOString(),
      status: "sent",
      kind: event.sticker === true ? "sticker" : "file",
      fileId: event.fileId,
      fileName: event.fileName,
      size: event.size,
      mime: event.mime,
      fileStatus: "uploading",
      progress: 0,
      speed: 0,
    };
    if (current.some((m) => m.fileId === event.fileId)) return current;
    return [...current, message];
  }

  function pullMood(): void {
    if (!session) return;
    void window.tongpin.send({ type: "mood.pull", requestId: crypto.randomUUID() }).catch(() => {});
  }

  useEffect(() => {
    if (!minimal || connection !== "online") return;
    pullMood();
    const interval = window.setInterval(() => pullMood(), 2000);
    return () => window.clearInterval(interval);
  }, [minimal, connection]);

  useEffect(() => {
    if (!closeDialog && !accessDialog) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setCloseDialog(false);
      setAccessDialog(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeDialog, accessDialog]);

  function playPokeSound(scale = 1): void {
    const preferences = soundPrefsRef.current;
    if (preferences.muted || !preferences.enabled || preferences.volume <= 0) return;
    const audio = new Audio(pokeSoundUrl);
    audio.volume = Math.min(1, preferences.volume * scale);
    void audio.play().catch(() => setError("无法播放戳一戳音效。"));
  }

  function showToast(message: string): void {
    setToast(message);
    window.setTimeout(() => setToast(""), 4000);
  }

  function reportError(message: string): void {
    if (minimalMode) showToast(message);
    else setError(message);
  }

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useLayoutEffect(() => {
    listRef.current?.scrollTo({ top: scrollPosRef.current });
  }, [minimal]);

  useEffect(() => {
    if (pokeCooldown <= 0) return;
    const timer = window.setTimeout(() => setPokeCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [pokeCooldown]);

  async function createRoom(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setError("");
    try {
      const result = await window.tongpin.createRoom({ roomCode, password, nickname, port, avatar: avatar || null });
      setSession(result.session);
      setMyAvatar(avatar);
      ownMemberId.current = result.session.memberId;
      setHostAddress(result.hostAddress);
      setInvite(result.invite);
    } catch (cause) {
      setError(friendlyError(cause, "创建房间失败"));
    }
  }

  async function joinRoom(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setError("");
    try {
      const joined = await window.tongpin.joinRoom({ address: hostAddress.trim(), port, roomCode, password, nickname, avatar: avatar || null });
      setSession(joined);
      setMyAvatar(avatar);
      ownMemberId.current = joined.memberId;
    } catch (cause) {
      setError(friendlyError(cause, "加入房间失败"));
    }
  }

  function clearRoomUiState(message = "房间已解散"): void {
    setSession(undefined);
    ownMemberId.current = "";
    partnerMemberId.current = "";
    setMessages([]);
    setInvite("");
    setPartnerAvatar("");
    setPartnerNickname("对方");
    setPartnerOnline(false);
    setConnection("offline");
    setSettingsOpen(false);
    setError(message);
  }

  async function dissolveRoom(): Promise<void> {
    if (isDissolving || isLeavingRoom || !session || (!session.isHost && connection !== "online") ||
      !window.confirm("确定解散房间吗？此操作无法撤销。")) return;
    setIsDissolving(true);
    setDissolveError("");
    try {
      await window.tongpin.dissolveRoom();
      clearRoomUiState();
    } catch (cause) {
      setDissolveError(friendlyError(cause, "解散房间失败，房间状态未改变。"));
    } finally {
      setIsDissolving(false);
    }
  }

  async function leaveRoom(): Promise<void> {
    if (isDissolving || isLeavingRoom || !session || session.isHost) return;
    const confirmation = connection === "online"
      ? "确定退出当前房间吗？房间和聊天记录会保留。如果连接在退出过程中中断，将无法通知主机，主机端可能仍保留你的离线成员记录；重新加入时可使用同一设备身份恢复。"
      : "主机当前不在线，无法通知对方。退出后本机将离开房间；主机端可能仍保留你的离线成员记录。重新加入时可能需要主机移除旧设备，或用同一设备身份恢复。确定仅退出本机房间吗？";
    if (!window.confirm(confirmation)) return;
    setIsLeavingRoom(true);
    setLeaveRoomError("");
    try {
      await window.tongpin.leaveRoom();
      clearRoomUiState("已退出房间");
    } catch (cause) {
      setLeaveRoomError(friendlyError(cause, "退出房间失败，房间状态未改变。"));
    } finally {
      setIsLeavingRoom(false);
    }
  }

  async function sendMessage(): Promise<void> {
    const content = draft.trim();
    if (!content || !session) return;
    const clientMsgId = crypto.randomUUID();
    setDraft("");
    setError("");
    setMessages((current) => [...current, {
      id: clientMsgId, clientMsgId, senderId: session.memberId ?? "", content,
      seq: Number.MAX_SAFE_INTEGER, createdAt: new Date().toISOString(), status: "sending",
    }]);
    try {
      await window.tongpin.send({ type: "message.send", clientMsgId, content });
    } catch (cause) {
      setMessages((current) => current.map((message) =>
        message.clientMsgId === clientMsgId ? { ...message, status: "failed" } : message));
      reportError(cause instanceof Error ? cause.message : "发送失败");
    }
  }

  async function retryMessage(message: Message): Promise<void> {
    setMessages((current) => current.map((item) =>
      item.clientMsgId === message.clientMsgId ? { ...item, status: "sending" } : item));
    try {
      await window.tongpin.send({ type: "message.send", clientMsgId: message.clientMsgId, content: message.content });
    } catch (cause) {
      setMessages((current) => current.map((item) =>
        item.clientMsgId === message.clientMsgId ? { ...item, status: "failed" } : item));
      setError(cause instanceof Error ? cause.message : "发送失败");
    }
  }

  async function chooseMood(mood: Mood): Promise<void> {
    setOwnMood(mood);
    setMoodPicker(false);
    try {
      await window.tongpin.send({ type: "mood.update", mood });
    } catch (cause) {
      reportError(cause instanceof Error ? cause.message : "心情同步失败");
    }
  }

  async function poke(): Promise<void> {
    try {
      await window.tongpin.send({ type: "poke.send" });
      setPokeCooldown(10);
      playPokeSound(0.45);
    } catch (cause) {
      reportError(cause instanceof Error ? cause.message : "戳一戳发送失败");
    }
  }

  async function sendLocalFile(filePath: string, fileName: string, size: number, mime: string, kind: "file" | "sticker" = "file"): Promise<void> {
    if (!session) return;
    const maxBytes = fileMaxSizeMb * 1024 * 1024;
    if (size > maxBytes) {
      showToast(`「${fileName}」超过单文件大小上限`);
      return;
    }
    const fileId = crypto.randomUUID();
    const clientMsgId = crypto.randomUUID();
    setMessages((current) => [...current, {
      id: fileId, clientMsgId, senderId: session.memberId ?? "", content: "",
      seq: Number.MAX_SAFE_INTEGER, createdAt: new Date().toISOString(), status: "sending",
      kind, fileId, fileName, size, mime,
      fileStatus: "uploading", progress: 0, speed: 0, localPath: filePath,
    }]);
    try {
      await window.tongpin.send({
        type: "file.send", clientMsgId, fileId, fileName, size, mime,
        ...(kind === "sticker" ? { sticker: true } : {}),
      });
    } catch (cause) {
      setMessages((current) => current.map((m) => m.fileId === fileId ? { ...m, fileStatus: "failed" } : m));
      showToast(cause instanceof Error ? cause.message : "文件发送失败");
      return;
    }
    try {
      await window.tongpin.uploadFile({ filePath, fileId, size });
      setMessages((current) => current.map((m) => m.fileId === fileId ? { ...m, fileStatus: "uploaded" } : m));
    } catch (cause) {
      setMessages((current) => current.map((m) => m.fileId === fileId ? { ...m, fileStatus: "failed" } : m));
      showToast(cause instanceof Error ? cause.message : "文件上传失败");
    }
  }

  function getDroppedFilePath(file: File): string {
    try {
      return window.tongpin.getFilePath(file);
    } catch {
      return "";
    }
  }

  async function sendFiles(files: File[]): Promise<void> {
    for (const file of files) {
      const filePath = getDroppedFilePath(file);
      if (!filePath) {
        showToast(`无法读取「${file.name}」的文件路径，请重新拖入或使用发送按钮`);
        continue;
      }
      await sendLocalFile(filePath, file.name, file.size, file.type || "application/octet-stream");
    }
  }

  async function sendDroppedFiles(files: File[]): Promise<void> {
    for (const file of files) {
      const sourcePath = getDroppedFilePath(file);
      if (!sourcePath) {
        showToast(`无法读取「${file.name}」的文件路径，请重新拖入或使用发送按钮`);
        continue;
      }
      try {
        const prepared = await window.tongpin.prepareDroppedPath(sourcePath);
        if (prepared.mime === "application/zip" && !/\.zip$/i.test(file.name)) showToast("文件夹已压缩，正在发送…");
        const displayName = prepared.mime === "application/zip" ? prepared.name : (file.name || prepared.name);
        await sendLocalFile(prepared.path, displayName, prepared.size, file.type || prepared.mime || "application/octet-stream");
      } catch (cause) {
        showToast(cause instanceof Error ? cause.message : `无法发送「${file.name}」`);
      }
    }
  }

  async function importDroppedStickers(files: File[]): Promise<void> {
    const paths = files.map((file) => getDroppedFilePath(file)).filter((path): path is string => Boolean(path));
    if (!paths.length) {
      showToast("无法读取拖入的表情文件路径");
      return;
    }
    try {
      const result = await window.tongpin.importStickerFiles(paths);
      setStickers(result.stickers);
      setEmojiPickerOpen(true);
      setEmojiTab("sticker");
      showToast(result.added.length ? `已添加 ${result.added.length} 个自定义表情` : "没有找到可用的图片或 GIF");
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "导入表情失败");
    }
  }

  function openStickerMenu(message: Message, event: React.MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const width = 190;
    const height = 92;
    setStickerMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
      message,
    });
  }

  async function addStickerFromMessage(message: Message): Promise<void> {
    setStickerMenu(null);
    const size = message.size ?? 0;
    if (size > 25 * 1024 * 1024) {
      showToast("这个表情超过 25MB，无法添加为自定义表情");
      return;
    }
    let filePath = message.localPath || message.filePath;
    if (!filePath) {
      if (!message.fileId || !message.fileName) {
        showToast("表情文件还没有准备好");
        return;
      }
      try {
        const result = await window.tongpin.cacheFile({
          fileId: message.fileId,
          fileName: message.fileName,
          size,
          ...(message.sha256 ? { sha256: message.sha256 } : {}),
        });
        const cachedPath = result.filePath;
        filePath = cachedPath;
        setMessages((current) => current.map((item) => item.fileId === message.fileId
          ? { ...item, filePath: cachedPath, fileStatus: "downloaded" }
          : item));
      } catch (cause) {
        showToast(cause instanceof Error ? cause.message : "表情下载失败");
        return;
      }
    }
    try {
      const result = await window.tongpin.importStickerFiles([filePath]);
      setStickers(result.stickers);
      showToast(result.added.length ? "已添加到自定义表情" : "没有识别到可用的图片或 GIF");
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "添加到表情失败");
    }
  }

  useEffect(() => {
    if (!stickerMenu) return;
    const close = (): void => setStickerMenu(null);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [stickerMenu]);

  function isFileDrag(event: React.DragEvent): boolean {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  function handleAppDragEnter(event: React.DragEvent): void {
    if (!session || minimalMode || settingsOpen || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function handleAppDragOver(event: React.DragEvent): void {
    if (!session || minimalMode || settingsOpen || !isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleAppDragLeave(event: React.DragEvent): void {
    if (!isFileDrag(event)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }

  function handleAppDrop(event: React.DragEvent): void {
    if (!session || minimalMode || settingsOpen || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length) void sendDroppedFiles(files);
  }

  function handleStickerDragOver(event: React.DragEvent): void {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDragActive(false);
    setStickerDragActive(true);
  }

  function handleStickerDragLeave(event: React.DragEvent): void {
    event.stopPropagation();
    setStickerDragActive(false);
  }

  function handleStickerDrop(event: React.DragEvent): void {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setStickerDragActive(false);
    setDragActive(false);
    dragDepthRef.current = 0;
    const files = Array.from(event.dataTransfer.files);
    if (files.length) void importDroppedStickers(files);
  }

  async function sendFolder(): Promise<void> {
    try {
      const picked = await window.tongpin.pickFolder();
      if (!picked) return;
      showToast("文件夹已压缩，正在发送…");
      await sendLocalFile(picked.path, picked.name, picked.size, "application/zip");
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "文件夹发送失败");
    }
  }

  async function sendSticker(sticker: Sticker): Promise<void> {
    const extension = sticker.fileName.slice(sticker.fileName.lastIndexOf("."));
    const displayName = `${sticker.name || "表情"}${extension}`;
    setEmojiPickerOpen(false);
    await sendLocalFile(sticker.path, displayName, sticker.size, sticker.mime, "sticker");
  }

  async function importStickers(folder: boolean): Promise<void> {
    try {
      const list = await window.tongpin.importStickers(folder);
      setStickers(list);
      setEmojiTab("sticker");
      showToast(`表情包已更新，共 ${list.length} 个`);
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "导入表情失败");
    }
  }

  async function removeSticker(id: string): Promise<void> {
    if (!window.confirm("确定删除这个表情吗？")) return;
    try {
      setStickers(await window.tongpin.removeSticker(id));
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "删除表情失败");
    }
  }

  function confirmLargePreview(message: Message): boolean {
    const size = message.size ?? 0;
    if (size <= LARGE_PREVIEW_BYTES) return true;
    return window.confirm(`「${message.fileName ?? "文件"}」大小为 ${formatBytes(size)}，超过 50MB。\n是否下载到本地后继续？`);
  }

  async function previewMedia(message: Message): Promise<void> {
    let filePath = message.localPath || message.filePath;
    if (!filePath) {
      if (!message.fileId || !message.fileName) return;
      if (!confirmLargePreview(message)) return;
      showToast("正在准备预览…");
      try {
        const result = await window.tongpin.cacheFile({
          fileId: message.fileId,
          fileName: message.fileName,
          size: message.size ?? 0,
          ...(message.sha256 ? { sha256: message.sha256 } : {}),
        });
        const cachedPath = result.filePath;
        filePath = cachedPath;
        setMessages((current) => current.map((m) => m.fileId === message.fileId
          ? { ...m, filePath: cachedPath, fileStatus: "downloaded" }
          : m));
      } catch (cause) {
        showToast(cause instanceof Error ? cause.message : "预览加载失败");
        return;
      }
    }
    if (!filePath) return;
    try {
      await window.tongpin.openMediaViewer({ path: filePath, name: message.fileName ?? "媒体预览", mime: message.mime ?? "" });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "无法打开媒体");
    }
  }

  async function extractArchiveMessage(message: Message): Promise<void> {
    let filePath = message.localPath || message.filePath;
    if (!filePath) {
      if (!message.fileId || !message.fileName) return;
      if (!confirmLargePreview(message)) return;
      try {
        const cachedPath = (await window.tongpin.cacheFile({
          fileId: message.fileId,
          fileName: message.fileName,
          size: message.size ?? 0,
          ...(message.sha256 ? { sha256: message.sha256 } : {}),
        })).filePath;
        filePath = cachedPath;
        setMessages((current) => current.map((m) => m.fileId === message.fileId
          ? { ...m, filePath: cachedPath, fileStatus: "downloaded" }
          : m));
      } catch (cause) {
        showToast(cause instanceof Error ? cause.message : "压缩包下载失败");
        return;
      }
    }
    if (!filePath) return;
    try {
      const result = await window.tongpin.extractArchive(filePath);
      if (!result.canceled) showToast("已解压到选择的文件夹");
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "解压失败");
    }
  }

  async function downloadFile(message: Message): Promise<void> {
    if (!message.fileId || !message.fileName) return;
    setMessages((current) => current.map((m) => m.fileId === message.fileId ? { ...m, fileStatus: "downloading", speed: 0 } : m));
    try {
      const result = await window.tongpin.downloadFile(message.sha256
        ? { fileId: message.fileId, fileName: message.fileName, size: message.size ?? 0, sha256: message.sha256 }
        : { fileId: message.fileId, fileName: message.fileName, size: message.size ?? 0 });
      if (result.canceled) {
        setMessages((current) => current.map((m) => m.fileId === message.fileId ? { ...m, fileStatus: "available" } : m));
      }
    } catch (cause) {
      setMessages((current) => current.map((m) => m.fileId === message.fileId ? { ...m, fileStatus: "download_failed" } : m));
      showToast(cause instanceof Error ? cause.message : "文件下载失败");
    }
  }

  async function retryFile(message: Message): Promise<void> {
    if (!message.fileId || !message.fileName || !message.size) return;
    if (!message.localPath) {
      showToast("无法重试：原始文件路径已失效，请重新选择文件发送");
      return;
    }
    setMessages((current) => current.map((m) => m.fileId === message.fileId ? { ...m, fileStatus: "uploading", progress: 0, speed: 0 } : m));
    try {
      await window.tongpin.send({
        type: "file.send", clientMsgId: message.clientMsgId, fileId: message.fileId,
        fileName: message.fileName, size: message.size, mime: message.mime ?? "application/octet-stream",
        ...(message.kind === "sticker" ? { sticker: true } : {}),
      });
      await window.tongpin.uploadFile({ filePath: message.localPath, fileId: message.fileId, size: message.size });
      setMessages((current) => current.map((m) => m.fileId === message.fileId ? { ...m, fileStatus: "uploaded" } : m));
    } catch (cause) {
      setMessages((current) => current.map((m) => m.fileId === message.fileId ? { ...m, fileStatus: "failed" } : m));
      showToast(cause instanceof Error ? cause.message : "文件发送失败");
    }
  }

  async function cancelFile(message: Message): Promise<void> {
    if (!message.fileId) return;
    await window.tongpin.send({ type: "file.cancel", fileId: message.fileId }).catch(() => {});
    setMessages((current) => current.map((m) => m.fileId === message.fileId ? { ...m, fileStatus: "canceled" } : m));
  }

  async function saveSetting(key: string, value: unknown): Promise<void> {
    try {
      await window.tongpin.setSettings({ [key]: value });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "设置保存失败");
    }
  }

  async function toggleMinimalMode(value: boolean): Promise<void> {
    scrollPosRef.current = listRef.current?.scrollTop ?? 0;
    setMinimalMode(value);
    try {
      await window.tongpin.setSettings({ minimalMode: value });
      if (value) setSettingsOpen(false);
    } catch (cause) {
      setMinimalMode(!value);
      setError(friendlyError(cause, "极简模式切换失败"));
    }
  }

  async function reconnectToHost(): Promise<void> {
    if (!session || session.isHost || isReconnecting) return;
    setIsReconnecting(true);
    setError("");
    try {
      await window.tongpin.setSettings({ hostAddress: hostAddress.trim(), port });
      setConnection("connecting");
    } catch (cause) {
      setConnection("address-error");
      setError(friendlyError(cause, "无法保存主机地址，请检查 IPv4 地址和端口。"));
    } finally {
      setIsReconnecting(false);
    }
  }

  async function changeAvatar(value: string): Promise<void> {
    setAvatar(value);
    if (!session) return;
    try {
      await window.tongpin.updateAvatar(value || null);
      setMyAvatar(value);
    } catch (cause) {
      setAvatar(myAvatar);
      setError(cause instanceof Error ? cause.message : "头像同步失败");
    }
  }

  async function unlockHidden(): Promise<void> {
    const result = await window.tongpin.unlockHidden(accessCode);
    if (result.success) {
      setHiddenUnlocked(true);
      setAccessDialog(false);
      setAccessCode("");
      setAccessError("");
      setToast("隐藏功能已解锁。");
      window.setTimeout(() => setToast(""), 3000);
    } else {
      setAccessError(result.message ?? "访问码错误。");
    }
  }

  async function relockHidden(): Promise<void> {
    await window.tongpin.lockHidden();
    setHiddenUnlocked(false);
    setSettingsPage("通用");
    setToast("隐藏功能入口已重新锁定。");
    window.setTimeout(() => setToast(""), 3000);
  }

  async function cleanupFiles(): Promise<void> {
    try {
      const result = await window.tongpin.cleanupFiles();
      setFileSaveNotice(`已清理 ${result.removed} 个文件，释放 ${formatBytes(result.freedBytes)}。`);
    } catch (cause) {
      setFileSaveNotice(cause instanceof Error ? cause.message : "清理失败");
    }
  }

  const themeData = THEMES[theme] ?? THEMES[0]!;
  const otherBubbleColor = theme === 3 ? "#393641" : "#ffffff";
  const selfBubbleColor = themeData[3] ?? "#f7ded5";
  const themeVars = {
    "--accent": themeData[1],
    "--surface": themeData[2],
    "--bubble-self": selfBubbleColor,
    "--bg-color": bgColor || themeData[2],
    "--opacity": opacity / 100,
    "--chat-size": `${fontSize}px`,
    "--chat-color": fontColor || "inherit",
    "--chat-weight": fontBold ? 700 : 400,
    "--drag-region": pinned ? "no-drag" : "drag",
  } as React.CSSProperties;

  const latestMessage = messages[messages.length - 1];

  return (
    <main className={`app-shell ${theme === 3 ? "dark" : ""} ${pinned ? "pinned" : ""}`} style={themeVars}
      onDragEnter={handleAppDragEnter}
      onDragOver={handleAppDragOver}
      onDragLeave={handleAppDragLeave}
      onDrop={handleAppDrop}>
      {minimal ? (
        <header className="minimal-topbar">
          <button className="icon-button minimal-exit" title="退出极简模式" aria-label="退出极简模式" onClick={() => void toggleMinimalMode(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
          </button>
          <div className="minimal-drag" />
          <button className="icon-button window-control" title="最小化到任务栏" aria-label="最小化到任务栏" onClick={() => void window.tongpin.minimize()}>－</button>
          <button className="icon-button window-control close-control" title="关闭心房" aria-label="关闭心房" onClick={() => void window.tongpin.requestClose()}>×</button>
        </header>
      ) : (
        <header className={`topbar ${pinned ? "is-pinned" : ""}`}>
          <div className="partner">
            {session
              ? <Avatar src={partnerAvatar} name={partnerNickname} />
              : <div className="brand-mark title-mark" aria-hidden="true" />}
            <div><strong>{session ? partnerNickname : "心房"}</strong>
              {session && <span className={`status ${partnerOnline ? "online" : connection}`}>{partnerOnline ? "在线" : partnerLastSeenAt ? `最后在线 ${new Date(partnerLastSeenAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : connection === "reconnecting" ? "正在重连" : connection === "online" ? "离线" : "等待主机上线"}</span>}
            </div>
          </div>
          <div className="toolbar">
            {session && <NetworkButton host={session.isHost} online={connection === "online"} partner={partnerOnline} latency={latency} address={hostAddress} />}
            <button className={`icon-button pin-button ${pinned ? "active" : ""}`} title={pinned ? "已固定位置，点击解除" : "固定窗口位置"} aria-label={pinned ? "解除固定窗口位置" : "固定窗口位置"} aria-pressed={pinned}
              onClick={() => void saveSetting("pinned", !pinned)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 9V4h2c.55 0 1-.45 1-1s-.45-1-1-1H6c-.55 0-1 .45-1 1s.45 1 1 1h2v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H18v-2c-1.66 0-3-1.34-3-3z"/></svg>
            </button>
            <button className="icon-button settings-gear" title="设置" aria-label="设置" onClick={() => void window.tongpin.openSettings()}
              onContextMenu={(event) => { event.preventDefault(); setAccessDialog(true); setAccessError(""); setAccessCode(""); }}>
              <Sketch name="tune"/>
            </button>
            <button className="icon-button window-control" title="最小化到任务栏" aria-label="最小化到任务栏" onClick={() => void window.tongpin.minimize()}>－</button>
            <button className="icon-button window-control close-control" title="关闭心房" aria-label="关闭心房" onClick={() => void window.tongpin.requestClose()}>×</button>
          </div>
        </header>
      )}
      {!session ? (
        <section className="welcome">
          <div className="entry-scene">
            <h1>欢迎回家</h1>
            <p>一起看日落，也看电影。</p>
          </div>
          <div className="mode-switch">
            <button aria-pressed={mode === "create"} className={mode === "create" ? "selected" : ""} onClick={() => setMode("create")}><Sketch name="home"/>创建房间</button>
            <button aria-pressed={mode === "join"} className={mode === "join" ? "selected" : ""} onClick={() => setMode("join")}><Sketch name="key"/>加入房间</button>
          </div>
          <NetworkButton host={mode === "create"} setAddress={setHostAddress} />
          <form onSubmit={mode === "create" ? createRoom : joinRoom} className="entry-form">
            <fieldset className="form-group identity-fields">
              <legend>我的资料</legend>
              <AvatarPicker name={nickname} avatar={avatar} onChange={setAvatar} />
              <label>你的昵称<input required maxLength={12} value={nickname} onChange={(event) => setNickname(event.target.value)} placeholder="怎么称呼你？" /></label>
            </fieldset>
            <fieldset className="form-group room-fields">
              <legend>房间信息</legend>
              <label>房间号<input required minLength={3} maxLength={16} value={roomCode} onChange={(event) => setRoomCode(event.target.value)} placeholder="3–16 位字符" /></label>
              <label>房间密码<input required type="password" minLength={4} maxLength={32} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="至少 4 位" /></label>
            </fieldset>
            {mode === "join" && (
              <fieldset className="form-group host-fields">
                <legend>主机信息</legend>
                <label>主机地址<input required value={hostAddress} onChange={(event) => setHostAddress(event.target.value)} placeholder="主机 IP 地址" /></label>
                <label>端口<input type="number" min="1" max="65535" value={port} onChange={(event) => setPort(Number(event.target.value))} /></label>
              </fieldset>
            )}
            {mode === "create" && (
              <fieldset className="form-group host-fields">
                <legend>主机信息</legend>
                <label>服务端口<input type="number" min="1" max="65535" value={port} onChange={(event) => setPort(Number(event.target.value))} /></label>
              </fieldset>
            )}
            {error && <p className="error-message">{error}</p>}
            <button className="primary-button" type="submit">{mode === "create" ? "创建并进入" : "进入房间"}<Sketch name="arrow"/></button>
          </form>
          {invite && (
            <div className="invite-card">
              <b>邀请信息</b>
              <p>{invite}</p>
              <button onClick={() => void navigator.clipboard.writeText(invite)}>复制邀请信息</button>
            </div>
          )}
        </section>
      ) : minimal ? (
        <>
          <section className="minimal-mood-card">
            <div className="minimal-partner-mood">
              <span className="minimal-mood-emoji"><Emote value={MOODS[partnerMood].emoji}/></span>
              <span className="minimal-mood-text">{MOODS[partnerMood].label}</span>
              {!partnerOnline && <span className="minimal-offline">离线</span>}
              <span className="minimal-mood-time">{partnerMoodUpdatedAt ? `更新于 ${new Date(partnerMoodUpdatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : "还没有心情"}</span>
            </div>
            <button className="minimal-mood-button" onClick={() => setMoodPicker((open) => !open)} title="切换我的心情" aria-label="切换我的心情">
              <Emote value={MOODS[ownMood].emoji}/> 我的心情
            </button>
            {moodPicker && <MoodPicker value={ownMood} onChange={(mood) => void chooseMood(mood)} onClose={() => setMoodPicker(false)} />}
          </section>
          <section className="minimal-latest">
            {latestMessage ? (
              latestMessage.kind === "file"
                ? <div className="minimal-latest-file">📄 {latestMessage.fileName} · {formatBytes(latestMessage.size ?? 0)}</div>
                : latestMessage.kind === "sticker"
                  ? <div className="minimal-latest-file">🖼️ 表情 · {latestMessage.fileName}</div>
                  : <p><MessageText text={latestMessage.content}/></p>
            ) : <p className="minimal-empty">还没有消息</p>}
          </section>
          <footer className="minimal-composer">
            <button className="minimal-poke-button" onClick={() => void poke()} disabled={connection !== "online" || !partnerOnline || pokeCooldown > 0} title={!partnerOnline ? "对方离线" : pokeCooldown > 0 ? `戳一戳（${pokeCooldown}s）` : "戳一戳"} aria-label="戳一戳"><Sketch name="poke"/></button>
            <textarea ref={inputRef} value={draft} maxLength={2000} placeholder="说点什么…" onChange={(event) => {
              setDraft(event.target.value);
              event.target.style.height = "38px";
              event.target.style.height = `${Math.min(event.target.scrollHeight, 110)}px`;
            }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void sendMessage();
                }
              }} />
            <button className="minimal-send-button" onClick={() => void sendMessage()} disabled={!draft.trim()}><Sketch name="plane"/>发送</button>
          </footer>
        </>
      ) : (
        <>
          <section className={coverOpen ? "room-landscape" : "room-landscape folded"}>
            <button className="cover-toggle" onClick={() => setCoverOpen(v => !v)} aria-expanded={coverOpen} title={coverOpen ? "收起封面" : "展开封面"}>
              <strong>{session.roomCode}</strong><svg width="14" height="14" viewBox="0 0 16 16"><path d="M4 10 8 6l4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
            <span className="their-mood"><Emote value={MOODS[partnerMood].emoji}/>对方{partnerOnline ? " · " + MOODS[partnerMood].label : "离线"}</span>
          </section>
          <div className="room-tools">
            <button onClick={() => void window.tongpin.openBrowser()} title="打开一起看浏览器"><Sketch name="film"/>一起看</button>
            <button onClick={() => void poke()} disabled={connection !== "online" || !partnerOnline || pokeCooldown > 0} title={partnerOnline ? "戳一戳" : "对方离线"}><Sketch name="poke"/>{pokeCooldown ? pokeCooldown + "s" : "戳一戳"}</button>
            <button onClick={() => setMoodPicker(open => !open)} aria-expanded={moodPicker} title="更新我的心情"><Emote value={MOODS[ownMood].emoji}/>我的心情</button>
            {moodPicker && <MoodPicker value={ownMood} onChange={(mood) => void chooseMood(mood)} onClose={() => setMoodPicker(false)} />}
          </div>
          <section className="messages" ref={listRef}>
            {messages.length === 0 && <div className="empty-chat"><Sketch name="chat"/><p>你们的故事，从第一句话开始</p></div>}
            {messages.map((message) => {
              const own = message.senderId === session.memberId;
              return <article className={`message-row ${own ? "own" : "other"}`} key={message.clientMsgId || message.id}>
                <Avatar src={own ? myAvatar || avatar : partnerAvatar} name={own ? session.nickname : partnerNickname} className="message-avatar" />
                {message.kind === "sticker" ? (
                  <StickerBubble message={message} onOpen={(m) => void previewMedia(m)} onRetry={(m) => void retryFile(m)} onContextMenu={openStickerMenu} />
                ) : message.kind === "file" ? (
                  <FileCard message={message} own={own} onDownload={(m) => void downloadFile(m)} onRetry={(m) => void retryFile(m)} onCancel={(m) => void cancelFile(m)} onPreview={(m) => void previewMedia(m)} onExtract={(m) => void extractArchiveMessage(m)} onImageContextMenu={openStickerMenu} />
                ) : (
                  <div className={Object.hasOwn(expressions, message.content ?? "") ? "message-bubble emote-only" : "message-bubble"}>
                    <p><MessageText text={message.content}/></p>
                    <small>{new Date(message.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}　{message.status === "sending" ? "发送中" : message.status === "failed" ? <button className="retry-button" onClick={() => void retryMessage(message)}>失败 · 重试</button> : ""}</small>
                  </div>
                )}
              </article>;
            })}
          </section>
          <footer className={composerCollapsed ? "composer folded" : "composer"}>
            {!composerCollapsed && <textarea ref={inputRef} value={draft} maxLength={2000} placeholder="写下想说的话…" onChange={(event) => {
              setDraft(event.target.value);
              event.target.style.height = "42px";
              event.target.style.height = `${Math.min(event.target.scrollHeight, 120)}px`;
            }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void sendMessage();
                }
              }} />}
            <div className="composer-toolbar">
              <div className="composer-tools">
                <button className="composer-icon-button" title="表情" aria-label="表情" onClick={() => setEmojiPickerOpen((open) => !open)}>
                  <Emote value="😊"/>
                </button>
                <button className="composer-icon-button" title="发送文件" aria-label="发送文件" onClick={() => fileInputRef.current?.click()}>
                  <Sketch name="paper"/>
                </button>
                <button className="composer-icon-button" title="发送文件夹" aria-label="发送文件夹" onClick={() => void sendFolder()}>
                  <Sketch name="folder"/>
                </button>
                <input ref={fileInputRef} type="file" multiple hidden onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; if (files.length) void sendFiles(files); }} />
              </div>
              <div className="composer-actions">
                {!composerCollapsed && <span className="composer-hint">{error || "Enter 发送 · Shift+Enter 换行"}</span>}
                <button className="send-button" title="发送" aria-label="发送" onClick={() => void sendMessage()} disabled={!draft.trim()}><Sketch name="plane"/><span className="send-text">发送</span></button>
                <button className="composer-icon-button" title={composerCollapsed ? "展开输入区" : "收起输入区"} aria-label={composerCollapsed ? "展开输入区" : "收起输入区"} onClick={toggleComposerCollapsed}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d={composerCollapsed ? "M6 9l6 6 6-6" : "M6 15l6-6 6 6"}/></svg>
                </button>
              </div>
            </div>
            {emojiPickerOpen && <div className={`emoji-picker ${stickerDragActive && emojiTab === "sticker" ? "sticker-dragging" : ""}`}
              onDragEnter={emojiTab === "sticker" ? handleStickerDragOver : undefined}
              onDragOver={emojiTab === "sticker" ? handleStickerDragOver : undefined}
              onDragLeave={emojiTab === "sticker" ? handleStickerDragLeave : undefined}
              onDrop={emojiTab === "sticker" ? handleStickerDrop : undefined}>
              <div className="emoji-tabs">
                <button className={emojiTab === "emoji" ? "active" : ""} onClick={() => setEmojiTab("emoji")}>表情</button>
                <button className={emojiTab === "sticker" ? "active" : ""} onClick={() => setEmojiTab("sticker")}>自定义表情</button>
              </div>
              {emojiTab === "emoji" ? (
                <div className="emoji-grid">{EMOJIS.map((emoji) => <button key={emoji} onClick={() => insertEmoji(emoji)} aria-label={expressions[emoji]![0]}><Emote value={emoji}/></button>)}</div>
              ) : (
                <>
                  <div className="sticker-grid">
                    {stickers.length === 0 && <div className="sticker-empty">还没有自定义表情，可在下方导入图片、GIF，或选择 QQ/微信表情包文件夹。</div>}
                    {stickers.map((sticker) => (
                      <button key={sticker.id} className="sticker-item" title={sticker.name} onClick={() => void sendSticker(sticker)}>
                        <img src={mediaUrl(sticker.path)} alt={sticker.name} draggable={false} />
                        <span className="sticker-remove" title="删除" onClick={(event) => { event.stopPropagation(); void removeSticker(sticker.id); }}>×</span>
                      </button>
                    ))}
                  </div>
                  <div className="sticker-actions">
                    <button onClick={() => void importStickers(false)}>导入图片/GIF</button>
                    <button onClick={() => void importStickers(true)}>导入表情包文件夹</button>
                  </div>
                  <div className="sticker-drop-hint">也可以把 QQ/微信或桌面上的图片、GIF 直接拖到这里</div>
                </>
              )}
            </div>}
          </footer>
        </>
      )}
      {closeDialog && <div className="modal-backdrop dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCloseDialog(false); }}>
        <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="close-title">
          <h2 id="close-title">关闭心房</h2>
          <p>「关闭窗口」会将心房隐藏到系统托盘，应用和主机服务继续运行；「关闭应用」会完全退出并停止主机服务。</p>
          {isHostCloseDialog && <p className="host-warning">关闭应用会停止主机服务，对方将断线。</p>}
          <div className="dialog-actions">
            <button className="secondary-button" onClick={() => setCloseDialog(false)}>取消</button>
            <button className="secondary-button" onClick={() => { setCloseDialog(false); void window.tongpin.resolveClose({ action: "hide", dontAsk: closeDontAsk }); }}>关闭窗口</button>
            <button className="danger-action" onClick={() => { setCloseDialog(false); void window.tongpin.resolveClose({ action: "quit", dontAsk: closeDontAsk }); }}>关闭应用</button>
          </div>
          <label className="dont-ask"><input type="checkbox" checked={closeDontAsk} onChange={(event) => setCloseDontAsk(event.target.checked)} />不再询问</label>
        </section>
      </div>}
      {accessDialog && <div className="modal-backdrop dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccessDialog(false); }}>
        <form className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="access-title" onSubmit={(event) => { event.preventDefault(); void unlockHidden(); }}>
          <h2 id="access-title">输入访问码</h2>
          <label className="entry-form">访问码<input autoFocus type="text" inputMode="numeric" autoComplete="off" value={accessCode} onChange={(event) => setAccessCode(event.target.value)} /></label>
          {accessError && <p className="error-message">{accessError}</p>}
          <div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setAccessDialog(false)}>取消</button><button type="submit" className="primary-button">确认</button></div>
        </form>
      </div>}
      {dragActive && <div className="drop-overlay" role="presentation">
        <div className="drop-overlay-card">
          <strong>松开即可发送文件</strong>
          <span>支持多个文件、文件夹；图片/GIF 拖到表情面板可直接添加表情</span>
        </div>
      </div>}
      {stickerMenu && <div className="sticker-context-menu" style={{ left: stickerMenu.x, top: stickerMenu.y }} onMouseDown={(event) => event.stopPropagation()}>
        <button onClick={() => void addStickerFromMessage(stickerMenu.message)}>添加到表情</button>
        <button onClick={() => { const message = stickerMenu.message; setStickerMenu(null); void previewMedia(message); }}>预览</button>
      </div>}
      {toast && <div className="toast-message" role="status">{toast}</div>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
