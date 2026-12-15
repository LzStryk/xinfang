import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import { VIDEO_SYNC_SCRIPT } from "./video-sync";

afterEach(() => { vi.useRealTimers(); });

async function player() {
  vi.useFakeTimers();
  const video = {
    isConnected: true, paused: true, duration: 100, currentTime: 0, readyState: 4, playbackRate: 1,
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    addEventListener: vi.fn(),
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
  let receive!: (event: object) => void;
  const tongpin = {
    onEvent(callback: typeof receive) { receive = callback; },
    browserGetState: async () => ({ activeTabId: "a", sync: { videoEpoch: 1, enabled: true } }),
    send: vi.fn(),
  };
  runInNewContext(VIDEO_SYNC_SCRIPT, {
    window: { tongpin, __xinfangTabId: "a" },
    document: { querySelectorAll: () => [video] },
    MutationObserver: class { observe() {} },
    Date, setTimeout, clearTimeout, setInterval,
  });
  await vi.advanceTimersByTimeAsync(1);
  function state(revision: number, currentTime: number, extra = {}) {
    const event = { type: "video.state", memberId: "b", videoEpoch: 1, videoSessionId: "v",
      sessionStartedAt: 10, duration: 100, paused: true, revision, currentTime, ...extra };
    receive(event);
    vi.advanceTimersByTime(200);
    return event;
  }
  return { video, state, receive, tongpin };
}

it("tracks short consecutive paused seeks and ignores stale snapshots", async () => {
  const { video, state, receive } = await player();
  const old = state(1, 10);
  state(2, 10.4);
  expect(video.currentTime).toBeCloseTo(10.4);
  receive({ type: "video.snapshot", state: old });
  expect(video.currentTime).toBeCloseTo(10.4);
});

it("aligns on resume and rapid seeks, including speed changes", async () => {
  const { video, state } = await player();
  state(1, 10);
  state(2, 12, { paused: false, playbackRate: 2 });
  expect(video.paused).toBe(false);
  expect(Math.abs(video.currentTime - 12)).toBeLessThan(0.5);
  state(3, 55, { paused: false, playbackRate: 1 });
  expect(video.currentTime).toBeGreaterThanOrEqual(55);
  expect(video.playbackRate).toBe(1);
});

it("ignores inactive tabs, different videos and old roles", async () => {
  const { video, state, receive } = await player();
  state(1, 15, { duration: 900 });
  expect(video.currentTime).toBe(0);
  receive({ type: "video.active", active: false });
  state(2, 33);
  expect(video.currentTime).toBe(0);
  receive({ type: "video.active", active: true });
  receive({ type: "video.role", videoEpoch: 2, isLeader: true });
  state(3, 45);
  expect(video.currentTime).toBe(0);
});

it("sends buffering and recovery heartbeats only while enabled", async () => {
  const { video, receive, tongpin } = await player();
  receive({ type: "video.role", videoEpoch: 2, isLeader: true });
  video.paused = false;
  video.readyState = 2;
  vi.advanceTimersByTime(100);
  expect(tongpin.send).toHaveBeenLastCalledWith(expect.objectContaining({ paused: true, videoEpoch: 2 }));
  video.readyState = 4;
  vi.advanceTimersByTime(1100);
  expect(tongpin.send).toHaveBeenLastCalledWith(expect.objectContaining({ paused: false, revision: 2 }));
  receive({ type: "video.role", videoEpoch: 2, isLeader: true, enabled: false });
  vi.advanceTimersByTime(2000);
  expect(tongpin.send).toHaveBeenCalledTimes(2);
});

it("applies only the newest pending state when metadata arrives", async () => {
  const { video, state } = await player();
  video.readyState = 0;
  state(1, 40);
  state(3, 22);
  state(2, 31);
  expect(video.currentTime).toBe(0);
  video.readyState = 4;
  vi.advanceTimersByTime(600);
  expect(video.currentTime).toBe(22);
});
