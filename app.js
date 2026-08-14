const video = document.querySelector('#inputVideo');
const canvas = document.querySelector('#outputCanvas');
const ctx = canvas.getContext('2d');
const startButton = document.querySelector('#startButton');
const resetButton = document.querySelector('#resetButton');
const status = document.querySelector('#status');
const cameraFrame = document.querySelector('#cameraFrame');
const handCount = document.querySelector('#handCount');
const gameMessage = document.querySelector('#gameMessage');
const roundInfo = document.querySelector('#roundInfo');
const scoreLeft = document.querySelector('#scoreLeft');
const scoreRight = document.querySelector('#scoreRight');
const gameBar = document.querySelector('#gameBar');
const drawBar = document.querySelector('#drawBar');
const featureDescription = document.querySelector('#featureDescription');
const featureButtons = document.querySelectorAll('[data-feature]');
const clearButton = document.querySelector('#clearButton');
const saveButton = document.querySelector('#saveButton');
const colorButtons = document.querySelectorAll('[data-color]');
let activeFeature = 'skeleton';
const paintLayer = document.createElement('canvas');
const paintCtx = paintLayer.getContext('2d');
let paintColor = '#f7ffae';
let lastDrawPoint = null;

const game = {
  phase: 'join', score: [0, 0], joined: [false, false], history: [[], []],
  countdownAt: 0, resultAt: 0, candidateAt: 0, candidate: null, started: false,
};

function setStatus(text, active = false) { status.classList.toggle('active', active); status.lastChild.textContent = text; }
function setMessage(title, detail) { gameMessage.textContent = title; roundInfo.textContent = detail; }
function setFeature(feature) {
  activeFeature = feature;
  featureButtons.forEach((button) => button.classList.toggle('active', button.dataset.feature === feature));
  const isGame = feature === 'rps';
  const isDraw = feature === 'draw';
  gameBar.hidden = !isGame;
  drawBar.hidden = !isDraw;
  resetButton.hidden = true;
  if (isGame) {
    featureDescription.textContent = '两位玩家在固定参赛区挥手加入，系统实时判断手势并进行三局两胜对战。';
    resetGame();
  } else if (isDraw) {
    featureDescription.textContent = '伸出食指即可在画面上作画；同时伸出食指和中指时，画笔会暂停。';
    handCount.textContent = '食指作画 · 两指暂停';
    lastDrawPoint = null;
  } else {
    featureDescription.textContent = '实时查看手部 21 个关键点和骨架连接。';
    handCount.textContent = '把手放到摄像头前，观察关键点';
  }
}
function ensurePaintLayer() {
  if (paintLayer.width !== canvas.width || paintLayer.height !== canvas.height) {
    paintLayer.width = canvas.width; paintLayer.height = canvas.height;
    paintCtx.lineCap = 'round'; paintCtx.lineJoin = 'round'; lastDrawPoint = null;
  }
}
function drawingPose(landmarks) {
  const extended = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([tip, pip]) => landmarks[tip].y < landmarks[pip].y - 0.015);
  if (extended.every(Boolean)) return 'erase';
  if (extended[0] && !extended[1] && !extended[2] && !extended[3]) return 'draw';
  if (extended[0] && extended[1] && !extended[2] && !extended[3]) return 'pause';
  return 'idle';
}
function palmEraserRect(landmarks) {
  const center = landmarks[9];
  const palmWidth = Math.hypot(landmarks[5].x - landmarks[17].x, landmarks[5].y - landmarks[17].y) * paintLayer.width;
  const width = Math.max(65, palmWidth * 2.15);
  const height = Math.max(75, palmWidth * 2.45);
  return { x: center.x * paintLayer.width - width / 2, y: center.y * paintLayer.height - height / 2, width, height };
}
function eraseWithPalm(landmarks) {
  const rect = palmEraserRect(landmarks);
  paintCtx.save();
  paintCtx.globalCompositeOperation = 'destination-out';
  paintCtx.fillRect(rect.x, rect.y, rect.width, rect.height);
  paintCtx.restore();
}
function drawEraserIndicator(landmarks) {
  const rect = palmEraserRect(landmarks);
  ctx.save();
  ctx.fillStyle = 'rgba(255, 157, 181, 0.16)';
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.strokeStyle = '#ffb2c4'; ctx.lineWidth = 3; ctx.setLineDash([10, 7]);
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}
function updateDrawing(hands) {
  const eraserHand = hands.find((landmarks) => drawingPose(landmarks) === 'erase');
  if (eraserHand) {
    eraseWithPalm(eraserHand);
    drawEraserIndicator(eraserHand);
    lastDrawPoint = null;
    handCount.textContent = '橡皮擦开启 · 张开的手掌正在擦除';
    return;
  }
  const drawingHand = hands.find((landmarks) => drawingPose(landmarks) === 'draw');
  const paused = hands.some((landmarks) => drawingPose(landmarks) === 'pause');
  if (!drawingHand) {
    lastDrawPoint = null;
    handCount.textContent = paused ? '画笔暂停 · 移动到新位置' : '伸出食指开始画画';
    return;
  }
  const point = { x: drawingHand[8].x * paintLayer.width, y: drawingHand[8].y * paintLayer.height };
  if (lastDrawPoint) {
    paintCtx.strokeStyle = paintColor; paintCtx.lineWidth = Math.max(6, paintLayer.width * 0.008);
    paintCtx.beginPath(); paintCtx.moveTo(lastDrawPoint.x, lastDrawPoint.y); paintCtx.lineTo(point.x, point.y); paintCtx.stroke();
  }
  lastDrawPoint = point;
  handCount.textContent = '正在作画 · 食指移动画笔';
}
function clearDrawing() { paintCtx.clearRect(0, 0, paintLayer.width, paintLayer.height); lastDrawPoint = null; }
function saveDrawing() {
  const link = document.createElement('a');
  link.download = `handsight-drawing-${new Date().toISOString().slice(0, 10)}.png`;
  link.href = paintLayer.toDataURL('image/png'); link.click();
}
function resetGame() {
  game.phase = 'join'; game.score = [0, 0]; game.joined = [false, false]; game.history = [[], []]; game.candidate = null;
  scoreLeft.textContent = '0'; scoreRight.textContent = '0'; resetButton.hidden = true;
  setMessage('等待两位玩家加入', '左右参赛区各挥一次张开的手');
}
function startRound() {
  game.phase = 'countdown'; game.countdownAt = Date.now(); game.candidate = null;
  setMessage('准备开始', '3');
}
function gestureOf(landmarks) {
  const extended = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([tip, pip]) => landmarks[tip].y < landmarks[pip].y - 0.015);
  const count = extended.filter(Boolean).length;
  if (count === 0) return 'rock';
  if (extended[0] && extended[1] && !extended[2] && !extended[3]) return 'scissors';
  if (count >= 3) return 'paper';
  return null;
}
function isOpenPalm(landmarks) { return gestureOf(landmarks) === 'paper'; }
function winner(a, b) {
  if (a === b) return -1;
  return (a === 'rock' && b === 'scissors') || (a === 'scissors' && b === 'paper') || (a === 'paper' && b === 'rock') ? 0 : 1;
}
function gestureName(gesture) { return ({ rock: '石头', scissors: '剪刀', paper: '布' })[gesture] || '未识别'; }
function playerFromScreenX(screenX) { return screenX < 0.47 ? 0 : screenX > 0.53 ? 1 : -1; }
function addWavePoint(player, x, now) {
  const items = game.history[player]; items.push({ x, now });
  while (items.length && now - items[0].now > 700) items.shift();
  if (items.length < 4) return false;
  const spread = Math.max(...items.map((item) => item.x)) - Math.min(...items.map((item) => item.x));
  return spread > 0.12;
}
function updateGame(hands) {
  if (!game.started || activeFeature !== 'rps') return;
  const now = Date.now();
  const choices = [null, null];
  hands.forEach((landmarks) => {
    const player = playerFromScreenX(1 - landmarks[0].x);
    if (player < 0) return;
    choices[player] = gestureOf(landmarks);
    if (game.phase === 'join' && !game.joined[player] && isOpenPalm(landmarks) && addWavePoint(player, 1 - landmarks[0].x, now)) {
      game.joined[player] = true;
      setMessage(game.joined.every(Boolean) ? '两位玩家已加入' : `玩家 ${player + 1} 已加入`, game.joined.every(Boolean) ? '马上开始第一局' : '等待另一位玩家挥手确认');
      if (game.joined.every(Boolean)) setTimeout(startRound, 700);
    }
  });
  if (game.phase === 'join') handCount.textContent = `参赛确认：玩家 1 ${game.joined[0] ? '✓' : '○'} · 玩家 2 ${game.joined[1] ? '✓' : '○'}`;
  if (game.phase === 'countdown') {
    const remaining = 3 - Math.floor((now - game.countdownAt) / 1000);
    if (remaining > 0) setMessage('准备出招', String(remaining));
    else { game.phase = 'shoot'; game.candidateAt = now; setMessage('出招！', '请保持你的剪刀、石头或布'); }
  }
  if (game.phase === 'shoot') {
    handCount.textContent = `玩家 1：${gestureName(choices[0])} · 玩家 2：${gestureName(choices[1])}`;
    if (choices[0] && choices[1]) {
      const key = choices.join('|');
      if (game.candidate !== key) { game.candidate = key; game.candidateAt = now; }
      if (now - game.candidateAt > 260) resolveRound(choices);
    } else { game.candidate = null; setMessage('出招！', '两位玩家请同时把手放入参赛区'); }
  }
  if (game.phase === 'result' && now - game.resultAt > 1900) startRound();
}
function resolveRound(choices) {
  const result = winner(choices[0], choices[1]);
  game.phase = 'result'; game.resultAt = Date.now();
  if (result === -1) { setMessage('平局，再来一次！', `双方都是${gestureName(choices[0])}`); return; }
  game.score[result] += 1; scoreLeft.textContent = game.score[0]; scoreRight.textContent = game.score[1];
  const won = game.score[result] === 2;
  setMessage(won ? `玩家 ${result + 1} 获胜！` : `本局：玩家 ${result + 1} 得分`, `${gestureName(choices[0])} vs ${gestureName(choices[1])}`);
  if (won) { game.phase = 'finished'; resetButton.hidden = false; }
}
function drawZones() {
  const w = canvas.width, h = canvas.height;
  // Canvas is mirrored in CSS, so these raw coordinates appear as left/right player areas on screen.
  [[0.55, '#70e7c7', game.joined[0]], [0, '#82b7ff', game.joined[1]]].forEach(([start, color, joined]) => {
    const zoneWidth = w * 0.45;
    ctx.fillStyle = joined ? `${color}20` : '#ffffff08'; ctx.fillRect(w * start, h * 0.16, zoneWidth, h * 0.72);
    ctx.strokeStyle = joined ? color : '#ffffff40'; ctx.lineWidth = 3; ctx.setLineDash([12, 10]); ctx.strokeRect(w * start + 7, h * 0.16 + 7, zoneWidth - 14, h * 0.72 - 14); ctx.setLineDash([]);
  });
}

const hands = new Hands({ locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}` });
hands.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.65, minTrackingConfidence: 0.65 });
hands.onResults((results) => {
  canvas.width = results.image.width; canvas.height = results.image.height;
  ensurePaintLayer();
  ctx.save(); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height);
  if (activeFeature === 'rps') drawZones();
  const landmarks = results.multiHandLandmarks || [];
  if (activeFeature === 'draw') updateDrawing(landmarks);
  if (activeFeature === 'draw') ctx.drawImage(paintLayer, 0, 0);
  landmarks.forEach((points) => { drawConnectors(ctx, points, HAND_CONNECTIONS, { color: '#9ce8d9', lineWidth: 4 }); drawLandmarks(ctx, points, { color: '#f7ffae', lineWidth: 1, radius: 4 }); });
  ctx.restore();
  if (activeFeature === 'skeleton') handCount.textContent = landmarks.length ? `检测到 ${landmarks.length} 只手 · 正在追踪关键点` : '未检测到手';
  updateGame(landmarks);
});

async function startCamera() {
  if (game.started) return;
  try {
    setStatus('正在连接摄像头…'); startButton.disabled = true;
    const camera = new Camera(video, { onFrame: async () => hands.send({ image: video }), width: 1280, height: 720 });
    await camera.start(); game.started = true; cameraFrame.classList.add('running'); setStatus('游戏运行中', true);
    startButton.innerHTML = '摄像头已开启 <span>✓</span>';
    if (activeFeature === 'rps') resetGame();
  } catch (error) {
    console.error(error); setStatus('无法使用摄像头'); startButton.disabled = false; startButton.innerHTML = '重新尝试 <span>→</span>';
    alert('无法打开摄像头。请确认已允许浏览器使用摄像头，并通过 localhost 或 HTTPS 访问本页面。');
  }
}
startButton.addEventListener('click', startCamera); resetButton.addEventListener('click', resetGame);
featureButtons.forEach((button) => button.addEventListener('click', () => setFeature(button.dataset.feature)));
clearButton.addEventListener('click', clearDrawing); saveButton.addEventListener('click', saveDrawing);
colorButtons.forEach((button) => button.addEventListener('click', () => {
  paintColor = button.dataset.color;
  colorButtons.forEach((item) => item.classList.toggle('active', item === button));
}));
