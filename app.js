const socket = typeof io === 'function' ? io({
  transports: ['polling','websocket'],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 3000,
  timeout: 8000
}) : null;

const $ = (selector) => document.querySelector(selector);
const elements = {
  lobby: $('#lobbyView'), game: $('#gameView'), name: $('#nameInput'), room: $('#roomInput'),
  error: $('#lobbyError'), create: $('#createButton'), join: $('#joinButton'), demo: $('#demoButton'),
  players: $('#playersList'), playerCount: $('#playerCount'), roomCode: $('#roomCode'), copy: $('#copyRoomButton'),
  canvas: $('#drawCanvas'), canvasEmpty: $('#canvasEmpty'), waiting: $('#waitingOverlay'), waitingTitle: $('#waitingTitle'),
  waitingText: $('#waitingText'), start: $('#startGameButton'), choice: $('#choiceOverlay'), choices: $('#wordChoices'),
  turnOverlay: $('#turnOverlay'), turnResult: $('#turnResult'), turnDetail: $('#turnDetail'), turnEmoji: $('#turnEmoji'),
  phase: $('#phaseStatus'), word: $('#wordHint b'), timer: $('#timerText'), round: $('#roundLabel'), turn: $('#turnLabel'),
  progress: $('#roundProgress'), toolbar: $('#toolbar'), messages: $('#messages'), form: $('#guessForm'), guess: $('#guessInput'),
  videoGrid: $('#videoGrid'), camera: $('#cameraButton'), sound: $('#soundButton'), leave: $('#leaveButton'), toast: $('#toast'),
  canvasShell: $('.canvas-shell'), drawerVideo: $('#drawerVideo'), gestureVideo: $('#gestureVideo'), gestureCanvas: $('#gestureCanvas'),
  visionHud: $('#visionHud'), visionStatus: $('#visionStatus'), gestureGuide: $('#gestureGuide')
};

const state = {
  me: null, room: null, drawing: false, lastPoint: null, color: '#202532', size: 6, erasing: false,
  strokes: [], currentStroke: null, localStream: null, peers: new Map(), demo: false, demoTimer: null,
  tickTimer: null, audio: true, cameraOn: false, remoteStreams: new Map(), handsModel: null,
  visionActive: false, visionBusy: false, visionFrame: null, visionLastAt: 0, handsPromise: null, airLastPoint: null,
  airSmoothPoint: null, airStrokeId: null, airMode: 'idle', gesturePose: 'idle', gesturePoseFrames: 0, gestureClearTimer: null
};
const ctx = elements.canvas.getContext('2d');
const gestureCtx = elements.gestureCanvas.getContext('2d');
const HAND_CONNECTIONS_LOCAL = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
const avatarFaces = ['◕‿◕', '•ᴗ•', 'ᵔᴗᵔ', '◠‿◠', '•̀ᴗ•́', '˙ᵕ˙'];
const demoPlayers = [
  { id: 'me', name: '你', score: 0, color: '#ffc94a', host: true },
  { id: 'bot-1', name: '橘子汽水', score: 680, color: '#ff8d6d' },
  { id: 'bot-2', name: '猫猫队长', score: 520, color: '#77b894' },
  { id: 'bot-3', name: '一颗汤圆', score: 300, color: '#8bb9e8' }
];

function showToast(message) {
  elements.toast.textContent = message; elements.toast.classList.add('show');
  clearTimeout(showToast.timer); showToast.timer = setTimeout(() => elements.toast.classList.remove('show'), 1800);
}
function getName() {
  const name = elements.name.value.trim();
  if (!name) { elements.error.textContent = '先给自己取一个昵称吧'; elements.name.focus(); return null; }
  localStorage.setItem('draw-name', name); return name;
}
elements.name.value = localStorage.getItem('draw-name') || '';
elements.room.addEventListener('input', () => { elements.room.value = elements.room.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });

function enterGame() {
  elements.lobby.hidden = true; elements.game.hidden = false; resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
}
function waitForSocket() {
  if (!socket) return Promise.reject(new Error('实时连接脚本未加载'));
  if (socket.connected) return Promise.resolve();
  return new Promise((resolve,reject) => {
    const timer=setTimeout(()=>finish(new Error('连接游戏服务超时')),8000);
    const onConnect=()=>finish();
    const onError=error=>finish(new Error(error?.message||'无法连接游戏服务'));
    function finish(error){clearTimeout(timer);socket.off('connect',onConnect);socket.off('connect_error',onError);error?reject(error):resolve()}
    socket.once('connect',onConnect);socket.once('connect_error',onError);socket.connect();
  });
}
function setCreateIdle(){clearTimeout(elements.create.waitTimer);elements.create.disabled=false;elements.create.innerHTML='创建新房间 <span>↗</span>'}

elements.create.addEventListener('click', async () => {
  const name = getName(); if (!name) return;
  elements.error.textContent='';elements.create.disabled=true;elements.create.textContent='正在连接游戏服务…';
  try { await waitForSocket(); }
  catch(error){setCreateIdle();elements.error.textContent=`连接失败：${error.message}`;return}
  elements.create.textContent='正在创建房间…';socket.emit('create_room',{name});
  clearTimeout(elements.create.waitTimer);elements.create.waitTimer=setTimeout(()=>{elements.create.disabled=false;elements.create.innerHTML='创建新房间 <span>↗</span>';if(!state.me)elements.error.textContent='创建超时，请刷新页面后重试'},5000);
});
elements.join.addEventListener('click', async () => {
  const name = getName(), code = elements.room.value.trim();
  if (!name) return; if (code.length !== 6) { elements.error.textContent = '请输入完整的 6 位房间码'; return; }
  elements.error.textContent='正在连接游戏服务…';
  try { await waitForSocket(); }
  catch(error){elements.error.textContent=`连接失败：${error.message}`;return}
  elements.error.textContent='';
  socket.emit('join_room', { name, code });
});
elements.room.addEventListener('keydown', (event) => { if (event.key === 'Enter') elements.join.click(); });
elements.demo.addEventListener('click', startDemo);
elements.leave.addEventListener('click', () => location.reload());
elements.copy.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(elements.roomCode.textContent); showToast('房间码已复制'); }
  catch { showToast(`房间码：${elements.roomCode.textContent}`); }
});

if (socket) {
  socket.on('connect_error', (error) => { elements.error.textContent = `实时连接失败：${error?.message || '请稍后重试'}`; });
  socket.on('room_error', (message) => { elements.error.textContent = message; setCreateIdle(); });
  socket.on('joined_room', async ({ me, room }) => {
    setCreateIdle();
    state.me = me; state.room = room; elements.error.textContent = ''; enterGame(); renderRoom(room);
    await enableMedia(); connectToExistingPeers();
  });
  socket.on('room_state', (room) => { state.room = room; renderRoom(room); });
  socket.on('word_options', (words) => renderChoices(words));
  socket.on('draw_event', (stroke) => { state.strokes.push(stroke); drawStroke(stroke); elements.canvasEmpty.hidden = true; });
  socket.on('gesture_event', ({ points, pose }) => {
    if (state.room?.drawerId === state.me?.id) return;
    drawGestureOverlay(points, pose);
    const labels = { draw:'食指已锁定 · 正在隔空作画', pause:'画笔暂停 · 正在换位置', erase:'张开手掌 · 正在擦除', idle:'正在寻找画手的手部' };
    elements.visionHud.classList.toggle('searching', pose === 'idle');
    elements.visionStatus.textContent = labels[pose] || labels.idle;
  });
  socket.on('canvas_snapshot', (strokes) => { state.strokes = strokes || []; redrawCanvas(); });
  socket.on('canvas_clear', () => { state.strokes = []; redrawCanvas(); });
  socket.on('chat_message', addMessage);
  socket.on('player_joined', (player) => { showToast(`${player.name} 加入了房间`); createPeer(player.id, false); });
  socket.on('player_left', ({ id, name }) => { removePeer(id); showToast(`${name} 离开了房间`); });
  socket.on('rtc_offer', async ({ from, offer }) => {
    const peer = createPeer(from, false); await peer.setRemoteDescription(offer);
    const answer = await peer.createAnswer(); await peer.setLocalDescription(answer); socket.emit('rtc_answer', { target: from, answer });
  });
  socket.on('rtc_answer', async ({ from, answer }) => { const peer = state.peers.get(from); if (peer) await peer.setRemoteDescription(answer); });
  socket.on('rtc_ice', async ({ from, candidate }) => {
    const peer = state.peers.get(from); if (peer && candidate) try { await peer.addIceCandidate(candidate); } catch (error) { console.warn(error); }
  });
}

function renderRoom(room) {
  elements.roomCode.textContent = room.code; elements.playerCount.textContent = `${room.players.length} / 6`;
  elements.round.textContent = `第 ${room.round || 1} / 2 轮`;
  elements.turn.textContent = room.phase === 'lobby' ? '等待开始' : `第 ${Math.min((room.turnIndex || 0) + 1, room.totalTurns || 1)} 位画手`;
  const total = Math.max(room.totalTurns || room.players.length * 2, 1);
  elements.progress.style.width = `${Math.min(100, (((room.turnIndex || 0) + (room.phase === 'finished' ? 1 : 0)) / total) * 100)}%`;
  renderPlayers(room.players, room.drawerId, room.guessedIds || []);
  syncVideoTiles(room.players);
  const isHost = room.hostId === state.me?.id;
  elements.start.disabled = !isHost || room.players.length < 2;
  elements.start.textContent = isHost ? (room.players.length < 2 ? '再等一位朋友' : '开始游戏') : '等待房主开始';
  elements.waiting.hidden = room.phase !== 'lobby';
  elements.waitingTitle.textContent = room.players.length < 2 ? '等朋友们集合' : '人齐啦，随时开画';
  elements.waitingText.textContent = room.players.length < 2 ? '至少需要 2 位玩家才能开始游戏' : (isHost ? '你是房主，准备好就开始吧' : '房主正在准备游戏');
  elements.choice.hidden = !(room.phase === 'choosing' && room.drawerId === state.me?.id);
  elements.turnOverlay.hidden = room.phase !== 'turn_end' && room.phase !== 'finished';
  if (room.phase === 'turn_end') {
    elements.turnEmoji.textContent = '👏'; elements.turnResult.textContent = '本题结束';
    elements.turnDetail.textContent = `答案是「${room.revealedWord || ''}」 · 马上轮到下一位`;
  }
  if (room.phase === 'finished') {
    const winner = [...room.players].sort((a,b) => b.score - a.score)[0];
    elements.turnEmoji.textContent = '🏆'; elements.turnResult.textContent = `${winner?.name || ''} 赢得本场冠军！`;
    elements.turnDetail.textContent = '两轮游戏结束，感谢每一位灵魂画手';
  }
  const amDrawer = room.drawerId === state.me?.id;
  const canDraw = room.phase === 'drawing' && amDrawer;
  elements.toolbar.classList.toggle('disabled', !canDraw);
  elements.guess.disabled = room.phase !== 'drawing' || amDrawer || room.guessedIds?.includes(state.me?.id);
  elements.form.querySelector('button').disabled = elements.guess.disabled;
  elements.canvasEmpty.hidden = room.phase !== 'lobby' || state.strokes.length > 0;
  setPhase(room, amDrawer);
  restartTicker(room.endsAt);
  syncDrawerStage(room.drawerId, room.phase);
  updateVisionState(canDraw);
}

function setPhase(room, amDrawer) {
  const labels = { lobby:'等待玩家加入', choosing:'画手正在选题', drawing: amDrawer ? '轮到你作画' : '正在猜题', turn_end:'本题结算', finished:'游戏结束' };
  elements.phase.innerHTML = `<span></span> ${labels[room.phase] || '准备中'}`;
  if (room.phase === 'drawing') elements.word.textContent = amDrawer ? room.word : room.wordHint;
  else if (room.phase === 'choosing') elements.word.textContent = amDrawer ? '请选题' : '神秘题目';
  else if (room.phase === 'turn_end') elements.word.textContent = room.revealedWord || '';
  else elements.word.textContent = room.phase === 'finished' ? '游戏结束' : '等待开始';
}

function renderPlayers(players, drawerId, guessedIds) {
  elements.players.innerHTML = '';
  [...players].sort((a,b) => b.score-a.score).forEach((player, index) => {
    const row = $('#playerTemplate').content.firstElementChild.cloneNode(true);
    row.style.setProperty('--avatar', player.color); row.classList.toggle('active', player.id === drawerId); row.classList.toggle('guessed', guessedIds.includes(player.id));
    row.querySelector('.avatar span').textContent = avatarFaces[index % avatarFaces.length];
    row.querySelector('.player-name b').textContent = player.name + (player.id === state.me?.id ? '（你）' : '');
    row.querySelector('.player-name small').textContent = player.id === drawerId ? '正在作画' : guessedIds.includes(player.id) ? '已经猜中' : player.host ? '房主' : '准备就绪';
    row.querySelector('strong').textContent = player.score; elements.players.appendChild(row);
  });
}

function renderChoices(words) {
  elements.choices.innerHTML = '';
  words.forEach(word => { const button = document.createElement('button'); button.textContent = word; button.onclick = () => { socket.emit('choose_word', word); elements.choice.hidden = true; }; elements.choices.appendChild(button); });
}
elements.start.addEventListener('click', () => { if (state.demo) return demoBegin(); socket.emit('start_game'); });

function restartTicker(endsAt) {
  clearInterval(state.tickTimer);
  const tick = () => { elements.timer.textContent = endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : '--'; };
  tick(); if (endsAt) state.tickTimer = setInterval(tick, 250);
}

function resizeCanvas() {
  const rect = elements.canvas.getBoundingClientRect(); if (!rect.width || !rect.height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2); elements.canvas.width = rect.width * ratio; elements.canvas.height = rect.height * ratio;
  elements.gestureCanvas.width = rect.width * ratio; elements.gestureCanvas.height = rect.height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); gestureCtx.setTransform(ratio, 0, 0, ratio, 0, 0); redrawCanvas();
}
function pointFromEvent(event) {
  const rect = elements.canvas.getBoundingClientRect(); return { x:(event.clientX-rect.left)/rect.width, y:(event.clientY-rect.top)/rect.height };
}
function drawStroke(stroke) {
  const rect = elements.canvas.getBoundingClientRect(); const points = stroke.points || [];
  if (stroke.kind === 'eraseRect') {
    ctx.clearRect(stroke.x*rect.width,stroke.y*rect.height,stroke.width*rect.width,stroke.height*rect.height); return;
  }
  if (!points.length) return; ctx.save(); ctx.lineCap='round'; ctx.lineJoin='round'; ctx.lineWidth=stroke.size;
  ctx.strokeStyle=stroke.color; ctx.beginPath(); ctx.moveTo(points[0].x*rect.width,points[0].y*rect.height);
  points.slice(1).forEach(point=>ctx.lineTo(point.x*rect.width,point.y*rect.height)); if(points.length===1)ctx.lineTo(points[0].x*rect.width+.1,points[0].y*rect.height+.1); ctx.stroke(); ctx.restore();
}
function redrawCanvas() { const rect=elements.canvas.getBoundingClientRect(); ctx.clearRect(0,0,rect.width,rect.height); state.strokes.forEach(drawStroke); elements.canvasEmpty.hidden=state.strokes.length>0 || state.room?.phase!=='lobby'; }
elements.canvas.addEventListener('pointerdown', event => {
  if (!state.demo) return;
  if (elements.toolbar.classList.contains('disabled')) return; elements.canvas.setPointerCapture(event.pointerId); state.drawing=true;
  state.currentStroke={strokeId:`mouse-${Date.now()}`,color:state.color,size:state.size,erasing:false,points:[pointFromEvent(event)]}; state.lastPoint=state.currentStroke.points[0];
});
elements.canvas.addEventListener('pointermove', event => {
  if(!state.drawing)return; const point=pointFromEvent(event); state.currentStroke.points.push(point); redrawCanvas(); drawStroke(state.currentStroke);
});
function finishStroke(){ if(!state.drawing)return; state.drawing=false; state.strokes.push(state.currentStroke); if(state.demo){ drawStroke(state.currentStroke); } else socket.emit('draw_event',state.currentStroke); state.currentStroke=null; }
elements.canvas.addEventListener('pointerup',finishStroke); elements.canvas.addEventListener('pointercancel',finishStroke);
document.querySelectorAll('[data-color]').forEach(button=>button.addEventListener('click',()=>{state.color=button.dataset.color;document.querySelectorAll('[data-color]').forEach(b=>b.classList.toggle('active',b===button))}));
$('#undoButton').addEventListener('click',()=>{if(state.demo){state.strokes.pop();redrawCanvas()}else socket.emit('canvas_undo')});
$('#clearButton').addEventListener('click',()=>{if(state.demo){state.strokes=[];redrawCanvas()}else socket.emit('canvas_clear')});

function syncDrawerStage(drawerId, phase) {
  const stream = drawerId === state.me?.id ? state.localStream : state.remoteStreams.get(drawerId);
  const active = phase === 'drawing' && Boolean(drawerId);
  if (elements.drawerVideo.srcObject !== (stream || null)) elements.drawerVideo.srcObject = stream || null;
  if (stream) elements.drawerVideo.play().catch(() => {});
  elements.canvasShell.classList.toggle('vision-active', active && Boolean(stream));
  elements.visionHud.hidden = !active;
  elements.gestureGuide.hidden = !(active && drawerId === state.me?.id);
  if (active && drawerId !== state.me?.id) {
    const drawer = state.room?.players.find(player => player.id === drawerId);
    elements.visionStatus.textContent = `正在识别 ${drawer?.name || '画手'} 的手势`;
    elements.visionHud.classList.add('searching');
  }
}

function updateVisionState(shouldRun) {
  if (shouldRun && state.cameraOn && state.localStream) startVision();
  else {
    stopVision();
    if (shouldRun) {
      elements.visionHud.hidden = false;
      elements.visionHud.classList.add('searching');
      elements.visionStatus.textContent = '请开启摄像头，才能用手指作画';
    }
  }
}

async function ensureHandsModel() {
  if (state.handsModel) return state.handsModel;
  if (state.handsPromise) return state.handsPromise;
  state.handsPromise = (async () => {
    if (typeof Hands !== 'function') throw new Error('MediaPipe Hands 未加载');
    const model = new Hands({ locateFile: file => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}` });
    model.setOptions({ maxNumHands: 1, modelComplexity: 1, selfieMode: false, minDetectionConfidence: .65, minTrackingConfidence: .65 });
    model.onResults(handleVisionResults);
    state.handsModel = model;
    return model;
  })();
  try { return await state.handsPromise; } finally { state.handsPromise = null; }
}

async function startVision() {
  if (state.visionActive) return;
  state.visionActive = true;
  elements.visionHud.classList.add('searching');
  elements.visionStatus.textContent = '正在启动手部关键点识别…';
  try {
    await ensureHandsModel();
    if (!state.visionActive) return;
    state.visionFrame = requestAnimationFrame(runVisionFrame);
  } catch (error) {
    console.error(error);
    state.visionActive = false;
    elements.visionStatus.textContent = '手势模型加载失败，请刷新重试';
    showToast('手势识别模型加载失败');
  }
}

function stopVision() {
  const wasActive = state.visionActive;
  state.visionActive = false; state.visionBusy = false; state.airLastPoint = null; state.airSmoothPoint = null;
  state.airStrokeId = null; state.airMode = 'idle'; state.gesturePose = 'idle'; state.gesturePoseFrames = 0;
  if (state.visionFrame) cancelAnimationFrame(state.visionFrame);
  state.visionFrame = null; drawGestureOverlay(null, 'idle');
  if (wasActive && socket && !state.demo) socket.emit('gesture_event', { points: null, pose: 'idle' });
}

async function runVisionFrame(timestamp) {
  if (!state.visionActive) return;
  state.visionFrame = requestAnimationFrame(runVisionFrame);
  if (state.visionBusy || timestamp - state.visionLastAt < 48 || elements.gestureVideo.readyState < 2) return;
  state.visionLastAt = timestamp; state.visionBusy = true;
  try { await state.handsModel.send({ image: elements.gestureVideo }); }
  catch (error) { console.warn('手势识别帧处理失败', error); }
  finally { state.visionBusy = false; }
}

function classifyPose(landmarks) {
  const extended = [[8,6],[12,10],[16,14],[20,18]].map(([tip,pip]) => landmarks[tip].y < landmarks[pip].y - .015);
  if (extended.every(Boolean)) return 'erase';
  if (extended[0] && extended[1] && !extended[2] && !extended[3]) return 'pause';
  if (extended[0] && !extended[1] && !extended[2] && !extended[3]) return 'draw';
  return 'idle';
}

function handleVisionResults(results) {
  if (!state.visionActive || state.room?.phase !== 'drawing' || state.room?.drawerId !== state.me?.id) return;
  const raw = results.multiHandLandmarks?.[0];
  if (!raw) {
    state.gesturePose = 'idle'; state.gesturePoseFrames = 0; handleAirDrawing(null, 'idle');
    drawGestureOverlay(null, 'idle'); elements.visionHud.classList.add('searching'); elements.visionStatus.textContent = '把手放到摄像头前';
    if (socket && !state.demo) socket.emit('gesture_event', { points: null, pose: 'idle' });
    return;
  }
  const points = raw.map(mapVideoPoint);
  const detectedPose = classifyPose(raw);
  state.gesturePose = detectedPose;
  const pose = detectedPose;
  const labels = { draw:'食指已锁定 · 正在隔空作画', pause:'画笔暂停 · 移动到新位置', erase:'张开手掌 · 正在擦除', idle:'已检测到手 · 伸出食指开始' };
  elements.visionHud.classList.toggle('searching', pose === 'idle'); elements.visionStatus.textContent = labels[pose];
  drawGestureOverlay(points, pose); handleAirDrawing(points, pose);
  if (socket && !state.demo) socket.emit('gesture_event', { points, pose });
}

function handleAirDrawing(points, pose) {
  if (!points || !['draw','erase'].includes(pose)) {
    state.airLastPoint = null; state.airSmoothPoint = null; state.airStrokeId = null; state.airMode = pose; return;
  }
  if (state.airMode !== pose) {
    state.airLastPoint = null; state.airSmoothPoint = null; state.airStrokeId = null; state.airMode = pose;
  }
  if (!state.airStrokeId) state.airStrokeId = `${pose}-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
  if (pose === 'erase') {
    const eraseRect = palmEraserRect(points);
    const action = { kind:'eraseRect',strokeId:state.airStrokeId,source:'air',...eraseRect };
    commitAirAction(action); state.airLastPoint = null; return;
  }
  const point = points[8];
  if (state.airLastPoint) {
    const rect = elements.canvas.getBoundingClientRect();
    const stroke = { strokeId:state.airStrokeId,source:'air',color:state.color,size:Math.max(6,rect.width*.008),erasing:false,points:[state.airLastPoint,point] };
    commitAirAction(stroke);
  }
  state.airLastPoint = point;
}

function commitAirAction(action) {
  state.strokes.push(action); drawStroke(action); elements.canvasEmpty.hidden = true;
  if (!state.demo) socket.emit('draw_event', action);
}

function mapVideoPoint(point) {
  const rect = elements.canvas.getBoundingClientRect();
  const videoWidth = elements.gestureVideo.videoWidth || 1280, videoHeight = elements.gestureVideo.videoHeight || 720;
  const scale = Math.max(rect.width/videoWidth,rect.height/videoHeight);
  const offsetX = (rect.width-videoWidth*scale)/2, offsetY = (rect.height-videoHeight*scale)/2;
  return { x:((1-point.x)*videoWidth*scale+offsetX)/rect.width, y:(point.y*videoHeight*scale+offsetY)/rect.height };
}

function palmEraserRect(points) {
  const rect = elements.canvas.getBoundingClientRect(), center=points[9];
  const palmWidth = Math.hypot(points[5].x-points[17].x,points[5].y-points[17].y)*rect.width;
  const width=Math.max(65,palmWidth*2.15),height=Math.max(75,palmWidth*2.45);
  return {x:center.x-width/2/rect.width,y:center.y-height/2/rect.height,width:width/rect.width,height:height/rect.height};
}

function drawGestureOverlay(points, pose = 'idle') {
  const rect = elements.gestureCanvas.getBoundingClientRect();
  gestureCtx.clearRect(0,0,rect.width,rect.height);
  if (!points?.length) return;
  const color = pose === 'draw' ? '#ff6842' : pose === 'erase' ? '#8d61d9' : pose === 'pause' ? '#ffc94a' : '#75b88a';
  gestureCtx.save(); gestureCtx.lineCap='round'; gestureCtx.lineJoin='round'; gestureCtx.strokeStyle=color; gestureCtx.lineWidth=3;
  HAND_CONNECTIONS_LOCAL.forEach(([a,b]) => { gestureCtx.beginPath();gestureCtx.moveTo(points[a].x*rect.width,points[a].y*rect.height);gestureCtx.lineTo(points[b].x*rect.width,points[b].y*rect.height);gestureCtx.stroke(); });
  points.forEach((point,index) => { gestureCtx.beginPath();gestureCtx.fillStyle=index===8?'#fff':color;gestureCtx.arc(point.x*rect.width,point.y*rect.height,index===8?5:3,0,Math.PI*2);gestureCtx.fill(); });
  if (pose === 'draw') { const tip=points[8];gestureCtx.beginPath();gestureCtx.strokeStyle='#fff';gestureCtx.lineWidth=2;gestureCtx.arc(tip.x*rect.width,tip.y*rect.height,12,0,Math.PI*2);gestureCtx.stroke(); }
  if (pose === 'erase') { const area=palmEraserRect(points);gestureCtx.fillStyle='rgba(141,97,217,.16)';gestureCtx.fillRect(area.x*rect.width,area.y*rect.height,area.width*rect.width,area.height*rect.height);gestureCtx.strokeStyle='#c4a5ff';gestureCtx.lineWidth=2;gestureCtx.setLineDash([9,7]);gestureCtx.strokeRect(area.x*rect.width,area.y*rect.height,area.width*rect.width,area.height*rect.height);gestureCtx.setLineDash([]); }
  gestureCtx.restore();
  clearTimeout(state.gestureClearTimer);state.gestureClearTimer=setTimeout(()=>gestureCtx.clearRect(0,0,rect.width,rect.height),250);
}

elements.form.addEventListener('submit', event => {
  event.preventDefault(); const text=elements.guess.value.trim(); if(!text)return; elements.guess.value='';
  if(state.demo){addMessage({player:{name:'你',color:'#ffc94a'},text,correct:text==='太阳'});if(text==='太阳')showToast('答对啦！+480 分')}else socket.emit('guess',text);
});
function addMessage(message) {
  const item=document.createElement('div');item.className=`chat-message${message.correct?' correct':''}`;item.style.setProperty('--avatar',message.player.color);
  item.innerHTML=`<span class="mini-avatar">${message.correct?'✓':'☺'}</span><p><b></b><span></span></p>`;item.querySelector('b').textContent=message.player.name;item.querySelector('span:last-child').textContent=message.correct?'猜对了！':message.text;
  elements.messages.appendChild(item);elements.messages.scrollTop=elements.messages.scrollHeight;
}

async function enableMedia() {
  try {
    state.localStream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720},facingMode:'user'},audio:true});
    state.cameraOn=true;elements.camera.classList.add('active');elements.gestureVideo.srcObject=state.localStream;
    await elements.gestureVideo.play().catch(()=>{});syncVideoTiles(state.room?.players||[]);syncDrawerStage(state.room?.drawerId,state.room?.phase);
  } catch { showToast('未开启摄像头，仍可继续游戏'); }
}
elements.camera.addEventListener('click',async()=>{
  if(!state.localStream){await enableMedia();connectToExistingPeers();updateVisionState(state.room?.phase==='drawing'&&state.room?.drawerId===state.me?.id);return;}
  state.cameraOn=!state.cameraOn;state.localStream.getVideoTracks().forEach(track=>track.enabled=state.cameraOn);elements.camera.classList.toggle('active',state.cameraOn);
  updateVisionState(state.room?.phase==='drawing'&&state.room?.drawerId===state.me?.id);
});
elements.sound.addEventListener('click',()=>{state.audio=!state.audio;state.localStream?.getAudioTracks().forEach(track=>track.enabled=state.audio);elements.sound.classList.toggle('active',state.audio)});
function syncVideoTiles(players) {
  const ids=new Set(players.map(p=>p.id));elements.videoGrid.querySelectorAll('.video-tile').forEach(tile=>{if(!ids.has(tile.dataset.id))tile.remove()});
  players.slice(0,6).forEach((player,index)=>{
    let tile=elements.videoGrid.querySelector(`[data-id="${CSS.escape(player.id)}"]`);if(!tile){tile=$('#videoTemplate').content.firstElementChild.cloneNode(true);tile.dataset.id=player.id;elements.videoGrid.appendChild(tile)}
    tile.style.setProperty('--avatar',player.color);tile.querySelector('.video-placeholder span').textContent=avatarFaces[index%avatarFaces.length];tile.querySelector('.video-placeholder b').textContent=player.name;tile.querySelector('label').textContent=player.name+(player.id===state.me?.id?'（你）':'');
    const stream=player.id===state.me?.id?state.localStream:state.remoteStreams.get(player.id);
    if(stream){tile.querySelector('video').srcObject=stream;tile.classList.add('has-video')}
  });
}
function createPeer(id, initiator) {
  if(id===state.me?.id)return null;if(state.peers.has(id))return state.peers.get(id);
  const peer=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]});state.peers.set(id,peer);
  state.localStream?.getTracks().forEach(track=>peer.addTrack(track,state.localStream));peer.onicecandidate=e=>{if(e.candidate)socket.emit('rtc_ice',{target:id,candidate:e.candidate})};
  peer.ontrack=e=>{state.remoteStreams.set(id,e.streams[0]);const tile=elements.videoGrid.querySelector(`[data-id="${CSS.escape(id)}"]`);if(tile){tile.querySelector('video').srcObject=e.streams[0];tile.classList.add('has-video')}syncDrawerStage(state.room?.drawerId,state.room?.phase)};
  peer.onconnectionstatechange=()=>{if(['failed','closed'].includes(peer.connectionState))removePeer(id)};
  if(initiator)peer.createOffer().then(offer=>peer.setLocalDescription(offer)).then(()=>socket.emit('rtc_offer',{target:id,offer:peer.localDescription}));return peer;
}
function connectToExistingPeers(){state.room?.players.filter(p=>p.id!==state.me?.id).forEach(p=>createPeer(p.id,true))}
function removePeer(id){state.peers.get(id)?.close();state.peers.delete(id);state.remoteStreams.delete(id)}

async function startDemo(){
  const name=getName();if(!name)return;state.demo=true;state.me={id:'me',name};demoPlayers[0].name=name;state.room={code:'DEMO24',phase:'lobby',players:demoPlayers,hostId:'me',round:1,turnIndex:0,totalTurns:8,guessedIds:[]};enterGame();renderRoom(state.room);
  elements.waitingText.textContent='正在开启摄像头，准备体验隔空作画…';
  await enableMedia();
  renderRoom(state.room);
  elements.waitingText.textContent=state.localStream?'摄像头已就绪，开始后伸出食指作画':'请点击右上角摄像头按钮并允许权限';
}
function demoBegin(){
  state.room={...state.room,phase:'choosing',drawerId:'me',endsAt:Date.now()+15000};renderRoom(state.room);renderChoices(['太阳','潜水艇','爆米花']);
  elements.choices.querySelectorAll('button').forEach(button=>button.onclick=()=>{elements.choice.hidden=true;state.room={...state.room,phase:'drawing',word:button.textContent,wordHint:'● ●',endsAt:Date.now()+80000};renderRoom(state.room);elements.guess.disabled=true;elements.form.querySelector('button').disabled=true});
}
