const port = process.env.CDP_PORT || 9333;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getTarget() {
  for (let attempt=0;attempt<20;attempt+=1) {
    try {
      const targets=await fetch(`http://127.0.0.1:${port}/json/list`).then(response=>response.json());
      const target=targets.find(item=>item.type==='page'&&item.url.startsWith('http://localhost:3000'));
      if(target)return target;
    } catch {}
    await delay(200);
  }
  throw new Error('没有找到浏览器测试页面');
}

async function run() {
  const target=await getTarget(),ws=new WebSocket(target.webSocketDebuggerUrl);let sequence=0;const waiting=new Map();const errors=[];
  ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.id&&waiting.has(message.id)){const {resolve,reject}=waiting.get(message.id);waiting.delete(message.id);message.error?reject(new Error(message.error.message)):resolve(message.result)}if(message.method==='Runtime.exceptionThrown'){const details=message.params.exceptionDetails;const description=details.exception?.description||details.text;const local=details.url?.startsWith('http://localhost:3000')||details.stackTrace?.callFrames?.some(frame=>frame.url.startsWith('http://localhost:3000'));if(local&&/(?:TypeError|ReferenceError|SyntaxError|RangeError|Error:)/.test(description))errors.push(description)}};
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;waiting.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
  await send('Runtime.enable');await send('Page.enable');await send('Page.navigate',{url:`http://localhost:3000/?smoke=${Date.now()}`});await delay(900);
  await send('Runtime.evaluate',{expression:`document.querySelector('#nameInput').value='浏览器测试';document.querySelector('#createButton').click()`});
  await delay(1200);
  const result=await send('Runtime.evaluate',{expression:`JSON.stringify({lobbyHidden:document.querySelector('#lobbyView').hidden,gameHidden:document.querySelector('#gameView').hidden,roomCode:document.querySelector('#roomCode').textContent,error:document.querySelector('#lobbyError').textContent})`,returnByValue:true});
  const state=JSON.parse(result.result.value);ws.close();
  if(errors.length)throw new Error(`页面脚本异常：${errors.join('; ')}`);
  if(!state.lobbyHidden||state.gameHidden||!/^[A-Z0-9]{6}$/.test(state.roomCode))throw new Error(`创建房间页面跳转失败：${JSON.stringify(state)}`);
  console.log(`浏览器建房测试通过：已进入房间 ${state.roomCode}`);
}

run().catch(error=>{console.error(error);process.exitCode=1});
