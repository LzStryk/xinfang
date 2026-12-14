import { z } from "zod";

export const APP_NAME = "心房";
export const APP_ENGLISH_NAME = "XinFang";
export const APP_AUTHOR = "LzStryk";

export const roomCodeSchema = z
  .string()
  .trim()
  .min(3)
  .max(16)
  .regex(/^[a-zA-Z0-9_-]+$/)
  .transform((value) => value.toLowerCase());

export const roomPasswordSchema = z.string().min(4).max(32);
export const nicknameSchema = z.string().trim().min(1).max(12);
export const portSchema = z.coerce.number().int().min(1).max(65535);
export const deviceIdSchema = z.string().uuid().optional();
export const avatarDataSchema = z.string()
  .max(150_000)
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/)
  .nullable()
  .optional();

export const createRoomSchema = z.object({
  roomCode: roomCodeSchema,
  password: roomPasswordSchema,
  nickname: nicknameSchema,
  avatar: avatarDataSchema,
  deviceId: deviceIdSchema,
});

export const joinRoomSchema = z.object({
  roomCode: roomCodeSchema,
  password: roomPasswordSchema,
  nickname: nicknameSchema,
  avatar: avatarDataSchema,
  deviceId: deviceIdSchema,
  previousMemberId: z.string().uuid().optional(),
});

export const authSchema = z.object({
  type: z.literal("auth"),
  roomCode: roomCodeSchema,
  token: z.string().min(32).max(256),
  deviceId: deviceIdSchema,
});

export const messageSendSchema = z.object({
  type: z.literal("message.send"),
  clientMsgId: z.string().uuid(),
  content: z.string().trim().min(1).max(2000),
});

export const moodUpdateSchema = z.object({
  type: z.literal("mood.update"),
  mood: z.enum(["happy", "calm", "excited", "annoyed", "sad"]),
});

export const moodPullSchema = z.object({
  type: z.literal("mood.pull"),
  requestId: z.string().uuid(),
});

export const pokeSchema = z.object({ type: z.literal("poke.send") });
export const dissolveSchema = z.object({
  type: z.literal("room.dissolve"),
  requestId: z.string().uuid(),
});
export const leaveRoomSchema = z.object({
  type: z.literal("member.leave"),
  requestId: z.string().uuid(),
});
export const removeMemberSchema = z.object({ type: z.literal("member.remove") });
export const avatarUpdateSchema = z.object({
  type: z.literal("member.avatar.updated"),
  avatar: avatarDataSchema,
});

export const fileSendSchema = z.object({
  type: z.literal("file.send"),
  clientMsgId: z.string().uuid(),
  fileId: z.string().uuid(),
  fileName: z.string().trim().min(1).max(255),
  size: z.number().int().positive().max(10_737_418_240),
  mime: z.string().trim().min(1).max(120),
  sticker: z.boolean().optional(),
});

export const fileCancelSchema = z.object({
  type: z.literal("file.cancel"),
  fileId: z.string().uuid(),
});

export const browserNavSchema = z.object({
  type: z.literal("browser.nav"),
  url: z.string().url().max(2048),
});

export const browserClosedSchema = z.object({
  type: z.literal("browser.closed"),
});

export const browserLeaderSchema = z.object({
  type: z.literal("browser.leader"),
  leaderId: z.string().max(64),
});

const bookmarkUrl = z.string().url().max(2048);

export const bookmarkAddSchema = z.object({
  type: z.literal("bookmark.add"),
  url: bookmarkUrl,
  title: z.string().trim().min(1).max(200),
  faviconUrl: z.string().max(2048).optional(),
});
export const bookmarkRemoveSchema = z.object({
  type: z.literal("bookmark.remove"),
  url: bookmarkUrl,
});
export const bookmarkUpdateSchema = z.object({
  type: z.literal("bookmark.update"),
  url: bookmarkUrl,
  title: z.string().trim().min(1).max(200),
});
export const bookmarkReorderSchema = z.object({
  type: z.literal("bookmark.reorder"),
  urls: z.array(bookmarkUrl).max(500),
});

export const videoStateSchema = z.object({
  type: z.literal("video.state"),
  tabId: z.string().max(64),
  videoId: z.string().max(64).optional(),
  videoSessionId: z.string().max(64),
  sessionStartedAt: z.number().optional(),
  videoEpoch: z.number().int().nonnegative().optional(),
  revision: z.number().int().nonnegative(),
  currentTime: z.number(),
  duration: z.number(),
  paused: z.boolean(),
  playbackRate: z.number(),
  sentAt: z.number(),
});
export const videoControlSchema = z.object({
  type: z.literal("video.control"),
  tabId: z.string().max(64),
  videoId: z.string().max(64).optional(),
  videoSessionId: z.string().max(64).optional(),
  action: z.enum(["play", "pause", "seek", "rate"]),
  currentTime: z.number().optional(),
  playbackRate: z.number().optional(),
});

export const browserTabsSchema = z.object({
  type: z.literal("browser.tabs"),
  tabs: z.array(z.object({
    tabId: z.string().max(64),
    url: z.string().max(2048),
    title: z.string().max(200).optional(),
  })).max(50),
});
export const browserTabEventSchema = z.object({
  type: z.literal("browser.tab.event"),
  action: z.enum(["switch", "open", "close", "navigate"]),
  tabId: z.string().max(64),
  url: z.string().max(2048).optional(),
  title: z.string().max(200).optional(),
});

export const danmakuSendSchema = z.object({
  type: z.literal("danmaku.send"),
  id: z.string().uuid(),
  kind: z.enum(["text", "emoji", "sticker"]),
  text: z.string().trim().min(1).max(200).optional(),
  sticker: z.string().max(12_000_000).regex(/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/).optional(),
  stickerName: z.string().trim().max(120).optional(),
});

export const clientEventSchema = z.discriminatedUnion("type", [
  messageSendSchema,
  moodUpdateSchema,
  moodPullSchema,
  pokeSchema,
  dissolveSchema,
  leaveRoomSchema,
  removeMemberSchema,
  avatarUpdateSchema,
  fileSendSchema,
  fileCancelSchema,
  browserNavSchema,
  browserClosedSchema,
  browserLeaderSchema,
  bookmarkAddSchema,
  bookmarkRemoveSchema,
  bookmarkUpdateSchema,
  bookmarkReorderSchema,
  videoStateSchema,
  videoControlSchema,
  browserTabsSchema,
  browserTabEventSchema,
  danmakuSendSchema,
]);

export type CreateRoomInput = z.infer<typeof createRoomSchema>;
export type JoinRoomInput = z.infer<typeof joinRoomSchema>;
export type ClientEvent = z.infer<typeof clientEventSchema>;
export type Mood = z.infer<typeof moodUpdateSchema>["mood"];

export interface SessionCredentials {
  roomCode: string;
  token: string;
  memberId: string;
  nickname: string;
  isHost: boolean;
}
