const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });
const PORT = process.env.PORT || 3000;

app.use((req,res,next)=>{if(/\.(?:html|js|css)$/.test(req.path)||req.path==='/')res.set('Cache-Control','no-store');next()});
const socketClientSource=fs.readFileSync(path.join(__dirname,'node_modules','socket.io-client','dist','socket.io.min.js'),'utf8');
app.get('/game.bundle.js',(_req,res)=>{
  const gameSource=fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
  res.type('application/javascript').set('Cache-Control','no-store').send(`${socketClientSource}\n;${gameSource}`);
});
app.use(express.static(__dirname));
app.get('/health', (_req, res) => res.json({ ok: true }));

const rooms = new Map();
const colors = ['#ffc94a','#ff8d6d','#77b894','#8bb9e8','#aa8bd8','#e993bc'];
const wordBank = [
  '太阳','潜水艇','爆米花','长颈鹿','宇航员','冰淇淋','摩天轮','仙人掌','消防车','热气球',
  '机器人','独角兽','汉堡包','滑板车','向日葵','钢琴','章鱼','西瓜','雪人','灯塔',
  '火箭','彩虹','咖啡杯','招财猫','菠萝','鲸鱼','帐篷','吉他','皇冠','恐龙',
  '降落伞','海盗船','魔法棒','龙卷风','猫头鹰','蛋糕','显微镜','斑马线','圣诞树','游泳圈'
];

function makeCode() {
  const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let code;
  do { code=Array.from({length:6},()=>chars[Math.floor(Math.random()*chars.length)]).join(''); } while(rooms.has(code));
  return code;
}
function safeName(value) { return String(value||'').trim().replace(/[<>]/g,'').slice(0,12); }
function getRoom(socket) { return rooms.get(socket.data.roomCode); }
function publicRoom(room, viewerId) {
  const viewerIsDrawer = room.drawerId === viewerId;
  return {
    code:room.code,phase:room.phase,round:room.round,turnIndex:room.turnIndex,totalTurns:room.totalTurns,
    hostId:room.hostId,drawerId:room.drawerId,endsAt:room.endsAt,guessedIds:[...room.guessedIds],
    revealedWord:room.revealedWord,word:viewerIsDrawer?room.word:null,wordHint:room.word?Array.from(room.word).map(()=>'●').join(' '):'',
    players:room.players.map(({id,name,score,color,host})=>({id,name,score,color,host}))
  };
}
function emitState(room) { room.players.forEach(player=>io.to(player.id).emit('room_state',publicRoom(room,player.id))); }
function clearRoomTimer(room) { if(room.timer)clearTimeout(room.timer);room.timer=null; }
function pickWords() {
  const pool=[...wordBank];return Array.from({length:3},()=>pool.splice(Math.floor(Math.random()*pool.length),1)[0]);
}
function newRoom(code) {
  return {code,players:[],hostId:null,phase:'lobby',round:1,turnIndex:0,totalTurns:0,turnOrder:[],drawerId:null,word:null,options:[],endsAt:null,guessedIds:new Set(),strokes:[],revealedWord:null,timer:null};
}
function addPlayer(socket, room, name) {
  const player={id:socket.id,name,score:0,color:colors[room.players.length%colors.length],host:room.players.length===0};
  room.players.push(player);if(player.host)room.hostId=player.id;socket.data.roomCode=room.code;socket.join(room.code);
  socket.emit('joined_room',{me:player,room:publicRoom(room,player.id)});socket.to(room.code).emit('player_joined',player);emitState(room);
}
function beginTurn(room) {
  clearRoomTimer(room);
  if(room.turnIndex>=room.totalTurns||room.players.length<2){finishGame(room);return;}
  const validOrder=room.turnOrder.filter(id=>room.players.some(p=>p.id===id));
  if(!validOrder.length){finishGame(room);return;}
  room.turnOrder=validOrder;room.totalTurns=validOrder.length;
  if(room.turnIndex>=room.totalTurns){finishGame(room);return;}
  room.round=Math.floor(room.turnIndex/(room.totalTurns/2))+1;room.drawerId=room.turnOrder[room.turnIndex];room.phase='choosing';
  room.word=null;room.options=pickWords();room.endsAt=Date.now()+15000;room.guessedIds=new Set();room.strokes=[];room.revealedWord=null;
  io.to(room.code).emit('canvas_clear');io.to(room.drawerId).emit('word_options',room.options);emitState(room);
  room.timer=setTimeout(()=>startDrawing(room,room.options[0]),15000);
}
function startDrawing(room, word) {
  if(room.phase!=='choosing')return;clearRoomTimer(room);room.word=room.options.includes(word)?word:room.options[0];room.phase='drawing';room.endsAt=Date.now()+80000;emitState(room);
  room.timer=setTimeout(()=>endTurn(room),80000);
}
function endTurn(room) {
  if(!['drawing','choosing'].includes(room.phase))return;clearRoomTimer(room);room.phase='turn_end';room.revealedWord=room.word||room.options[0];room.endsAt=Date.now()+4500;emitState(room);
  room.timer=setTimeout(()=>{room.turnIndex+=1;beginTurn(room)},4500);
}
function finishGame(room) {clearRoomTimer(room);room.phase='finished';room.endsAt=null;room.drawerId=null;room.revealedWord=null;emitState(room);}
function normalize(text){return String(text).trim().toLocaleLowerCase('zh-CN').replace(/[\s，。！？,.!?、]/g,'')}

io.on('connection', socket => {
  socket.on('create_room',({name}={})=>{name=safeName(name);if(!name)return socket.emit('room_error','昵称不能为空');const code=makeCode(),room=newRoom(code);rooms.set(code,room);addPlayer(socket,room,name)});
  socket.on('join_room',({name,code}={})=>{
    name=safeName(name);code=String(code||'').toUpperCase();const room=rooms.get(code);
    if(!name)return socket.emit('room_error','昵称不能为空');if(!room)return socket.emit('room_error','没有找到这个房间，请检查房间码');
    if(room.players.length>=6)return socket.emit('room_error','房间已经满员啦');if(room.phase!=='lobby')return socket.emit('room_error','这局已经开始，请等待下一局');addPlayer(socket,room,name);
  });
  socket.on('start_game',()=>{
    const room=getRoom(socket);if(!room||room.hostId!==socket.id||room.players.length<2||room.phase!=='lobby')return;
    room.players.forEach(p=>p.score=0);const ids=room.players.map(p=>p.id);room.turnOrder=[...ids,...ids];room.totalTurns=room.turnOrder.length;room.turnIndex=0;beginTurn(room);
  });
  socket.on('choose_word',word=>{const room=getRoom(socket);if(room?.phase==='choosing'&&room.drawerId===socket.id)startDrawing(room,String(word))});
  socket.on('draw_event',stroke=>{
    const room=getRoom(socket);if(room?.phase!=='drawing'||room.drawerId!==socket.id)return;
    if(!stroke)return;
    let clean;
    if(stroke.kind==='eraseRect'){
      clean={kind:'eraseRect',strokeId:String(stroke.strokeId||'').slice(0,48),source:'air',x:Math.min(1,Math.max(-1,Number(stroke.x)||0)),y:Math.min(1,Math.max(-1,Number(stroke.y)||0)),width:Math.min(1,Math.max(0,Number(stroke.width)||0)),height:Math.min(1,Math.max(0,Number(stroke.height)||0))};
    }else{
      if(!Array.isArray(stroke.points)||stroke.points.length>500)return;
      clean={strokeId:String(stroke.strokeId||'').slice(0,48),source:stroke.source==='air'?'air':'pointer',color:String(stroke.color).slice(0,12),size:Math.min(80,Math.max(2,Number(stroke.size)||6)),erasing:false,points:stroke.points.map(p=>({x:Math.min(1,Math.max(0,Number(p.x)||0)),y:Math.min(1,Math.max(0,Number(p.y)||0))}))};
    }
    room.strokes.push(clean);socket.to(room.code).emit('draw_event',clean);
  });
  socket.on('gesture_event',({points,pose}={})=>{
    const room=getRoom(socket);if(room?.phase!=='drawing'||room.drawerId!==socket.id)return;
    const allowedPoses=new Set(['draw','pause','erase','idle']);const safePose=allowedPoses.has(pose)?pose:'idle';
    const cleanPoints=Array.isArray(points)&&points.length===21?points.map(p=>({x:Math.min(1,Math.max(0,Number(p.x)||0)),y:Math.min(1,Math.max(0,Number(p.y)||0))})):null;
    socket.to(room.code).volatile.emit('gesture_event',{points:cleanPoints,pose:safePose});
  });
  socket.on('canvas_clear',()=>{const room=getRoom(socket);if(room?.phase==='drawing'&&room.drawerId===socket.id){room.strokes=[];io.to(room.code).emit('canvas_clear')}});
  socket.on('canvas_undo',()=>{const room=getRoom(socket);if(room?.phase==='drawing'&&room.drawerId===socket.id){const lastId=room.strokes.at(-1)?.strokeId;if(lastId)while(room.strokes.at(-1)?.strokeId===lastId)room.strokes.pop();else room.strokes.pop();io.to(room.code).emit('canvas_clear');io.to(room.code).emit('canvas_snapshot',room.strokes)}});
  socket.on('guess',text=>{
    const room=getRoom(socket);if(room?.phase!=='drawing'||room.drawerId===socket.id||room.guessedIds.has(socket.id))return;
    const player=room.players.find(p=>p.id===socket.id),drawer=room.players.find(p=>p.id===room.drawerId);if(!player||!drawer)return;
    const correct=normalize(text)===normalize(room.word);
    if(correct){
      room.guessedIds.add(socket.id);const remaining=Math.max(0,room.endsAt-Date.now());const points=200+Math.round(300*(remaining/80000));player.score+=points;drawer.score+=100;
      io.to(room.code).emit('chat_message',{player:{name:player.name,color:player.color},correct:true});emitState(room);
      if(room.guessedIds.size>=room.players.length-1)setTimeout(()=>endTurn(room),700);
    } else io.to(room.code).emit('chat_message',{player:{name:player.name,color:player.color},text:String(text).slice(0,24),correct:false});
  });
  socket.on('rtc_offer',({target,offer}={})=>io.to(target).emit('rtc_offer',{from:socket.id,offer}));
  socket.on('rtc_answer',({target,answer}={})=>io.to(target).emit('rtc_answer',{from:socket.id,answer}));
  socket.on('rtc_ice',({target,candidate}={})=>io.to(target).emit('rtc_ice',{from:socket.id,candidate}));
  socket.on('disconnect',()=>{
    const room=getRoom(socket);if(!room)return;const index=room.players.findIndex(p=>p.id===socket.id);if(index<0)return;const [left]=room.players.splice(index,1);socket.to(room.code).emit('player_left',{id:left.id,name:left.name});
    if(!room.players.length){clearRoomTimer(room);rooms.delete(room.code);return;}
    if(room.hostId===left.id){room.hostId=room.players[0].id;room.players[0].host=true;}
    if(room.drawerId===left.id&&['choosing','drawing'].includes(room.phase))endTurn(room);else emitState(room);
  });
  socket.on('request_canvas',()=>{const room=getRoom(socket);if(room)socket.emit('canvas_snapshot',room.strokes)});
});

server.listen(PORT,()=>console.log(`画有意思已启动：http://localhost:${PORT}`));
