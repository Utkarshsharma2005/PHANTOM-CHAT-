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
let code;
const origin = 'http://localhost:5173';
const queuedPackets = new WeakMap();
const packetWaiters = new WeakMap();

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
    const queued = queuedPackets.get(socket) ?? [];
    const queuedIndex = queued.findIndex(predicate);
    if (queuedIndex !== -1) {
      const [packet] = queued.splice(queuedIndex, 1);
      resolve(packet);
      return;
    }
    const waiter = {
      predicate,
      resolve: packet => { clearTimeout(timeout); resolve(packet); },
    };
    const timeout = setTimeout(() => {
      const waiters = packetWaiters.get(socket) ?? [];
      const index = waiters.indexOf(waiter);
      if (index !== -1) waiters.splice(index, 1);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, 3000);
    const waiters = packetWaiters.get(socket) ?? [];
    waiters.push(waiter);
    packetWaiters.set(socket, waiters);
  });
}

function trackSocket(socket) {
  queuedPackets.set(socket, []);
  packetWaiters.set(socket, []);
  socket.on('message', raw => {
    const packet = JSON.parse(raw.toString());
    const waiters = packetWaiters.get(socket) ?? [];
    const index = waiters.findIndex(waiter => waiter.predicate(packet));
    if (index === -1) queuedPackets.get(socket).push(packet);
    else waiters.splice(index, 1)[0].resolve(packet);
  });
}

function connect(room = roomId, expiry = expiresAt, clientOrigin = origin, roomCapability = capability) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?roomId=${room}&expiresAt=${expiry}`, ['phantom-v1', roomCapability], { headers: { Origin: clientOrigin } });
    trackSocket(socket);
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function closeSocket(socket) {
  if (socket.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise(resolve => {
    socket.once('close', resolve);
    socket.close();
  });
}

before(async () => {
  port = await reservePort();
  child = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, NODE_ENV: 'development', PORT: String(port), CORS_ORIGINS: origin, MAX_MESSAGES_PER_WINDOW: '150', MAX_CONNECTIONS: '4' },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) {
        expiresAt = Date.now() + 60_000;
        const response = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId, name: 'Test room', expiresAt }),
        });
        assert.equal(response.status, 201);
        const room = await response.json();
        capability = room.capability;
        code = room.code;
        assert.match(code, /^[A-Z0-9]{6}$/);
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
    await Promise.all([
      waitForMessage(sender, packet => packet.type === 'ready'),
      waitForMessage(receiver, packet => packet.type === 'ready'),
    ]);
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

    await closeSocket(receiver);
    const reconnected = await connect();
    try {
      const readyPromise = waitForMessage(reconnected, packet => packet.type === 'ready');
      const restored = await (await fetch(`http://127.0.0.1:${port}/api/rooms/${roomId}/messages?expiresAt=${expiresAt}`, { headers: { Authorization: `Bearer ${capability}` } })).json();
      assert.equal(restored.messages[0].id, message.id);
      const ready = await readyPromise;
      assert.equal(ready.actions.filter(action => action.active).length, 2);
    } finally { await closeSocket(reconnected); }
  } finally { await Promise.all([closeSocket(sender), closeSocket(receiver)]); }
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
  } finally { await closeSocket(socket); }
});

test('reserves connection capacity while simultaneous upgrades are being authorized', async () => {
  const outcomes = await Promise.all(Array.from({ length: 5 }, () => new Promise(resolve => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?roomId=${roomId}&expiresAt=${expiresAt}`, ['phantom-v1', capability], { headers: { Origin: origin } });
    trackSocket(socket);
    socket.once('open', () => resolve({ socket, accepted: true }));
    socket.once('unexpected-response', (_request, response) => {
      response.resume();
      resolve({ socket, accepted: false });
    });
    socket.once('error', () => resolve({ socket, accepted: false }));
  })));
  const accepted = outcomes.filter(result => result.accepted);
  try {
    assert.equal(accepted.length, 4);
    await Promise.all(accepted.map(({ socket }) => waitForMessage(socket, packet => packet.type === 'ready')));
  } finally {
    await Promise.all(accepted.map(({ socket }) => new Promise(resolve => {
      if (socket.readyState === WebSocket.CLOSED) return resolve();
      socket.once('close', resolve);
      socket.close();
    })));
  }
});

test('rejects binary WebSocket frames without treating them as protocol text', async () => {
  const socket = await connect();
  try {
    await waitForMessage(socket, packet => packet.type === 'ready');
    const closed = new Promise(resolve => socket.once('close', (code) => resolve(code)));
    socket.send(Buffer.from('{"type":"hello","name":"binary"}'));
    assert.equal(await closed, 1003);
  } finally { socket.close(); }
});

test('allows one display name announcement per connection', async () => {
  const socket = await connect();
  try {
    await waitForMessage(socket, packet => packet.type === 'ready');
    const members = waitForMessage(socket, packet => packet.type === 'members');
    socket.send(JSON.stringify({ type: 'hello', name: 'first name' }));
    assert.equal((await members).members[0].name, 'first name');
    const rejected = waitForMessage(socket, packet => packet.type === 'error');
    socket.send(JSON.stringify({ type: 'hello', name: 'changed name' }));
    assert.equal((await rejected).code, 'presence_already_set');
  } finally { socket.close(); }
});

test('rejects malformed room identifiers', async () => {
  const response = await fetch(`http://127.0.0.1:${port}/api/rooms/nope/messages?expiresAt=${expiresAt}`);
  assert.equal(response.status, 400);
});

test('requires the separate room code to mint a reconnect capability', async () => {
  const joinedRoom = randomUUID();
  const roomExpiry = Date.now() + 30_000;
  const created = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId: joinedRoom, name: 'Code protected', expiresAt: roomExpiry }),
  });
  assert.equal(created.status, 201);
  const createdRoom = await created.json();
  const joinCode = createdRoom.code;
  assert.match(joinCode, /^[A-Z0-9]{6}$/);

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

test('stores and retrieves encrypted room files behind the room capability', async () => {
  const fileRoom = randomUUID();
  const fileExpiry = Date.now() + 30_000;
  const created = await fetch(`http://127.0.0.1:${port}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId: fileRoom, name: 'File room', expiresAt: fileExpiry }),
  });
  assert.equal(created.status, 201);
  const createdRoom = await created.json();
  const fileId = randomUUID();
  const timestamp = Date.now();
  const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode('encrypted browser file');
  const aad = new TextEncoder().encode(`${fileRoom}:file:${fileId}:alice:${timestamp}`);
  const ciphertext = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plaintext);

  const denied = await fetch(`http://127.0.0.1:${port}/api/rooms/${fileRoom}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: fileId,
      name: 'notes.txt',
      mimeType: 'text/plain',
      size: plaintext.byteLength,
      sender: 'alice',
      timestamp,
      ciphertext: Buffer.from(ciphertext).toString('base64'),
      iv: Buffer.from(iv).toString('base64'),
    }),
  });
  assert.equal(denied.status, 403);

  const uploaded = await fetch(`http://127.0.0.1:${port}/api/rooms/${fileRoom}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${createdRoom.capability}` },
    body: JSON.stringify({
      id: fileId,
      name: 'notes.txt',
      mimeType: 'text/plain',
      size: plaintext.byteLength,
      sender: 'alice',
      timestamp,
      ciphertext: Buffer.from(ciphertext).toString('base64'),
      iv: Buffer.from(iv).toString('base64'),
    }),
  });
  assert.equal(uploaded.status, 201);
  assert.equal((await uploaded.json()).file.name, 'notes.txt');

  const listed = await fetch(`http://127.0.0.1:${port}/api/rooms/${fileRoom}/files`, {
    headers: { Authorization: `Bearer ${createdRoom.capability}` },
  });
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).files.length, 1);

  const downloaded = await fetch(`http://127.0.0.1:${port}/api/rooms/${fileRoom}/files/${fileId}`, {
    headers: { Authorization: `Bearer ${createdRoom.capability}` },
  });
  assert.equal(downloaded.status, 200);
  const envelope = await downloaded.json();
  const decrypted = await webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(envelope.content.iv, 'base64'), additionalData: aad },
    key,
    Buffer.from(envelope.content.ciphertext, 'base64'),
  );
  assert.equal(new TextDecoder().decode(decrypted), 'encrypted browser file');
});

test('room expiration blocks history access and reconnects', async () => {
  const expiringRoom = '745644b8-e694-4914-86f1-9756ae6318ba';
  const expiresSoon = Date.now() + 1_000;
  const create = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: expiringRoom, name: 'Expires soon', expiresAt: expiresSoon }) });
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
  const create = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: pagedRoom, name: 'Paged room', expiresAt }) });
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
