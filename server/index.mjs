import 'dotenv/config';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, createHash, scryptSync, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createClient } from 'redis';
import { z } from 'zod';

const config = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  REDIS_URL: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  MAX_MESSAGE_BYTES: z.coerce.number().int().positive().default(16_384),
  MAX_CONNECTIONS: z.coerce.number().int().positive().default(2000),
  MAX_CONNECTIONS_PER_IP: z.coerce.number().int().positive().default(20),
  MAX_MESSAGES_PER_WINDOW: z.coerce.number().int().positive().default(30),
  MAX_MESSAGES_PER_IP_PER_WINDOW: z.coerce.number().int().positive().default(300),
  TRUST_CF_CONNECTING_IP: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
}).parse(process.env);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ROOM_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ROOM_FILES = 20;
const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const generateJoinCode = () => Array.from(randomBytes(6), byte => JOIN_CODE_ALPHABET[byte & 31]).join('');
if (config.NODE_ENV === 'production' && !config.REDIS_URL) {
  throw new Error('REDIS_URL is required in production for expiring room state');
}

const allowedOrigins = new Set(config.CORS_ORIGINS.split(',').map(value => value.trim()).filter(Boolean));
function originAllowed(origin) {
  if (!origin) return false;
  if (allowedOrigins.has(origin)) return true;
  if (config.NODE_ENV !== 'development') return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  } catch { return false; }
}
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(originAllowed(origin) ? 204 : 403);
  next();
});
app.use(express.json({ limit: '3mb' }));

let redis;
let publisher;
let subscriber;
const localRooms = new Map();
const localRoomData = new Map();
const localRoomActions = new Map();
const localRoomFiles = new Map();
const localRate = new Map();
const instanceId = randomUUID();
const topic = 'phantom:room-message';

if (config.REDIS_URL) {
  redis = createClient({ url: config.REDIS_URL });
  redis.on('error', error => console.error('redis_error', { name: error.name }));
  await redis.connect();
  publisher = redis.duplicate();
  subscriber = redis.duplicate();
  await Promise.all([publisher.connect(), subscriber.connect()]);
  await subscriber.subscribe(topic, raw => {
    try {
      const event = JSON.parse(raw);
      void redis.del(`phantom:history:${event.roomId}`).catch(() => {});
      if (event.instanceId !== instanceId) broadcastLocal(event.roomId, event.packet, undefined, event.eventType ?? 'message');
    } catch { /* Ignore malformed internal events. */ }
  });
}

function validRoomId(value) {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
}

const roomKey = roomId => `phantom:room:${roomId}`;
const messagesKey = roomId => `phantom:room:${roomId}:messages`;
const tokenDigest = token => createHash('sha256').update(token).digest('hex');
const codeDigest = (code, salt) => scryptSync(code, salt, 32, { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

async function getRoom(roomId) {
  if (redis) {
    const value = await redis.get(roomKey(roomId));
    return value ? JSON.parse(value) : null;
  }
  const value = localRoomData.get(roomId);
  return value && value.expiresAt > Date.now() ? value : null;
}

async function saveRoom(room, capability) {
  const ttl = Math.max(1, Math.ceil((room.expiresAt - Date.now()) / 1000));
  if (redis) {
    const result = await redis.eval(
      "if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end; redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3]); redis.call('SADD', KEYS[2], ARGV[2]); redis.call('EXPIRE', KEYS[2], ARGV[3]); redis.call('SADD', KEYS[3], ARGV[2]); redis.call('EXPIRE', KEYS[3], ARGV[3]); return 1",
      { keys: [roomKey(room.roomId), `${roomKey(room.roomId)}:capabilities`, `${roomKey(room.roomId)}:admins`], arguments: [JSON.stringify(room), tokenDigest(capability), String(ttl)] },
    );
    return Number(result) === 1;
  }
  if (localRoomData.has(room.roomId)) return false;
  localRoomData.set(room.roomId, { ...room, capabilities: new Set([tokenDigest(capability)]), admins: new Set([tokenDigest(capability)]) });
  return true;
}

async function addCapability(roomId, capability, expiresAt) {
  const digest = tokenDigest(capability);
  if (redis) {
    const key = `${roomKey(roomId)}:capabilities`;
    await redis.sAdd(key, digest);
    await redis.expire(key, Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000)));
    return;
  }
  const room = localRoomData.get(roomId);
  room?.capabilities.add(digest);
}

async function hasCapability(roomId, capability) {
  if (!capability || capability.length !== 64) return false;
  const digest = tokenDigest(capability);
  if (redis) return await redis.sIsMember(`${roomKey(roomId)}:capabilities`, digest);
  const room = localRoomData.get(roomId);
  return Boolean(room?.capabilities.has(digest));
}

async function hasAdminCapability(roomId, capability) {
  if (!capability || capability.length !== 64) return false;
  const digest = tokenDigest(capability);
  if (redis) return redis.sIsMember(`${roomKey(roomId)}:admins`, digest);
  return Boolean(localRoomData.get(roomId)?.admins.has(digest));
}

async function getRoomActions(roomId) {
  if (redis) {
    const values = await redis.hGetAll(`${roomKey(roomId)}:actions`);
    return Object.values(values).map(value => JSON.parse(value)).filter(action => action.active).slice(-500);
  }
  return [...(localRoomActions.get(roomId)?.values() ?? [])].filter(action => action.active).slice(-500);
}

async function getRoomFiles(roomId) {
  if (redis) {
    const values = await redis.hGetAll(`${roomKey(roomId)}:files:meta`);
    return Object.values(values).map(value => JSON.parse(value)).sort((a, b) => a.timestamp - b.timestamp);
  }
  return [...(localRoomFiles.get(roomId)?.values() ?? [])]
    .map(({ ciphertext, iv, ...metadata }) => metadata)
    .sort((a, b) => a.timestamp - b.timestamp);
}

async function saveRoomFile(roomId, file, expiresAt) {
  if (redis) {
    const metadataKey = `${roomKey(roomId)}:files:meta`;
    const contentKey = `${roomKey(roomId)}:files:data`;
    const ttl = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
    const result = await redis.eval(
      "if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 2 end; if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end; local total = 0; for _, raw in ipairs(redis.call('HVALS', KEYS[1])) do local item = cjson.decode(raw); total = total + item.size end; if total + tonumber(ARGV[3]) > tonumber(ARGV[4]) then return 0 end; redis.call('HSET', KEYS[1], ARGV[1], ARGV[5]); redis.call('HSET', KEYS[2], ARGV[1], ARGV[6]); redis.call('EXPIRE', KEYS[1], ARGV[7]); redis.call('EXPIRE', KEYS[2], ARGV[7]); return 1",
      { keys: [metadataKey, contentKey], arguments: [file.id, String(MAX_ROOM_FILES), String(file.size), String(MAX_ROOM_FILE_BYTES), JSON.stringify({ id: file.id, name: file.name, mimeType: file.mimeType, size: file.size, sender: file.sender, timestamp: file.timestamp }), JSON.stringify({ ciphertext: file.ciphertext, iv: file.iv }), String(ttl)] },
    );
    return Number(result);
  }
  const roomFiles = localRoomFiles.get(roomId) ?? new Map();
  const existing = roomFiles.get(file.id);
  if (existing) return 2;
  const total = [...roomFiles.values()].reduce((sum, item) => sum + item.size, 0);
  if (roomFiles.size >= MAX_ROOM_FILES || total + file.size > MAX_ROOM_FILE_BYTES) return 0;
  roomFiles.set(file.id, file);
  localRoomFiles.set(roomId, roomFiles);
  return 1;
}

async function toggleRoomAction(roomId, action, actor, expiresAt) {
  const key = action.kind === 'pin'
    ? `pin:${action.messageId}`
    : `reaction:${action.messageId}:${action.emoji}:${actor}`;
  if (redis) {
    const storeKey = `${roomKey(roomId)}:actions`;
    const ttl = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
    const value = await redis.eval(
      "local old = redis.call('HGET', KEYS[1], ARGV[1]); local active = true; if old then local decoded = cjson.decode(old); active = not decoded.active end; local result = { kind = ARGV[2], messageId = ARGV[3], actor = ARGV[4], active = active, updatedAt = tonumber(ARGV[6]) }; if ARGV[5] ~= '' then result.emoji = ARGV[5] end; local encoded = cjson.encode(result); redis.call('HSET', KEYS[1], ARGV[1], encoded); redis.call('EXPIRE', KEYS[1], ARGV[7]); return encoded",
      { keys: [storeKey], arguments: [key, action.kind, action.messageId, actor, action.emoji ?? '', String(Date.now()), String(ttl)] },
    );
    return JSON.parse(value);
  }
  const items = localRoomActions.get(roomId) ?? new Map();
  const existing = items.get(key);
  const updated = { ...action, actor, active: !existing?.active, updatedAt: Date.now() };
  items.set(key, updated);
  localRoomActions.set(roomId, items);
  return updated;
}

async function messageExists(roomId, messageId) {
  if (redis) return redis.hExists(`${messagesKey(roomId)}:items`, messageId);
  return (localRooms.get(roomId) ?? []).some(message => message.id === messageId);
}

async function currentParticipants(roomId) {
  if (redis) {
    const presenceKey = `${roomKey(roomId)}:presence`;
    const rows = await redis.hGetAll(presenceKey);
    const cutoff = Date.now() - 65_000;
    const participants = [];
    const staleIds = [];
    for (const [id, value] of Object.entries(rows)) {
      try {
        const member = JSON.parse(value);
        if (Number.isFinite(member.lastSeen) && member.lastSeen >= cutoff) participants.push(member);
        else staleIds.push(id);
      } catch { staleIds.push(id); }
    }
    if (staleIds.length) await redis.hDel(presenceKey, staleIds);
    return participants;
  }
  return [...peers.values()].filter(peer => peer.roomId === roomId && peer.name).map(peer => ({ id: peer.peerId, name: peer.name, lastSeen: Date.now() }));
}

async function publishPresence(roomId, packet, except) {
  broadcastLocal(roomId, packet, except, 'presence');
  if (publisher) await publisher.publish(topic, JSON.stringify({ instanceId, roomId, packet, eventType: 'presence' }));
}

function codesMatch(candidate, expected, salt) {
  const candidateHash = codeDigest(candidate, salt);
  return candidateHash.length === expected.length && timingSafeEqual(candidateHash, expected);
}

function messageEnvelope(message) {
  return {
    id: message.messageId ?? message.id,
    ciphertext: message.ciphertext,
    iv: message.iv,
    sender: message.sender,
    timestamp: message.timestamp,
    ...(message.replyTo ? { replyTo: message.replyTo } : {}),
  };
}

function clientIp(request) {
  const cloudflareIp = request.headers['cf-connecting-ip'];
  if (config.TRUST_CF_CONNECTING_IP && typeof cloudflareIp === 'string' && isIP(cloudflareIp)) {
    return cloudflareIp;
  }
  return request.socket.remoteAddress || 'unknown';
}

async function getRoomExpiry(roomId, requestedExpiry) {
  const room = await getRoom(roomId);
  return room && room.expiresAt === requestedExpiry && room.expiresAt > Date.now() ? room.expiresAt : null;
}

async function rateAllowed(key, limit = config.MAX_MESSAGES_PER_WINDOW) {
  if (redis) {
    const count = await redis.eval(
      "local value = redis.call('INCR', KEYS[1]); if value == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return value",
      { keys: [key], arguments: ['10'] },
    );
    return Number(count) <= limit;
  }
  const now = Date.now();
  const current = localRate.get(key);
  if (!current || current.until < now) {
    if (localRate.size >= 10_000) {
      for (const [existingKey, entry] of localRate) if (entry.until < now) localRate.delete(existingKey);
      if (localRate.size >= 10_000) return false;
    }
    localRate.set(key, { count: 1, until: now + 10_000 });
    return true;
  }
  current.count += 1;
  return current.count <= limit;
}

app.get('/healthz', async (_req, res) => {
  try {
    if (config.NODE_ENV === 'production' && !redis) throw new Error('redis unavailable');
    if (redis && !(await redis.ping())) throw new Error('redis unavailable');
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'degraded' });
  }
});

app.post('/api/rooms', async (req, res) => {
  let allowed;
  try { allowed = await rateAllowed(`phantom:create:${clientIp(req)}`, 5); }
  catch { return res.status(503).json({ error: 'rate_limit_unavailable' }); }
  if (!allowed) {
    res.set('Retry-After', '10');
    return res.status(429).json({ error: 'room_create_rate_limited' });
  }
  const parsed = z.object({
    roomId: z.string().uuid(),
    name: z.string().trim().min(1).max(48).regex(/^[\p{L}\p{N} _.-]+$/u),
    expiresAt: z.number().int().positive(),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_room' });
  const { roomId, name, expiresAt } = parsed.data;
  if (expiresAt <= Date.now() || expiresAt > Date.now() + 60 * 60 * 1000) return res.status(400).json({ error: 'invalid_expiry' });
  const code = generateJoinCode();
  const capability = randomBytes(32).toString('hex');
  const room = { roomId, name, expiresAt, codeHash: codeDigest(code, roomId).toString('hex'), createdAt: Date.now() };
  try {
    if (!(await saveRoom(room, capability))) return res.status(409).json({ error: 'room_exists' });
    return res.status(201).set('Cache-Control', 'no-store').json({ capability, isHost: true, code, room: { roomId, name, expiresAt } });
  } catch {
    return res.status(503).json({ error: 'room_unavailable' });
  }
});

app.post('/api/rooms/:roomId/join', async (req, res) => {
  const { roomId } = req.params;
  if (!validRoomId(roomId)) return res.status(400).json({ error: 'invalid_room' });
  let allowed;
  try { allowed = await rateAllowed(`phantom:join:${roomId}:${clientIp(req)}`, 5); }
  catch { return res.status(503).json({ error: 'rate_limit_unavailable' }); }
  if (!allowed) {
    res.set('Retry-After', '10');
    return res.status(429).json({ error: 'join_rate_limited' });
  }
  try { allowed = await rateAllowed(`phantom:join-room:${roomId}`, 20); }
  catch { return res.status(503).json({ error: 'rate_limit_unavailable' }); }
  if (!allowed) {
    res.set('Retry-After', '10');
    return res.status(429).json({ error: 'join_rate_limited' });
  }
  const parsed = z.object({ expiresAt: z.number().int().positive(), code: z.string().regex(/^[A-Z0-9]{6}$/) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_join' });
  try {
    const room = await getRoom(roomId);
    if (!room || room.expiresAt !== parsed.data.expiresAt || room.expiresAt <= Date.now()) return res.status(410).json({ error: 'room_expired' });
    if (!codesMatch(parsed.data.code, Buffer.from(room.codeHash, 'hex'), roomId)) return res.status(403).json({ error: 'invalid_code' });
    const capability = randomBytes(32).toString('hex');
    await addCapability(roomId, capability, room.expiresAt);
    return res.set('Cache-Control', 'no-store').json({ capability, isHost: false, room: { roomId, name: room.name, expiresAt: room.expiresAt } });
  } catch {
    return res.status(503).json({ error: 'room_unavailable' });
  }
});

app.patch('/api/rooms/:roomId/settings', async (req, res) => {
  const { roomId } = req.params;
  if (!validRoomId(roomId)) return res.status(400).json({ error: 'invalid_room' });
  const parsed = z.object({ name: z.string().trim().min(1).max(48).regex(/^[\p{L}\p{N} _.-]+$/u) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_settings' });
  const capability = req.get('authorization')?.replace(/^Bearer /i, '') ?? '';
  try {
    const room = await getRoom(roomId);
    if (!room || room.expiresAt <= Date.now()) return res.status(410).json({ error: 'room_expired' });
    if (!(await hasAdminCapability(roomId, capability))) return res.status(403).json({ error: 'host_required' });
    room.name = parsed.data.name;
    if (redis) await redis.set(roomKey(roomId), JSON.stringify(room), { EX: Math.max(1, Math.ceil((room.expiresAt - Date.now()) / 1000)) });
    else localRoomData.set(roomId, room);
    const event = { name: room.name };
    broadcastLocal(roomId, event, undefined, 'room');
    if (publisher) await publisher.publish(topic, JSON.stringify({ instanceId, roomId, packet: event, eventType: 'room' }));
    return res.set('Cache-Control', 'no-store').json({ room: { roomId, name: room.name, expiresAt: room.expiresAt } });
  } catch {
    return res.status(503).json({ error: 'room_unavailable' });
  }
});

app.post('/api/rooms/:roomId/rotate-code', async (req, res) => {
  const { roomId } = req.params;
  if (!validRoomId(roomId)) return res.status(400).json({ error: 'invalid_room' });
  const parsed = z.object({ code: z.string().regex(/^[A-Z0-9]{6}$/) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_code' });
  const capability = req.get('authorization')?.replace(/^Bearer /i, '') ?? '';
  try {
    const room = await getRoom(roomId);
    if (!room || room.expiresAt <= Date.now()) return res.status(410).json({ error: 'room_expired' });
    if (!(await hasAdminCapability(roomId, capability))) return res.status(403).json({ error: 'host_required' });
    room.codeHash = codeDigest(parsed.data.code, roomId).toString('hex');
    if (redis) await redis.set(roomKey(roomId), JSON.stringify(room), { EX: Math.max(1, Math.ceil((room.expiresAt - Date.now()) / 1000)) });
    else localRoomData.set(roomId, room);
    return res.set('Cache-Control', 'no-store').json({ ok: true });
  } catch {
    return res.status(503).json({ error: 'room_unavailable' });
  }
});

app.post('/api/rooms/:roomId/files', async (req, res) => {
  const { roomId } = req.params;
  if (!validRoomId(roomId)) return res.status(400).json({ error: 'invalid_room' });
  const parsed = z.object({
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(120).refine(name => !/[\\/\u0000-\u001f\u007f]/u.test(name)),
    mimeType: z.string().max(127).regex(/^[\w.+-]+\/[\w.+-]+$/u),
    size: z.number().int().positive().max(MAX_FILE_BYTES),
    sender: z.string().trim().min(1).max(32).regex(/^[\p{L}\p{N} _.-]+$/u),
    timestamp: z.number().int().positive().max(Date.now() + 60_000),
    ciphertext: z.string().min(1).max(2_800_000).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u),
    iv: z.string().length(16),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_file' });
  if (Buffer.from(parsed.data.ciphertext, 'base64').byteLength !== parsed.data.size + 16
      || Buffer.from(parsed.data.iv, 'base64').byteLength !== 12) return res.status(400).json({ error: 'invalid_file' });
  const capability = req.get('authorization')?.replace(/^Bearer /i, '') ?? '';
  let room;
  try {
    room = await getRoom(roomId);
    if (!room || room.expiresAt <= Date.now()) return res.status(410).json({ error: 'room_expired' });
    if (!(await hasCapability(roomId, capability))) return res.status(403).json({ error: 'room_access_denied' });
    const allowed = await rateAllowed(`phantom:file:${roomId}:${clientIp(req)}`, 5);
    if (!allowed) {
      res.set('Retry-After', '10');
      return res.status(429).json({ error: 'file_rate_limited' });
    }
    const result = await saveRoomFile(roomId, parsed.data, room.expiresAt);
    if (result === 0) return res.status(409).json({ error: 'room_file_limit' });
    const metadata = result === 2
      ? (await getRoomFiles(roomId)).find(file => file.id === parsed.data.id)
      : (({ ciphertext, iv, ...file }) => file)(parsed.data);
    if (!metadata) return res.status(503).json({ error: 'file_unavailable' });
    if (result === 1) {
      broadcastLocal(roomId, metadata, undefined, 'file');
      if (publisher) await publisher.publish(topic, JSON.stringify({ instanceId, roomId, packet: metadata, eventType: 'file' }));
    }
    return res.status(result === 2 ? 200 : 201).set('Cache-Control', 'no-store').json({ file: metadata });
  } catch {
    return res.status(503).json({ error: 'file_unavailable' });
  }
});

app.get('/api/rooms/:roomId/files', async (req, res) => {
  const { roomId } = req.params;
  if (!validRoomId(roomId)) return res.status(400).json({ error: 'invalid_room' });
  const capability = req.get('authorization')?.replace(/^Bearer /i, '') ?? '';
  try {
    const room = await getRoom(roomId);
    if (!room || room.expiresAt <= Date.now()) return res.status(410).json({ error: 'room_expired' });
    if (!(await hasCapability(roomId, capability))) return res.status(403).json({ error: 'room_access_denied' });
    return res.set('Cache-Control', 'no-store').json({ files: await getRoomFiles(roomId) });
  } catch {
    return res.status(503).json({ error: 'files_unavailable' });
  }
});

app.get('/api/rooms/:roomId/files/:fileId', async (req, res) => {
  const { roomId, fileId } = req.params;
  if (!validRoomId(roomId) || !z.string().uuid().safeParse(fileId).success) return res.status(400).json({ error: 'invalid_file' });
  const capability = req.get('authorization')?.replace(/^Bearer /i, '') ?? '';
  try {
    const room = await getRoom(roomId);
    if (!room || room.expiresAt <= Date.now()) return res.status(410).json({ error: 'room_expired' });
    if (!(await hasCapability(roomId, capability))) return res.status(403).json({ error: 'room_access_denied' });
    let data;
    if (redis) {
      const [metadata, content] = await Promise.all([
        redis.hGet(`${roomKey(roomId)}:files:meta`, fileId),
        redis.hGet(`${roomKey(roomId)}:files:data`, fileId),
      ]);
      if (!metadata || !content) return res.status(404).json({ error: 'file_not_found' });
      data = { file: JSON.parse(metadata), content: JSON.parse(content) };
    } else {
      const saved = localRoomFiles.get(roomId)?.get(fileId);
      if (!saved) return res.status(404).json({ error: 'file_not_found' });
      const { ciphertext, iv, ...file } = saved;
      data = { file, content: { ciphertext, iv } };
    }
    return res.set('Cache-Control', 'no-store').json(data);
  } catch {
    return res.status(503).json({ error: 'file_unavailable' });
  }
});

app.get('/api/rooms/:roomId/messages', async (req, res) => {
  const { roomId } = req.params;
  if (!validRoomId(roomId)) return res.status(400).json({ error: 'invalid_room' });
  let allowed;
  try { allowed = await rateAllowed(`phantom:http:${clientIp(req)}`); }
  catch { return res.status(503).json({ error: 'rate_limit_unavailable' }); }
  if (!allowed) {
    res.set('Retry-After', '10');
    return res.status(429).json({ error: 'rate_limited' });
  }
  const requestedExpiry = Number(req.query.expiresAt);
  try {
    const capability = req.get('authorization')?.replace(/^Bearer /i, '') ?? '';
    const expiry = await getRoomExpiry(roomId, requestedExpiry);
    if (!expiry) return res.status(410).json({ error: 'room_expired' });
    if (!(await hasCapability(roomId, capability))) return res.status(403).json({ error: 'room_access_denied' });
  } catch { return res.status(503).json({ error: 'room_unavailable' }); }
  const before = Number(req.query.before ?? Date.now() + 1);
  const beforeId = String(req.query.beforeId ?? '\uffff');
  if (!Number.isFinite(before) || beforeId.length > 64) return res.status(400).json({ error: 'invalid_cursor' });
  try {
    let docs;
    if (redis) {
      const ids = await redis.zRangeByScore(messagesKey(roomId), '-inf', before, { REV: true, LIMIT: { offset: 0, count: 101 } });
      const rawMessages = await redis.hmGet(`${messagesKey(roomId)}:items`, ids);
      docs = rawMessages.filter(Boolean).map(value => JSON.parse(value)).filter(item =>
        item.timestamp < before || (item.timestamp === before && item.id < beforeId)).slice(0, 100);
    } else {
      docs = (localRooms.get(roomId) ?? [])
        .filter(item => item.timestamp < before || (item.timestamp === before && item.id < beforeId))
        .sort((left, right) => right.timestamp - left.timestamp || right.id.localeCompare(left.id))
        .slice(0, 100);
    }
    const chronological = [...docs].reverse();
    const oldest = chronological[0];
    const result = {
      messages: chronological,
      nextCursor: docs.length === 100 && oldest
        ? { before: oldest.timestamp, beforeId: oldest.id }
        : null,
    };
    res.set('Cache-Control', 'no-store').json(result);
  } catch {
    res.status(503).json({ error: 'history_unavailable' });
  }
});
app.use((_error, _req, res, _next) => res.status(400).json({ error: 'invalid_request' }));

const server = createServer(app);
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: config.MAX_MESSAGE_BYTES + 2048,
  perMessageDeflate: false,
  handleProtocols: protocols => protocols.has('phantom-v1') ? 'phantom-v1' : false,
});
const peers = new Map();
const connectionsByIp = new Map();
const pendingConnectionsByIp = new Map();
let pendingConnections = 0;
const MAX_PENDING_FRAMES_PER_SOCKET = 16;
const MAX_SOCKET_BUFFER_BYTES = 1_048_576;

function sendFrame(socket, frame) {
  if (socket.readyState !== WebSocket.OPEN) return false;
  if (socket.bufferedAmount > MAX_SOCKET_BUFFER_BYTES) {
    socket.close(1013, 'slow consumer');
    return false;
  }
  try {
    socket.send(JSON.stringify(frame), error => {
      if (error) socket.terminate();
    });
    return true;
  } catch {
    socket.terminate();
    return false;
  }
}

function broadcastLocal(roomId, packet, except, eventType = 'message') {
  for (const [socket, meta] of peers) {
    if (meta.roomId === roomId && socket !== except && socket.readyState === WebSocket.OPEN) {
      const frame = eventType === 'message'
        ? { type: 'message', message: packet }
        : eventType === 'action'
          ? { type: 'action', action: packet }
          : { type: eventType, ...packet };
      sendFrame(socket, frame);
    }
  }
}

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const origin = request.headers.origin;
  const requestedExpiry = Number(url.searchParams.get('expiresAt'));
  const offeredProtocols = (request.headers['sec-websocket-protocol'] ?? '').split(',').map(value => value.trim());
  const capability = offeredProtocols.find(value => /^[a-f0-9]{64}$/i.test(value));
  const peerIp = clientIp(request);
  const currentIpConnections = connectionsByIp.get(peerIp) ?? 0;
  const pendingIpConnections = pendingConnectionsByIp.get(peerIp) ?? 0;
  if (url.pathname !== '/ws' || !validRoomId(url.searchParams.get('roomId')) || !Number.isSafeInteger(requestedExpiry)
      || requestedExpiry <= Date.now() || requestedExpiry > Date.now() + 24 * 60 * 60 * 1000 || !originAllowed(origin)
      || !capability || !offeredProtocols.includes('phantom-v1')
      || peers.size + pendingConnections >= config.MAX_CONNECTIONS
      || currentIpConnections + pendingIpConnections >= config.MAX_CONNECTIONS_PER_IP) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  pendingConnections += 1;
  pendingConnectionsByIp.set(peerIp, pendingIpConnections + 1);
  let reservationReleased = false;
  const releaseReservation = () => {
    if (reservationReleased) return;
    reservationReleased = true;
    pendingConnections -= 1;
    const count = (pendingConnectionsByIp.get(peerIp) ?? 1) - 1;
    if (count <= 0) pendingConnectionsByIp.delete(peerIp);
    else pendingConnectionsByIp.set(peerIp, count);
  };
  let upgraded = false;
  socket.once('close', () => { if (!upgraded) releaseReservation(); });
  wss.handleUpgrade(request, socket, head, ws => {
    upgraded = true;
    wss.emit('connection', ws, request, url.searchParams.get('roomId'), peerIp, requestedExpiry, capability, releaseReservation);
  });
});

wss.on('connection', async (ws, _request, roomId, peerIp, requestedExpiry, capability, releaseReservation) => {
  let admissionSettled = false;
  const finishAdmission = () => {
    if (admissionSettled) return;
    admissionSettled = true;
    clearTimeout(admissionTimeout);
    releaseReservation();
  };
  const admissionTimeout = setTimeout(() => {
    finishAdmission();
    ws.close(1013, 'connection authorization timed out');
  }, 10_000);
  admissionTimeout.unref();
  ws.once('close', finishAdmission);
  let roomExpiry;
  try {
    roomExpiry = await getRoomExpiry(roomId, requestedExpiry);
    if (roomExpiry && !(await hasCapability(roomId, capability))) roomExpiry = null;
  }
  catch { finishAdmission(); ws.close(1011, 'room unavailable'); return; }
  if (!roomExpiry) { finishAdmission(); ws.close(1008, 'room expired'); return; }
  let actions;
  let files;
  try { [actions, files] = await Promise.all([getRoomActions(roomId), getRoomFiles(roomId)]); }
  catch { finishAdmission(); ws.close(1011, 'room unavailable'); return; }
  if (ws.readyState !== WebSocket.OPEN) { finishAdmission(); return; }
  const peer = { roomId, alive: true, ip: peerIp, roomExpiry, peerId: randomUUID(), name: '' };
  connectionsByIp.set(peerIp, (connectionsByIp.get(peerIp) ?? 0) + 1);
  peers.set(ws, peer);
  finishAdmission();
  sendFrame(ws, { type: 'ready', actions, files });
  ws.on('pong', () => { peer.alive = true; });
  let pendingFrames = 0;
  let messageQueue = Promise.resolve();
  const processFrame = async raw => {
    try {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (raw.length > config.MAX_MESSAGE_BYTES) return ws.close(1009, 'message too large');
      const frame = JSON.parse(raw.toString());
      if (frame?.type === 'hello') {
        if (peer.name) return sendFrame(ws, { type: 'error', code: 'presence_already_set' });
        const hello = z.object({ type: z.literal('hello'), name: z.string().trim().min(1).max(32).regex(/^[\p{L}\p{N} _.-]+$/u) }).strict().safeParse(frame);
        if (!hello.success) return sendFrame(ws, { type: 'error', code: 'invalid_presence' });
        peer.name = hello.data.name;
        const member = { id: peer.peerId, name: peer.name, lastSeen: Date.now() };
        if (redis) {
          const presenceKey = `${roomKey(roomId)}:presence`;
          await redis.hSet(presenceKey, peer.peerId, JSON.stringify(member));
          await redis.expire(presenceKey, Math.max(1, Math.ceil((roomExpiry - Date.now()) / 1000)));
        }
        const participants = await currentParticipants(roomId);
        sendFrame(ws, { type: 'members', members: participants });
        try { await publishPresence(roomId, { event: 'joined', member }, ws); }
        catch (error) {
          console.error('presence_fanout_failed', { name: error?.name ?? 'Error' });
          sendFrame(ws, { type: 'error', code: 'fanout_unavailable' });
          ws.close(1011, 'presence fanout unavailable');
        }
        return;
      }
      if (frame?.type === 'action') {
        const parsedAction = z.object({
          type: z.literal('action'),
          action: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('reaction'), messageId: z.string().uuid(), emoji: z.string().min(1).max(8) }).strict(),
            z.object({ kind: z.literal('pin'), messageId: z.string().uuid() }).strict(),
          ]),
        }).strict().safeParse(frame);
        if (!parsedAction.success) return sendFrame(ws, { type: 'error', code: 'invalid_action' });
        if (Date.now() >= roomExpiry) return ws.close(1008, 'room expired');
        if (!(await messageExists(roomId, parsedAction.data.action.messageId))) return sendFrame(ws, { type: 'error', code: 'message_not_found' });
        let allowed;
        try { allowed = await rateAllowed(`phantom:action:${roomId}:${tokenDigest(capability)}`, 30); }
        catch { return sendFrame(ws, { type: 'error', code: 'rate_limit_unavailable' }); }
        if (!allowed) return sendFrame(ws, { type: 'error', code: 'rate_limited' });
        const action = await toggleRoomAction(roomId, parsedAction.data.action, tokenDigest(capability), roomExpiry);
        broadcastLocal(roomId, action, ws, 'action');
        if (publisher) {
          try { await publisher.publish(topic, JSON.stringify({ instanceId, roomId, packet: action, eventType: 'action' })); }
          catch (error) {
            console.error('action_fanout_failed', { name: error?.name ?? 'Error' });
            sendFrame(ws, { type: 'error', code: 'fanout_unavailable' });
            ws.close(1011, 'action fanout unavailable');
            return;
          }
        }
        sendFrame(ws, { type: 'action', action });
        return;
      }
      const parsed = z.object({
        type: z.literal('send'),
        message: z.object({
          id: z.string().uuid(),
          ciphertext: z.string().min(1).max(config.MAX_MESSAGE_BYTES * 2),
          iv: z.string().min(1).max(64),
          sender: z.string().trim().min(1).max(32).regex(/^[\p{L}\p{N} _.-]+$/u),
          timestamp: z.number().int().positive().max(Date.now() + 60_000),
          replyTo: z.string().uuid().optional(),
        }).strict(),
      }).strict().safeParse(JSON.parse(raw.toString()));
      if (!parsed.success) return sendFrame(ws, { type: 'error', code: 'invalid_message' });
      if (Date.now() >= roomExpiry) return ws.close(1008, 'room expired');
      if (parsed.data.message.replyTo && !(await messageExists(roomId, parsed.data.message.replyTo))) {
        return sendFrame(ws, { type: 'error', code: 'reply_target_not_found' });
      }
      let allowed;
      try {
        allowed = await rateAllowed(`phantom:rate:${roomId}:${tokenDigest(capability)}`);
        if (allowed) allowed = await rateAllowed(`phantom:rate-ip:${roomId}:${peer.ip}`, config.MAX_MESSAGES_PER_IP_PER_WINDOW);
      }
      catch {
        sendFrame(ws, { type: 'error', code: 'rate_limit_unavailable' });
        return;
      }
      if (!allowed) {
        return sendFrame(ws, { type: 'error', code: 'rate_limited', id: parsed.data.message.id, retryAfterMs: 10_000 });
      }
      const message = parsed.data.message;
      let packet = messageEnvelope(message);
      try {
        if (redis) {
          const key = messagesKey(roomId);
          const itemsKey = `${key}:items`;
          const ttl = Math.max(1, Math.ceil((roomExpiry - Date.now()) / 1000));
          const stored = await redis.eval(
            "local existing = redis.call('HGET', KEYS[1], ARGV[1]); if existing then return existing end; redis.call('HSET', KEYS[1], ARGV[1], ARGV[2]); redis.call('ZADD', KEYS[2], ARGV[3], ARGV[1]); redis.call('EXPIRE', KEYS[1], ARGV[4]); redis.call('EXPIRE', KEYS[2], ARGV[4]); return ARGV[2]",
            { keys: [itemsKey, key], arguments: [message.id, JSON.stringify(message), String(message.timestamp), String(ttl)] },
          );
          packet = messageEnvelope(JSON.parse(stored));
        } else {
          const room = localRooms.get(roomId) ?? [];
          const existing = room.find(item => item.id === message.id);
          if (existing) packet = messageEnvelope(existing);
          else room.push(message);
          localRooms.set(roomId, room.slice(-1000));
        }
      } catch {
        return sendFrame(ws, { type: 'error', code: 'message_not_saved' });
      }
      broadcastLocal(roomId, packet, ws);
      if (publisher) {
        try { await publisher.publish(topic, JSON.stringify({ instanceId, roomId, packet })); }
        catch (error) {
          console.error('redis_publish_failed', { name: error?.name ?? 'Error' });
          sendFrame(ws, { type: 'error', code: 'fanout_unavailable', id: packet.id });
          ws.close(1011, 'message fanout unavailable');
          return;
        }
      }
      sendFrame(ws, { type: 'ack', id: packet.id });
    } catch {
      sendFrame(ws, { type: 'error', code: 'invalid_payload' });
    }
  };
  ws.on('message', (raw, isBinary) => {
    if (isBinary) { ws.close(1003, 'text frames required'); return; }
    if (pendingFrames >= MAX_PENDING_FRAMES_PER_SOCKET) {
      ws.close(1013, 'too many pending frames');
      return;
    }
    pendingFrames += 1;
    messageQueue = messageQueue.then(() => processFrame(raw)).finally(() => { pendingFrames -= 1; });
  });
  const removePeer = () => {
    if (!peers.delete(ws)) return;
    if (peer.name) {
      const member = { id: peer.peerId, name: peer.name, lastSeen: Date.now() };
      void (async () => {
        if (redis) await redis.hDel(`${roomKey(roomId)}:presence`, peer.peerId);
        await publishPresence(roomId, { event: 'left', member });
      })().catch(() => {});
    }
    const count = (connectionsByIp.get(peerIp) ?? 1) - 1;
    if (count <= 0) connectionsByIp.delete(peerIp);
    else connectionsByIp.set(peerIp, count);
  };
  ws.on('close', removePeer);
  ws.on('error', removePeer);
});

const heartbeat = setInterval(() => {
  for (const [ws, peer] of peers) {
    if (!peer.alive) { ws.terminate(); continue; }
    peer.alive = false;
    ws.ping();
    if (redis && peer.name) {
      const member = { id: peer.peerId, name: peer.name, lastSeen: Date.now() };
      void redis.hSet(`${roomKey(peer.roomId)}:presence`, peer.peerId, JSON.stringify(member)).catch(() => {});
    }
  }
}, 30_000);
const expirySweep = setInterval(() => {
  const now = Date.now();
  for (const [ws, peer] of peers) if (peer.roomExpiry <= now) ws.close(1008, 'room expired');
}, 1_000);
const localCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of localRate) if (value.until < now) localRate.delete(key);
  for (const [roomId, room] of localRoomData) if (room.expiresAt <= now) {
    localRoomData.delete(roomId);
    localRooms.delete(roomId);
    localRoomActions.delete(roomId);
    localRoomFiles.delete(roomId);
  }
  while (localRooms.size > 2_000) {
    const oldestRoomId = localRooms.keys().next().value;
    if (!oldestRoomId) break;
    localRooms.delete(oldestRoomId);
  }
}, 60_000);

server.listen(config.PORT, '0.0.0.0', () => console.log('server_listening', { port: config.PORT }));

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(heartbeat);
  clearInterval(expirySweep);
  clearInterval(localCleanup);
  for (const ws of wss.clients) ws.close(1001, 'server shutdown');
  server.close(async () => {
    await Promise.allSettled([redis?.quit(), publisher?.quit(), subscriber?.quit()]);
    process.exit(0);
  });
  const shutdownTimeout = setTimeout(() => process.exit(1), 10_000);
  shutdownTimeout.unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
