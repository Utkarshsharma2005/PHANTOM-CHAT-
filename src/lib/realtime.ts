import type { Message } from '@/types/chat';
import { z } from 'zod';

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

const configuredApiBase = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '');
const isDevelopment = process.env.NODE_ENV === 'development';
export const backendConfigured = isDevelopment || Boolean(configuredApiBase);
const apiBase = configuredApiBase ?? (isDevelopment ? 'http://localhost:4000' : '');

export interface HistoryCursor { before: number; beforeId: string; }
export interface HistoryPage { messages: Message[]; nextCursor: HistoryCursor | null; }
export interface RoomFile { id: string; name: string; mimeType: string; size: number; sender: string; timestamp: number; }

const roomFileSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(120),
  mimeType: z.string().max(127),
  size: z.number().int().positive().max(2 * 1024 * 1024),
  sender: z.string().min(1).max(32),
  timestamp: z.number().int().positive(),
});

const historyMessageSchema = z.object({
  id: z.string().uuid(),
  ciphertext: z.string().min(1),
  iv: z.string().min(1),
  sender: z.string().min(1).max(32),
  timestamp: z.number().int().positive(),
  replyTo: z.string().uuid().optional(),
});

const historyPageSchema = z.object({
  messages: z.array(historyMessageSchema),
  nextCursor: z.object({
    before: z.number().int().positive(),
    beforeId: z.string().uuid(),
  }).nullable(),
});

export function websocketUrl(roomId: string, expiresAt: number): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL;
  const base = configured ?? apiBase.replace(/^http/, 'ws');
  return `${base.replace(/\/$/, '')}/ws?roomId=${encodeURIComponent(roomId)}&expiresAt=${expiresAt}`;
}

export async function createRoomOnServer(input: { roomId: string; name: string; expiresAt: number }) {
  if (!apiBase) throw new Error('Chat backend is not configured');
  let response: Response;
  try {
    response = await fetch(`${apiBase}/api/rooms`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
  } catch {
    throw new Error('CHAT_SERVICE_UNAVAILABLE');
  }
  if (response.status === 429) throw new Error('ROOM_CREATE_RATE_LIMITED');
  if (response.status === 404 || response.status >= 500) throw new Error('CHAT_SERVICE_UNAVAILABLE');
  if (!response.ok) throw new Error('ROOM_CREATE_FAILED');
  return z.object({ capability: z.string().length(64), isHost: z.boolean(), code: z.string().regex(/^[A-Z0-9]{6}$/) }).parse(await response.json());
}

export async function joinRoomOnServer(roomId: string, expiresAt: number, code: string) {
  if (!apiBase) throw new Error('Chat backend is not configured');
  let response: Response;
  try {
    response = await fetch(`${apiBase}/api/rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresAt, code }),
    });
  } catch {
    throw new Error('CHAT_SERVICE_UNAVAILABLE');
  }
  if (response.status === 403) throw new Error('INVALID_CODE');
  if (response.status === 410) throw new Error('ROOM_EXPIRED');
  if (response.status === 429) throw new Error('JOIN_RATE_LIMITED');
  if (response.status === 404 || response.status >= 500) throw new Error('CHAT_SERVICE_UNAVAILABLE');
  if (!response.ok) throw new Error('ROOM_UNAVAILABLE');
  return z.object({ capability: z.string().length(64), isHost: z.boolean(), room: z.object({ name: z.string(), expiresAt: z.number() }) })
    .transform(value => ({ capability: value.capability, isHost: value.isHost, roomName: value.room.name }))
    .parse(await response.json());
}

export async function updateRoomName(roomId: string, capability: string, name: string): Promise<void> {
  if (!apiBase) throw new Error('Chat backend is not configured');
  const response = await fetch(`${apiBase}/api/rooms/${encodeURIComponent(roomId)}/settings`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capability}` }, body: JSON.stringify({ name }),
  });
  if (response.status === 403) throw new Error('HOST_REQUIRED');
  if (!response.ok) throw new Error('ROOM_SETTINGS_FAILED');
}

export async function rotateRoomCode(roomId: string, capability: string, code: string): Promise<void> {
  if (!apiBase) throw new Error('Chat backend is not configured');
  const response = await fetch(`${apiBase}/api/rooms/${encodeURIComponent(roomId)}/rotate-code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capability}` }, body: JSON.stringify({ code }),
  });
  if (response.status === 403) throw new Error('HOST_REQUIRED');
  if (!response.ok) throw new Error('ROOM_SETTINGS_FAILED');
}

export async function loadRoomMessages(roomId: string, expiresAt: number, capability: string, cursor?: HistoryCursor): Promise<HistoryPage> {
  if (!apiBase) throw new Error('Chat backend is not configured');
  const query = new URLSearchParams({ expiresAt: String(expiresAt) });
  if (cursor) {
    query.set('before', String(cursor.before));
    query.set('beforeId', cursor.beforeId);
  }
  const response = await fetch(`${apiBase}/api/rooms/${encodeURIComponent(roomId)}/messages?${query}`, {
    cache: 'no-store', headers: { Authorization: `Bearer ${capability}` },
  });
  if (response.status === 410) throw new Error('ROOM_EXPIRED');
  if (!response.ok) throw new Error('Could not restore room history');
  const result = historyPageSchema.safeParse(await response.json());
  if (!result.success) throw new Error('Invalid room history response');
  return result.data;
}

export function openRoomSocket(roomId: string, expiresAt: number, capability: string): WebSocket {
  return new WebSocket(websocketUrl(roomId, expiresAt), ['phantom-v1', capability]);
}

export async function loadRoomFiles(roomId: string, capability: string): Promise<RoomFile[]> {
  if (!apiBase) throw new Error('Chat backend is not configured');
  const response = await fetch(`${apiBase}/api/rooms/${encodeURIComponent(roomId)}/files`, {
    cache: 'no-store', headers: { Authorization: `Bearer ${capability}` },
  });
  if (!response.ok) throw new Error('Could not load room files');
  return z.object({ files: z.array(roomFileSchema) }).parse(await response.json()).files;
}

export async function uploadRoomFile(roomId: string, capability: string, file: {
  id: string; name: string; mimeType: string; size: number; sender: string; timestamp: number; ciphertext: string; iv: string;
}, signal?: AbortSignal): Promise<RoomFile> {
  if (!apiBase) throw new Error('Chat backend is not configured');
  const response = await fetch(`${apiBase}/api/rooms/${encodeURIComponent(roomId)}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capability}` },
    body: JSON.stringify(file),
    signal,
  });
  if (response.status === 409) throw new Error('ROOM_FILE_LIMIT');
  if (response.status === 413) throw new Error('FILE_TOO_LARGE');
  if (!response.ok) throw new Error('FILE_UPLOAD_FAILED');
  return z.object({ file: roomFileSchema }).parse(await response.json()).file;
}

export async function downloadRoomFile(roomId: string, capability: string, fileId: string): Promise<{ file: RoomFile; ciphertext: string; iv: string }> {
  if (!apiBase) throw new Error('Chat backend is not configured');
  const response = await fetch(`${apiBase}/api/rooms/${encodeURIComponent(roomId)}/files/${encodeURIComponent(fileId)}`, {
    cache: 'no-store', headers: { Authorization: `Bearer ${capability}` },
  });
  if (!response.ok) throw new Error('FILE_DOWNLOAD_FAILED');
  return z.object({ file: roomFileSchema, content: z.object({ ciphertext: z.string().min(1), iv: z.string().length(16) }) })
    .transform(result => ({ file: result.file, ...result.content }))
    .parse(await response.json());
}

export function encryptForStorage(message: Message): string {
  return JSON.stringify({ id: message.id, ciphertext: message.ciphertext, iv: message.iv, sender: message.sender, timestamp: message.timestamp });
}
