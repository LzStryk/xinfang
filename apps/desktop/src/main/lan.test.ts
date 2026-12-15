import { expect, it } from "vitest";
import { lanPair, readPeer } from "./lan";

it("assigns both roles the same two-host subnet and rejects invalid invitations", () => {
  const pair = lanPair("XF-" + "a".repeat(32));
  expect(pair.host).toMatch(/^10\.\d+\.\d+\.1$/);
  expect(pair.guest).toBe(pair.host.slice(0,-1) + "2");
  expect(() => lanPair("XF-123")).toThrow();
  expect(() => lanPair("XF-" + "a".repeat(32) + " ")).toThrow();
});

it("only shows the expected peer on this network", () => {
  const local = { ipv4:"10.165.4.1", cost:"Local" };
  const guest = { ipv4:"10.165.4.2", cost:"p2p", lat_ms:"14.2", loss_rate:"0%" };
  expect(readPeer(JSON.stringify([local]), local.ipv4, guest.ipv4)).toBeUndefined();
  expect(readPeer(JSON.stringify([guest]), local.ipv4, guest.ipv4)).toBeUndefined();
  expect(readPeer(JSON.stringify([local,guest]), local.ipv4, guest.ipv4)).toEqual({ direct:true, latency:14.2, loss:"0%" });
});
