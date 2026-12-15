import React, { useEffect, useRef, useState } from "react";

type Props = { host: boolean; setAddress?: (address: string) => void; address?: string; online?: boolean; partner?: boolean; latency?: number | undefined };

export function NetworkButton({ host, setAddress, address, online, partner, latency }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<LanState>();
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const entry = !!setAddress;
  const refresh = async (action = "status") => {
    const seq = ++request.current;
    try {
      if (action !== "status") { setBusy(true); setNotice(""); }
      const next = await window.tongpin.lan(action, code.trim());
      if (seq === request.current) {
        setState(next);
        if (action === "join") setCode("");
      }
    } catch (error) {
      setNotice(String(error).split("Error: ").pop() || "网络状态暂时不可用");
    } finally { if (action !== "status") setBusy(false); }
  };
  useEffect(() => {
    if (busy) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(timer);
  }, [busy]);
  useEffect(() => {
    if (!host && state?.active && !state.host && state.remote) setAddress?.(state.remote);
  }, [host, state?.active, state?.host, state?.remote, setAddress]);

  const peer = state?.peer;
  const status = state?.stopping ? "正在断开" : peer ? (peer.direct ? "双方直连" : "中继连接")
    : state?.active ? state.local ? "等待对方" : "正在组网" : "双人网络";
  const connected = !!(online && partner);
  const title = entry ? status : connected ? "在线" + (latency ? " · " + latency + " ms" : "") :
    online ? "等待对方" : "房间未连接";
  return <>
    <button type="button" title={"双人网络 · " + title} aria-label={"双人网络 · " + title} className={entry ? "lan-button lan-entry" : "lan-button"} onClick={() => { setNotice(""); dialog.current?.showModal(); if (!busy) void refresh(); }}>
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
        <path d="M2 7Q10 0 18 7M5 10Q10 5.5 15 10M8 13Q10 11.5 12 13"/><circle cx="10" cy="16" r=".75"/>
      </svg>
      {entry ? <><strong>{title}</strong><span>{state?.active ? state.local || "查看进度" : state?.saved ? "重新连接" : host ? "创建网络" : "输入邀请码"}</span></> :
        <><i className={connected ? "is-online" : ""}/>{title}</>}
      <b aria-hidden="true">›</b>
    </button>
    <dialog className="network-dialog" ref={dialog} aria-label="双人网络" onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <section>
        <header><h2>双人网络</h2><button className="icon-button" aria-label="关闭" onClick={() => dialog.current?.close()}>×</button></header>
        {!entry && <div className="lan-row"><span>心房连接</span><strong>{title}</strong></div>}
        {state?.active ? <>
          <div className="lan-row"><span>虚拟局域网</span><strong>{status}</strong></div>
          <div className="lan-row"><span>我的地址</span><code>{state.local || "分配中"}</code></div>
          <div className="lan-row"><span>对方地址</span><code>{state.remote}</code></div>
          {peer && <div className="lan-row"><span>延迟 / 丢包</span><strong>{peer.latency == null ? "—" : peer.latency + " ms"} / {peer.loss}</strong></div>}
          {!state.host && !entry && address !== state.remote && <p>当前房间仍使用原主机地址。要改用双人网络，请在房间设置中将主机地址改为 {state.remote}。</p>}
          {state.host && state.code && <>
            <p>把网络邀请码私发给对方。对方在「加入房间」里连接网络，再填房间号和房间密码。</p>
            <button type="button" className="primary-button" disabled={busy || state.stopping} onClick={async () => {
              try { await navigator.clipboard.writeText(state.code!); setNotice("网络邀请码已复制"); }
              catch { setNotice("复制未成功，请重试"); }
            }}>复制网络邀请码</button>
          </>}
          {!state.host && entry && <p>已填入主机地址。等对方上线后，使用对方的房间号、房间密码和端口加入。</p>}
          {entry && state.host !== host && <p>当前组网身份与房间选项不同，请切回{state.host ? "创建房间" : "加入房间"}。</p>}
          <button type="button" className="secondary-button" disabled={busy || state.stopping} onClick={() => void refresh("stop")}>断开网络</button>
        </> : <>
          <p>{host ? "创建两人共用的虚拟局域网，再将邀请码私发给对方。" : "粘贴对方发来的网络邀请码。连接后，心房会自动填写主机地址。"}</p>
          <p className="lan-info">心房会启动 EasyTier 并请求 Windows 网卡权限。公共节点用于发现或中继。持码人可加入局域网，请只分享给信任的人。退出心房后断开。</p>
          {state?.needsComponent && <p>{busy ? "正在下载并校验组网组件…" : "首次连接时，心房将从 GitHub 的 EasyTier 官方发行包下载所需组件（约 32 MB）。"}</p>}
          {state?.saved && <div className="lan-row">
            {state.savedHost === host ? <button className="secondary-button" disabled={busy} onClick={() => void refresh("resume")}>重连上次的网络</button> : <span>已保存另一身份的网络</span>}
            <button className="text-inline-button" disabled={busy} onClick={() => void refresh("forget")}>忘记网络</button>
          </div>}
          {!state?.saved && <>
            {!host && <input type="password" aria-label="网络邀请码" autoComplete="off" placeholder="XF- 开头的网络邀请码" value={code} onChange={e => setCode(e.target.value)} />}
            <button type="button" className="primary-button" disabled={busy || !state || (!host && !code.trim())}
              onClick={() => void refresh(host ? "host" : "join")}>{host ? "创建双人网络" : "连接双人网络"}</button>
          </>}
          <p>已在同一局域网或使用 Radmin VPN？可直接关闭此窗口，手动填写主机地址。</p>
        </>}
        {(notice || state?.error) && <p className="lan-feedback" role="status">{notice || state?.error}</p>}
      </section>
    </dialog>
  </>;
}
