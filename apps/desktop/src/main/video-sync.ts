export const VIDEO_SYNC_SCRIPT = `(function () {
  if (window.__xinfangVideoSync) return;
  window.__xinfangVideoSync = true;
  let video = null, active = null, enabled = false, leader = false, epoch = 0;
  let session, started = 0, revision = 0, lastSend = 0, sendTimer = 0;
  let latest = null, applied = null, applyTimer = 0, lastSeek = 0;
  let roleReceived = false;
  const observed = new WeakSet();
  const pickVideo = () => {
    let best = null, bestArea = 0;
    const candidates = [];
    const walk = (root) => {
      const vids = root.querySelectorAll ? root.querySelectorAll('video') : [];
      vids.forEach((v) => candidates.push(v));
      if (root.querySelectorAll) {
        root.querySelectorAll('*').forEach((el) => {
          if (el.shadowRoot) walk(el.shadowRoot);
        });
      }
    };
    walk(document);
    candidates.forEach((v) => {
      const r = v.getBoundingClientRect();
      if (r.width < 120 || r.height < 60) return;
      if (!v.duration || v.duration < 5) return;
      const area = r.width * r.height;
      if (area > bestArea) { bestArea = area; best = v; }
    });
    return best;
  };

  const reset = () => {
    clearTimeout(sendTimer);
    clearTimeout(applyTimer);
    sendTimer = applyTimer = lastSeek = lastSend = 0;
    latest = applied = null;
    started = Date.now();
    session = 'v' + started.toString(36) + Math.random().toString(36).slice(2, 8);
    revision = 0;
  };

  const send = () => {
    if (!active || !enabled || !leader || !video?.isConnected || sendTimer || !video.readyState) return;
    lastSend = Date.now();
    const result = window.tongpin.send({
      type: 'video.state', tabId: window.__xinfangTabId || '', videoSessionId: session,
      sessionStartedAt: started, videoEpoch: epoch, revision: ++revision,
      currentTime: video.currentTime || 0, duration: Number.isFinite(video.duration) ? video.duration : 0,
      paused: video.paused || video.ended === true || video.readyState < 3,
      playbackRate: video.playbackRate || 1, sentAt: lastSend
    });
    result?.catch(() => {});
  };
  const scheduleSend = () => {
    if (!active || !enabled || !leader || sendTimer) return;
    sendTimer = setTimeout(() => { sendTimer = 0; send(); }, 75);
  };

  const apply = () => {
    applyTimer = 0;
    const s = latest, v = video;
    if (!enabled || leader || !active || !s || !v?.isConnected || v.readyState < 1) return;
    if (s.duration > 0 && v.duration && Math.abs(s.duration - v.duration) > 2) return;
    const now = Date.now();
    // Measure only time spent on this device. The peers' wall clocks may differ.
    const age = Math.max(0, now - s.receivedAt);
    if (age > 4000) return;
    const rate = s.playbackRate > 0 ? s.playbackRate : 1;
    const target = Math.max(0, Math.min(v.duration || Infinity, s.currentTime + (s.paused ? 0 : age * rate / 1000)));
    const drift = Math.abs(v.currentTime - target);
    const transition = !applied || applied.paused !== s.paused || v.paused !== s.paused;
    const elapsed = applied ? ((s.sentAt ?? s.receivedAt) - (applied.sentAt ?? applied.receivedAt)) / 1000 : 0;
    const expected = applied ? applied.currentTime + (applied.paused ? 0 : elapsed * (applied.playbackRate || 1)) : 0;
    const jump = applied && Math.abs(expected - s.currentTime) > 0.45;
    try {
      if (s.paused && !v.paused) v.pause();
      if (Math.abs(v.playbackRate - rate) > 0.001) v.playbackRate = rate;
    } catch {}
    // A control change takes precedence over the cooldown for routine drift corrections.
    const immediate = transition || jump || s.paused;
    if (drift > (s.paused ? 0.05 : immediate ? 0.15 : 0.55) &&
        (immediate || (!v.seeking && now - lastSeek >= 1500))) {
      try { v.currentTime = target; lastSeek = now; } catch { return; }
    }
    applied = s;
    if (!s.paused && v.paused && !v.ended) {
      try { v.play()?.catch(() => {}); } catch {}
    }
  };
  const scheduleApply = () => {
    if (latest && !applyTimer) applyTimer = setTimeout(apply, 40);
  };
  const receive = (s) => {
    if (!s || !active || !enabled || leader || s.memberId === window.__xinfangOwnId ||
        (s.videoEpoch !== undefined && s.videoEpoch !== epoch)) return;
    if (latest && (s.sessionStartedAt < latest.sessionStartedAt ||
        (s.videoSessionId === latest.videoSessionId && s.revision <= latest.revision))) return;
    if (s.videoSessionId !== latest?.videoSessionId) applied = null;
    latest = { ...s, receivedAt: s.receivedAt ?? Date.now() };
    scheduleApply();
  };
  const setActive = (value) => {
    if (active === value) return;
    active = value;
    reset();
    if (!active && video?.isConnected && !video.paused) video.pause();
    if (active) { refresh(); scheduleSend(); }
  };
  const setRole = (nextLeader, nextEpoch, nextEnabled = enabled) => {
    roleReceived = true;
    if (leader === nextLeader && epoch === nextEpoch && enabled === nextEnabled) return;
    leader = nextLeader;
    epoch = nextEpoch;
    enabled = nextEnabled;
    reset();
    scheduleSend();
  };
  const refresh = () => {
    const v = pickVideo();
    if (!v || video === v) return;
    video = v;
    applied = null;
    if (leader) reset();
    if (!observed.has(v)) {
      observed.add(v);
      for (const name of ['play','playing','pause','waiting','seeking','seeked','ratechange','loadedmetadata','durationchange','canplay','ended']) {
        v.addEventListener(name, () => {
          if (v !== video) return;
          if (leader) scheduleSend();
          else if (name === 'canplay' || name === 'loadedmetadata') scheduleApply();
        });
      }
    }
    if (leader) scheduleSend();
    else scheduleApply();
  };

  window.tongpin.onEvent((e) => {
    if (!e) return;
    if (e.type === 'video.active') setActive(e.active === true);
    if (e.type === 'video.role') setRole(e.isLeader === true, e.videoEpoch, e.enabled !== false);
    if (e.type === 'video.snapshot') receive(e.state);
    if (e.type === 'video.state') receive(e);
    if (e.type === 'video.control' && active && video && (!e.memberId || e.memberId === window.__xinfangOwnId)) {
      if (e.action === 'toggle') { if (video.paused) video.play().catch(() => {}); else video.pause(); }
      else if (e.action === 'play') video.play().catch(() => {});
      else if (e.action === 'pause') video.pause();
      else if (e.action === 'seek' && typeof e.currentTime === 'number') video.currentTime = e.currentTime;
    }
  });
  setInterval(() => {
    if (!active) return;
    if (!video?.isConnected || !video.duration || !video.getBoundingClientRect().width) refresh();
    if (leader && Date.now() - lastSend >= 900) send();
    if (!leader && latest && (latest !== applied || video?.paused !== latest.paused)) scheduleApply();
  }, 500);
  let refreshTimer = 0;
  new MutationObserver(() => {
    if (!active || refreshTimer) return;
    refreshTimer = setTimeout(() => { refreshTimer = 0; if (active) refresh(); }, 350);
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.__xinfangSetVideoRole = setRole;
  window.__xinfangSetVideoActive = setActive;
  window.tongpin.browserGetState().then((state) => {
    const sync = state.sync;
    if (active === null) setActive(state.activeTabId === window.__xinfangTabId);
    if (!roleReceived) setRole(!!sync?.enabled && !!sync.leaderId && sync.leaderId === state.ownMemberId,
      sync?.videoEpoch || 0, !!sync?.enabled && state.settings?.videoSync !== false);
    refresh();
  }).catch(() => {});
})();`;
