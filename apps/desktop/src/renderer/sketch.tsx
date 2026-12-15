import React from "react";

const shapes = {
  home: <><path fill="#f3c277" d="M5 10v10h14V10L12 4Z"/><path d="m2 11 10-9 10 9"/><path fill="#fff9ec" d="M10 20v-6h4v6Z"/></>,
  key: <><path fill="#ffcf77" d="M14 13a6 6 0 1 0-3-3l-8 8v3h4v-3h3v-2z"/><circle cx="17" cy="7" r="1.2" fill="#fff"/></>,
  film: <><rect x="2" y="5" width="20" height="15" rx="4" fill="#cf6648"/><path d="m10 9 6 3.5-6 3.5z" fill="#fff8db" stroke="#fff8db"/><path d="m8 2 3 3 5-3"/></>,
  poke: <><path d="M6 12V6a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 1 1 4 0v6-3a1.8 1.8 0 0 1 3.6 0v5c0 5-3.6 8-8.1 8C9 22 7 20 5 17l-3-5q-1-3 2-2z" fill="#ffcf80"/><path d="M3 6 1 4m18-1 2-2"/></>,
  smile: <><circle cx="12" cy="12" r="9.5" fill="#ffda82"/><path d="M8.5 9v1m7-1v1m-7 4q3.5 4.5 7 0"/></>,
  folder: <path d="M2 7q0-3 3-3h4l3 3h7q3 0 3 3v7q0 3-3 3H5q-3 0-3-3Z M3 10h18" fill="#efbf6b"/>,
  paper: <><path d="M5 3h10l5 5v13H5z" fill="#fffcf4"/><path d="M14 3v6h6M9 13h7m-7 4h4"/></>,
  palette: <><path d="M20 15q-2 2-6 0t-2 4q1 3-3 2a9.5 9.5 0 1 1 11-6Z" fill="#ffd6bd"/><path d="M7 11h.2M11 7h.2m5 2h.2" strokeWidth="3"/></>,
  bell: <path d="M4 17h16l-2-4V9a6 6 0 1 0-12 0v4Zm6 3q2 3 4 0" fill="#ffdc84"/>,
  tune: <><path d="M3 7h18M3 17h18"/><circle cx="9" cy="7" r="3" fill="#f3c277"/><circle cx="15" cy="17" r="3" fill="#ffbbaa"/></>,
  heart: <path fill="#e98768" d="M12 21 4 13C-2 6 6 0 12 6c6-6 14 0 8 7Z"/>,
  plane: <path d="M3 10 21 3l-7 18-3-8zm8 3L21 3"/>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
  chat: <><path d="M20 15q0 3-3 3h-6l-6 4 1-4q-4 0-4-4V7q0-4 4-4h10q4 0 4 4z" fill="#fff9e8"/><path d="M7 10h.1m4 0h.1m4 0h.1" strokeWidth="2.5"/></>,
};

export function Sketch({ name }: { name: keyof typeof shapes }) {
  return <svg className="sketch" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.65" aria-hidden="true">{shapes[name]}</svg>;
}

export const settingsArt: Record<string, keyof typeof shapes> = {
  房间: "home", 外观与字体: "palette", 通知: "bell", 文件: "folder", 通用: "tune", 关于: "heart", 隐藏功能: "key",
};
