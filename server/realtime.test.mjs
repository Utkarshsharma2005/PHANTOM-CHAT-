import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID, webcrypto } from 'node:crypto';
import WebSocket from 'ws';

let child;
let port;
const roomId = '4f7a8d92-34be-4c8e-a260-3c87e27a8a11';
let expiresAt;
let capability;
const code = 'ABCD23';
const origin = 'http://localhost:5173';

function reservePort() {
  return new Promise((resolve, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const address = socket.address();
      socket.close(() => resolve(address.port));
    });
  });
}

function waitForMessage(socket, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for WebSocket message')), 3000);
    const onMessage = raw => {
      const parsed = JSON.parse(raw.toString());
      if (!predicate(parsed)) return;
      clearTimeout(timeout);
      socket.off('message', onMessage);
      resolve(parsed);
    };
    socket.on('message', onMessage);
  });
}

function connect(room = roomId, expiry = expiresAt, clientOrigin = origin, roomCapability = capability) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?roomId=${room}&expiresAt=${expiry}`, ['phantom-v1', roomCapability], { headers: { Origin: clientOrigin } });
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

before(async () => {
  port = await reservePort();
  child = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, NODE_ENV: 'development', PORT: String(port), CORS_ORIGINS: origin, MAX_MESSAGES_PER_WINDOW: '150' },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) {
        expiresAt = Date.now() + 60_000;
        const response = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId, name: 'Test room', expiresAt, code }),
        });
        assert.equal(response.status, 201);
        capability = (await response.json()).capability;
        return;
      }
    } catch { /* Wait for listen. */ }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Realtime backend did not start');
});

after(() => { child?.kill('SIGTERM'); });

test('relays only encrypted message envelopes and restores them from history', async () => {
  const sender = await connect();
  const receiver = await connect();
  try {
    const received = waitForMessage(receiver, packet => packet.type === 'message');
    const ack = waitForMessage(sender, packet => packet.type === 'ack');
    const id = '13f8afef-53da-4f5e-a105-891410b74091';
    const timestamp = Date.now();
    const senderName = 'alice';
    const aad = new TextEncoder().encode(`${roomId}:${id}:${senderName}:${timestamp}`);
    const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, new TextEncoder().encode('message from the browser'));
    const message = {
      id,
      ciphertext: Buffer.from(ciphertext).toString('base64'),
      iv: Buffer.from(iv).toString('base64'),
      sender: senderName,
      timestamp,
    };
    sender.send(JSON.stringify({ type: 'send', message }));
    const relayed = (await received).message;
    assert.deepEqual(relayed, message);
    const decrypted = await webcrypto.subtle.decrypt(
      { name: 'AES-GCM', iv: Buffer.from(relayed.iv, 'base64'), additionalData: aad },
      key,
      Buffer.from(relayed.ciphertext, 'base64'),
    );
    assert.equal(new TextDecoder().decode(decrypted), 'message from the browser');
    assert.equal((await ack).id, message.id);
    const historyResponse = await fetch(`http://127.0.0.1:${port}/api/rooms/${roomId}/messages?expiresAt=${expiresAt}`, { headers: { Authorization: `Bearer ${capability}` } });
    assert.equal(historyResponse.status, 200);
    const history = await historyResponse.json();
    assert.equal(history.messages.length, 1);
    assert.equal(history.messages[0].ciphertext, message.ciphertext);
    assert.equal(JSON.stringify(history).includes('plaintext'), false);
    const duplicateRelay = waitForMessage(receiver, packet => packet.type === 'message' && packet.message.id === message.id);
    const duplicateAck = waitForMessage(sender, packet => packet.type === 'ack');
    sender.send(JSON.stringify({ type: 'send', message }));
    assert.deepEqual((await duplicateRelay).message, message);
    assert.equal((await duplicateAck).id, message.id);
    const duplicateHistory = await (await fetch(`http://127.0.0.1:${port}/api/rooms/${roomId}/messages?expiresAt=${expiresAt}`, { headers: { Authorization: `Bearer ${capability}` } })).json();
    assert.equal(duplicateHistory.messages.length, 1);

    const reaction = waitForMessage(receiver, packet => packet.type === 'action' && packet.action?.kind === 'reaction');
    sender.send(JSON.stringify({ type: 'action', action: { kind: 'reaction', messageId: message.id, emoji: '👍' } }));
    assert.equal((await reaction).action.emoji, '👍');
    const pin = waitForMessage(receiver, packet => packet.type === 'action' && packet.action?.kind === 'pin');
    sender.send(JSON.stringify({ type: 'action', action: { kind: 'pin', messageId: message.id } }));
    assert.equal((await pin).action.active, true);

    receiver.close();
    const reconnected = await connect();
    try {
      const readyPromise = waitForMessage(reconnected, packet => packet.type === 'ready');
      const restored = await (await fetch(`http://127.0.0.1:${port}/api/rooms/${roomId}/messages?expiresAt=${expiresAt}`, { headers: { Authorization: `Bearer ${capability}` } })).json();
      assert.equal(restored.messages[0].id, message.id);
      const ready = await readyPromise;
      assert.equal(ready.actions.filter(action => action.active).length, 2);
    } finally { reconnected.close(); }
  } finally { sender.close(); receiver.close(); }
});

test('rejects an untrusted browser origin', async () => {
  await new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?roomId=${roomId}&expiresAt=${expiresAt}`, { headers: { Origin: 'https://attacker.invalid' } });
    socket.once('unexpected-response', (_request, response) => {
      assert.equal(response.statusCode, 403);
      resolve();
    });
    socket.once('open', () => { socket.close(); reject(new Error('Untrusted origin connected')); });
    socket.once('error', () => resolve());
  });
});

test('accepts the alternate localhost port Vite selects in development', async () => {
  const socket = await connect(roomId, expiresAt, 'http://localhost:5174');
  try {
    assert.equal((await waitForMessage(socket, packet => packet.type === 'ready')).type, 'ready');
  } finally { socket.close(); }
});

test('rejects malformed room identifiers', async () => {
  const response = await fetch(`http://127.0.0.1:${port}/api/rooms/nope/messages?expiresAt=${expiresAt}`);
  assert.equal(response.status, 400);
});

test('requires the separate room code to mint a reconnect capability', async () => {
  const joinedRoom = randomUUID();
  const roomExpiry = Date.now() + 30_000;
  const joinCode = 'MNPQ56';
  const created = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId: joinedRoom, name: 'Code protected', expiresAt: roomExpiry, code: joinCode }),
  });
  assert.equal(created.status, 201);
  const createdRoom = await created.json();

  const wrongCode = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresAt: roomExpiry, code: 'AAAAAA' }),
  });
  assert.equal(wrongCode.status, 403);

  const joined = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresAt: roomExpiry, code: joinCode }),
  });
  assert.equal(joined.status, 200);
  const joinedSession = await joined.json();
  assert.equal(joinedSession.room.name, 'Code protected');
  assert.notEqual(joinedSession.capability, createdRoom.capability);

  const guestRename = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/settings`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${joinedSession.capability}` },
    body: JSON.stringify({ name: 'Unauthorized rename' }),
  });
  assert.equal(guestRename.status, 403);
  const hostRename = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/settings`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${createdRoom.capability}` },
    body: JSON.stringify({ name: 'Renamed room' }),
  });
  assert.equal(hostRename.status, 200);
  const rotate = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/rotate-code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${createdRoom.capability}` },
    body: JSON.stringify({ code: 'NEW234' }),
  });
  assert.equal(rotate.status, 200);
  const staleCodeJoin = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresAt: roomExpiry, code: joinCode }),
  });
  assert.equal(staleCodeJoin.status, 403);
  const newCodeJoin = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresAt: roomExpiry, code: 'NEW234' }),
  });
  assert.equal(newCodeJoin.status, 200);

  const deniedHistory = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/messages?expiresAt=${roomExpiry}`);
  assert.equal(deniedHistory.status, 403);
  const allowedHistory = await fetch(`http://127.0.0.1:${port}/api/rooms/${joinedRoom}/messages?expiresAt=${roomExpiry}`, {
    headers: { Authorization: `Bearer ${joinedSession.capability}` },
  });
  assert.equal(allowedHistory.status, 200);
  const joinedSocket = await connect(joinedRoom, roomExpiry, origin, joinedSession.capability);
  try {
    await waitForMessage(joinedSocket, packet => packet.type === 'ready');
    const memberList = waitForMessage(joinedSocket, packet => packet.type === 'members');
    joinedSocket.send(JSON.stringify({ type: 'hello', name: 'Guest One' }));
    assert.equal((await memberList).members[0].name, 'Guest One');
    const joinedEvent = waitForMessage(joinedSocket, packet => packet.type === 'presence' && packet.event === 'joined');
    const another = await connect(joinedRoom, roomExpiry, origin, createdRoom.capability);
    try {
      await waitForMessage(another, packet => packet.type === 'ready');
      another.send(JSON.stringify({ type: 'hello', name: 'Guest Two' }));
      assert.equal((await joinedEvent).member.name, 'Guest Two');
    } finally { another.close(); }
  } finally { joinedSocket.close(); }

  await new Promise((resolve, reject) => {
    const unauthorized = new WebSocket(`ws://127.0.0.1:${port}/ws?roomId=${joinedRoom}&expiresAt=${roomExpiry}`, { headers: { Origin: origin } });
    unauthorized.once('unexpected-response', (_request, response) => {
      assert.equal(response.statusCode, 403);
      resolve();
    });
    unauthorized.once('open', () => { unauthorized.close(); reject(new Error('Socket connected without a capability')); });
    unauthorized.once('error', () => resolve());
  });
});

test('room expiration blocks history access and reconnects', async () => {
  const expiringRoom = '745644b8-e694-4914-86f1-9756ae6318ba';
  const expiresSoon = Date.now() + 1_000;
  const expiringCode = 'ZXCV45';
  const create = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: expiringRoom, name: 'Expires soon', expiresAt: expiresSoon, code: expiringCode }) });
  assert.equal(create.status, 201);
  const expiringCapability = (await create.json()).capability;
  const socket = await connect(expiringRoom, expiresSoon, origin, expiringCapability);
  try {
    assert.equal((await waitForMessage(socket, packet => packet.type === 'ready')).type, 'ready');
    await new Promise(resolve => setTimeout(resolve, 1_050));
    const history = await fetch(`http://127.0.0.1:${port}/api/rooms/${expiringRoom}/messages?expiresAt=${expiresSoon}`, { headers: { Authorization: `Bearer ${expiringCapability}` } });
    assert.equal(history.status, 410);
    await new Promise((resolve, reject) => {
      const expired = new WebSocket(`ws://127.0.0.1:${port}/ws?roomId=${expiringRoom}&expiresAt=${expiresSoon}`, ['phantom-v1', expiringCapability], { headers: { Origin: origin } });
      expired.once('unexpected-response', (_request, response) => {
        assert.equal(response.statusCode, 403);
        resolve();
      });
      expired.once('open', () => { expired.close(); reject(new Error('Expired room reconnected')); });
      expired.once('error', () => resolve());
    });
  } finally { socket.close(); }
});

test('history pagination returns every stored message once', async () => {
  const pagedRoom = '19b08a02-90cb-49ee-bf8e-08eef9b804e2';
  const create = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: pagedRoom, name: 'Paged room', expiresAt, code: 'QWER67' }) });
  assert.equal(create.status, 201);
  const pagedCapability = (await create.json()).capability;
  const socket = await connect(pagedRoom, expiresAt, origin, pagedCapability);
  try {
    await waitForMessage(socket, packet => packet.type === 'ready');
    for (let index = 0; index < 101; index += 1) {
      const message = { id: randomUUID(), ciphertext: `cipher-${index}`, iv: 'iv', sender: 'alice', timestamp: Date.now() };
      const ack = waitForMessage(socket, packet => packet.type === 'ack' && packet.id === message.id);
      socket.send(JSON.stringify({ type: 'send', message }));
      assert.equal((await ack).id, message.id);
    }
    const first = await (await fetch(`http://127.0.0.1:${port}/api/rooms/${pagedRoom}/messages?expiresAt=${expiresAt}`, { headers: { Authorization: `Bearer ${pagedCapability}` } })).json();
    assert.equal(first.messages.length, 100);
    assert.ok(first.nextCursor);
    const query = new URLSearchParams({ expiresAt: String(expiresAt), before: String(first.nextCursor.before), beforeId: first.nextCursor.beforeId });
    const second = await (await fetch(`http://127.0.0.1:${port}/api/rooms/${pagedRoom}/messages?${query}`, { headers: { Authorization: `Bearer ${pagedCapability}` } })).json();
    assert.equal(second.messages.length, 1);
    assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.messages, ...second.messages].map(message => message.id)).size, 101);
  } finally { socket.close(); }
});
