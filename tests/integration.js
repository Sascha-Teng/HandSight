const assert = require('node:assert/strict');
const { io } = require('socket.io-client');

const url = process.env.TEST_URL || 'http://localhost:3000';
const once = (socket, event, timeout = 3000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`等待 ${event} 超时`)), timeout);
  socket.once(event, value => { clearTimeout(timer); resolve(value); });
});
const waitForState = (socket, predicate, timeout = 3000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { socket.off('room_state', listener); reject(new Error('等待房间状态超时')); }, timeout);
  const listener = room => { if (predicate(room)) { clearTimeout(timer); socket.off('room_state', listener); resolve(room); } };
  socket.on('room_state', listener);
});

async function run() {
  const host = io(url, { transports: ['websocket'] });
  const guest = io(url, { transports: ['websocket'] });
  try {
    await Promise.all([once(host, 'connect'), once(guest, 'connect')]);
    host.emit('create_room', { name: '房主' });
    const hostJoin = await once(host, 'joined_room');
    const twoPlayers = waitForState(host, room => room.players.length === 2);
    guest.emit('join_room', { name: '猜题者', code: hostJoin.room.code });
    const guestJoin = await once(guest, 'joined_room');
    assert.equal(guestJoin.room.code, hostJoin.room.code);
    await twoPlayers;

    const optionsPromise = once(host, 'word_options');
    host.emit('start_game');
    const options = await optionsPromise;
    assert.equal(options.length, 3);

    const drawingState = waitForState(guest, room => room.phase === 'drawing');
    host.emit('choose_word', options[0]);
    const drawing = await drawingState;
    assert.equal(drawing.word, null, '猜题者不应收到答案');
    assert.ok(drawing.wordHint.includes('●'));

    const drawReceived = once(guest, 'draw_event');
    host.emit('draw_event', { color: '#202532', size: 6, points: [{ x: .1, y: .2 }, { x: .4, y: .5 }] });
    const stroke = await drawReceived;
    assert.equal(stroke.points.length, 2);

    const eraseReceived = once(guest, 'draw_event');
    host.emit('draw_event', { kind:'eraseRect', strokeId:'erase-test', source:'air', x:.2, y:.2, width:.15, height:.2 });
    const erase = await eraseReceived;
    assert.equal(erase.kind, 'eraseRect');
    assert.equal(erase.width, .15);

    const gestureReceived = once(guest, 'gesture_event');
    host.emit('gesture_event', { pose: 'draw', points: Array.from({ length: 21 }, (_, index) => ({ x: index / 20, y: .5 })) });
    const gesture = await gestureReceived;
    assert.equal(gesture.pose, 'draw');
    assert.equal(gesture.points.length, 21);

    const correctMessage = once(guest, 'chat_message');
    const scoredState = waitForState(guest, room => room.guessedIds.includes(guest.id));
    guest.emit('guess', options[0]);
    const [message, scored] = await Promise.all([correctMessage, scoredState]);
    assert.equal(message.correct, true);
    assert.ok(scored.players.find(player => player.id === guest.id).score >= 200);
    assert.equal(scored.players.find(player => player.id === host.id).score, 100);
    console.log('联机集成测试通过：建房、选题、手势骨架、隔空笔迹与计分均正常');
  } finally {
    host.disconnect(); guest.disconnect();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
