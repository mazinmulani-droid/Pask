// Starts the real server with a temporary database and tries to break in: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { io } = require('socket.io-client');

const PORT = 18080;
const URL = `http://localhost:${PORT}`;
let server, nova, ryo, stranger, support, general, chat;
const sockets = [];

const call = async (who, route, method = 'GET', body) => {
  const res = await fetch(`${URL}/api${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(who && { Authorization: `Bearer ${who.token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
};
const login = async (name) =>
  (await call(null, '/auth/login', 'POST', { email: `${name}@pask.dev`, password: 'password123' })).data;
const connect = (who) => new Promise((resolve, reject) => {
  const socket = io(URL, { auth: { token: who.token }, forceNew: true });
  sockets.push(socket);
  socket.on('connect', () => resolve(socket)).on('connect_error', reject);
});
const heard = (socket, event, ms = 700) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), ms);
  socket.once(event, (data) => { clearTimeout(timer); resolve(data); });
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  server = spawn(process.execPath, ['server.js', '--demo'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT } });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (text) => String(text).includes('running') && resolve());
    server.stderr.on('data', (text) => console.error(String(text)));
    server.on('exit', () => reject(new Error('The server stopped')));
  });
  nova = await login('nova');
  ryo = await login('ryo');
  stranger = (await call(null, '/auth/register', 'POST', { username: 'stranger', email: 'stranger@pask.dev', password: 'password123' })).data;
  [support] = (await call(nova, '/servers')).data;
  general = (await call(nova, `/channels/server/${support._id}`)).data.find((c) => c.name === 'general');
  [chat] = (await call(nova, '/dm')).data;
});
after(() => { sockets.forEach((s) => s.disconnect()); server.kill(); });

test('a stranger cannot read or write in a server', async () => {
  assert.strictEqual((await call(nova, `/messages/channel/${general._id}`)).status, 200);
  assert.strictEqual((await call(stranger, `/messages/channel/${general._id}`)).status, 403);
  assert.strictEqual((await call(stranger, '/messages', 'POST', { content: 'hi', channelId: general._id })).status, 403);
});

test('live messages reach members but not strangers', async () => {
  const [a, b, c] = await Promise.all([connect(nova), connect(ryo), connect(stranger)]);
  for (const s of [a, b, c]) { s.emit('channel:join', general._id); s.emit('dm:join', chat._id); }
  await wait(300);

  let member = heard(b, 'message:new'), outsider = heard(c, 'message:new');
  a.emit('message:send', { content: 'hello', channelId: general._id });
  assert.strictEqual((await member)?.content, 'hello');
  assert.strictEqual(await outsider, null);

  member = heard(b, 'dm:new'); outsider = heard(c, 'dm:new');
  a.emit('dm:send', { content: 'secret', conversationId: chat._id });
  assert.strictEqual((await member)?.content, 'secret');
  assert.strictEqual(await outsider, null);
});

test('a reaction keeps the author and reaches everyone', async () => {
  const [message] = (await call(nova, `/messages/channel/${general._id}`)).data;
  const socket = await connect(ryo);
  socket.emit('channel:join', general._id);
  await wait(300);
  const update = heard(socket, 'message:updated');
  const { data } = await call(nova, `/messages/${message._id}/react`, 'POST', { emoji: '👍' });
  assert.strictEqual(data.author.username, message.author.username);
  assert.strictEqual((await update)?.reactions[0].emoji, '👍');
});

test('bad live events do not stop the server', async () => {
  const socket = await connect(stranger);
  for (const event of ['voice:join', 'voice:offer', 'voice:mute', 'typing:start', 'message:send', 'dm:send', 'dm:join', 'status:change']) socket.emit(event, null);
  await wait(300);
  assert.strictEqual((await call(null, '/health')).status, 200);
});

test('a banned person loses access at once, also to live messages', async () => {
  const mira = await login('mira');
  const [socket, sender] = await Promise.all([connect(mira), connect(nova)]);
  socket.emit('channel:join', general._id);
  await wait(300);
  assert.strictEqual((await call(nova, `/roles/ban/${support._id}/${mira.user._id}`, 'POST', {})).status, 200);
  const live = heard(socket, 'message:new');
  sender.emit('message:send', { content: 'after the ban', channelId: general._id });
  assert.strictEqual(await live, null);
  assert.strictEqual((await call(mira, `/messages/channel/${general._id}`)).status, 403);
  assert.deepStrictEqual((await call(mira, '/servers')).data, []);
  assert.strictEqual((await call(mira, `/servers/join/${support.inviteCode}`, 'POST')).status, 403);
});

for (const [name, action] of [['kael', 'kick'], ['zara', 'ban']]) {
  test(`after a ${action}, old messages can no longer be changed`, async () => {
    const person = await login(name);
    const socket = await connect(person);
    const { data: old } = await call(person, '/messages', 'POST', { content: 'original', channelId: general._id });
    const now = async () => (await call(nova, `/messages/channel/${general._id}`)).data.find((m) => m._id === old._id)?.content;

    // a member may edit their own message, both ways
    assert.strictEqual((await call(person, `/messages/${old._id}`, 'PUT', { content: 'edit 1' })).status, 200);
    socket.emit('message:edit', { messageId: old._id, content: 'edit 2' });
    await wait(300);
    assert.strictEqual(await now(), 'edit 2');

    assert.strictEqual((await call(nova, `/roles/${action}/${support._id}/${person.user._id}`, 'POST', {})).status, 200);
    const edit = await call(person, `/messages/${old._id}`, 'PUT', { content: 'changed' });
    const remove = await call(person, `/messages/${old._id}`, 'DELETE');
    socket.emit('message:edit', { messageId: old._id, content: 'changed' });
    socket.emit('message:delete', { messageId: old._id });
    await wait(300);
    assert.deepStrictEqual([edit.status, remove.status, await now()], [403, 403, 'edit 2']);
  });
}

test('an upload never keeps a dangerous file ending', async () => {
  const form = new FormData();
  form.append('avatar', new Blob(['<script>'], { type: 'image/png' }), 'page.html');
  const res = await fetch(`${URL}/api/upload/avatar`, { method: 'POST', headers: { Authorization: `Bearer ${stranger.token}` }, body: form });
  assert.match((await res.json()).avatarUrl, /\.png$/);
});

test('closing one of two tabs keeps you online', async () => {
  const [first] = await Promise.all([connect(ryo), connect(ryo)]);
  await wait(200);
  first.disconnect();
  await wait(400);
  assert.strictEqual((await call(nova, `/users/${ryo.user._id}`)).data.status, 'online');
});

test('call setup messages pass only between people in the same voice room', async () => {
  const lounge = (await call(nova, `/channels/server/${support._id}`)).data.find((c) => c.type === 'voice');
  const [a, b, c] = await Promise.all([connect(nova), connect(ryo), connect(stranger)]);
  for (const s of [a, b, c]) s.emit('voice:join', { channelId: lounge._id });
  await wait(400);

  let ring = heard(b, 'voice:offer');
  c.emit('voice:offer', { targetId: ryo.user._id, offer: 'from a stranger', channelId: lounge._id });
  assert.strictEqual(await ring, null);

  ring = heard(b, 'voice:offer');
  a.emit('voice:offer', { targetId: ryo.user._id, offer: 'from nova', channelId: lounge._id });
  assert.strictEqual((await ring)?.offer, 'from nova');
});
