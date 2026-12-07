
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Render 헬스 체크
app.get("/healthz", (req, res) => {
 res.status(200).send("OK");
});

// 정적 파일 제공: 실행 디렉터리가 달라도 server.js 위치 기준으로 public 폴더를 찾음
const publicDir = path.join(__dirname, "public");
app.get("/", (req, res) => {
 res.sendFile(path.join(publicDir, "index.html"));
});
app.use(express.static(publicDir));

const rooms = new Map(), W = 900, H = 500;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));

const R=12, FRICTION=.991, BALL_RESTITUTION=.96, RAIL_RESTITUTION=.94, STOP=.045, POCKETS=[[45,45,25],[450,40,22],[855,45,25],[45,455,25],[450,460,22],[855,455,25]];
const code=()=>crypto.randomBytes(3).toString("hex").toUpperCase();
function fourBallRack(){
 return [
  {id:0,x:245,y:220,vx:0,vy:0,r:R,type:"cue",pocketed:false},
  {id:1,x:610,y:220,vx:0,vy:0,r:R,type:"red",pocketed:false},
  {id:2,x:610,y:280,vx:0,vy:0,r:R,type:"red",pocketed:false},
  {id:3,x:245,y:280,vx:0,vy:0,r:R,type:"yellowCue",pocketed:false}
 ];
}
function rack(){
 const b=[{id:0,x:245,y:250,vx:0,vy:0,r:R,type:"cue",pocketed:false}];
 const rows=[[0,0],[1,-.5],[1,.5],[2,-1],[2,0],[2,1],[3,-1.5],[3,-.5],[3,.5],[3,1.5],[4,-2],[4,-1],[4,0],[4,1],[4,2]];
 const ids=[1,9,2,10,8,3,11,4,12,5,13,6,14,7,15];
 rows.forEach(([c,y],i)=>{const id=ids[i];b.push({id,x:610+c*23,y:250+y*24,vx:0,vy:0,r:R,type:id===8?"eight":id<8?"solid":"stripe",pocketed:false})});
 return b;
}
function stopped(b){return b.every(x=>x.pocketed||(Math.abs(x.vx)<STOP&&Math.abs(x.vy)<STOP))}
function snapshot(r){return {mode:r.mode||"eight",scores:r.scores||{},cueByPlayer:r.cueByPlayer||{},shotInProgress:!!r.shotInProgress,turnDeadline:r.turnDeadline||null,scoreFlash:r.scoreFlash||null,code:r.code,players:r.players.map(id=>({id,name:r.names[id]})),balls:r.balls,turn:r.turn,status:r.status,winner:r.winner,groups:r.groups,ballInHand:r.ballInHand,rematchVotes:r.rematchVotes||[],notice:r.notice};}
function send(r){io.to(r.code).emit("state",snapshot(r))}
function roomFor(socket){for(const r of rooms.values())if(r.players.includes(socket.id))return r;return null}
function stopTurnTimer(r){if(r.turnTimer)clearTimeout(r.turnTimer);r.turnTimer=null;r.turnDeadline=null}
function startTurnTimer(r){
 stopTurnTimer(r);
 if(r.status!=="playing"||r.shotInProgress||r.players.length!==2)return;
 const token=(r.turnToken||0)+1;r.turnToken=token;r.turnDeadline=Date.now()+30000;
 r.turnTimer=setTimeout(()=>{
  if(r.turnToken!==token||r.status!=="playing"||r.shotInProgress)return;
  const expired=r.turn,opponent=r.players.find(id=>id!==expired);
  if(!opponent)return;
  r.turn=opponent;
  if(r.ballInHand===expired)r.ballInHand=opponent;
  r.notice="시간 초과! 상대 차례야.";
  startTurnTimer(r);send(r);
 },30000);
}
function simulateShot(r, shooter, angle, power){
 stopTurnTimer(r);
 const shotToken=(r.shotToken||0)+1;r.shotToken=shotToken;
 r.shotInProgress=true;
 const cueId=r.mode==="fourball"?(r.cueByPlayer[shooter]??0):0;
 let cue=r.balls.find(b=>b.id===cueId); cue.vx=Math.cos(angle)*power;cue.vy=Math.sin(angle)*power;
 const before=r.balls.map(b=>({...b})), pocketed=[];
 let firstContact=null,railAfterContact=false;const redHits=new Set();let opponentCueHit=false;
 let steps=0;
 const tick=()=>{
  // 이전 게임/샷의 예약된 물리 루프가 새 상태를 덮어쓰지 않도록 차단한다.
  if(rooms.get(r.code)!==r||r.shotToken!==shotToken)return;
  let moving=false;
  for(const b of r.balls){
   if(b.pocketed)continue;
   b.x+=b.vx;b.y+=b.vy;b.vx*=FRICTION;b.vy*=FRICTION;
   if(Math.hypot(b.vx,b.vy)<STOP){b.vx=0;b.vy=0}else moving=true;
   if(b.x<R+38){if(firstContact!==null)railAfterContact=true;b.x=R+38;const grazing=Math.abs(b.vy)/(Math.hypot(b.vx,b.vy)+.0001);b.vx=Math.abs(b.vx)*(RAIL_RESTITUTION-.055*grazing);b.vy*=.998}
   if(b.x>W-R-38){if(firstContact!==null)railAfterContact=true;b.x=W-R-38;const grazing=Math.abs(b.vy)/(Math.hypot(b.vx,b.vy)+.0001);b.vx=-Math.abs(b.vx)*(RAIL_RESTITUTION-.055*grazing);b.vy*=.998}
   if(b.y<R+38){if(firstContact!==null)railAfterContact=true;b.y=R+38;const grazing=Math.abs(b.vx)/(Math.hypot(b.vx,b.vy)+.0001);b.vy=Math.abs(b.vy)*(RAIL_RESTITUTION-.055*grazing);b.vx*=.998}
   if(b.y>H-R-38){if(firstContact!==null)railAfterContact=true;b.y=H-R-38;const grazing=Math.abs(b.vx)/(Math.hypot(b.vx,b.vy)+.0001);b.vy=-Math.abs(b.vy)*(RAIL_RESTITUTION-.055*grazing);b.vx*=.998}
   if(r.mode!=="fourball")for(const [px,py,radius] of POCKETS){if(Math.hypot(b.x-px,b.y-py)<radius){b.pocketed=true;b.vx=b.vy=0;pocketed.push(b.id);break}}
  }
  for(let i=0;i<r.balls.length;i++)for(let j=i+1;j<r.balls.length;j++){
   const a=r.balls[i],b=r.balls[j];if(a.pocketed||b.pocketed)continue;
   let dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
   if(d>0&&d<2*R){
    if(firstContact===null){if(a.id===cueId&&b.id!==cueId)firstContact=b.id;else if(b.id===cueId&&a.id!==cueId)firstContact=a.id;}
    if(r.mode==="fourball"){if(a.id===cueId&&b.id===3-cueId){opponentCueHit=true}else if(b.id===cueId&&a.id===3-cueId){opponentCueHit=true}else if(a.id===cueId&&[1,2].includes(b.id)){redHits.add(b.id)}else if(b.id===cueId&&[1,2].includes(a.id)){redHits.add(a.id)}}
    const nx=dx/d,ny=dy/d,overlap=2*R-d,correction=(overlap/2)+.01;a.x-=nx*correction;a.y-=ny*correction;b.x+=nx*correction;b.y+=ny*correction;const rel=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny;if(rel>0){const impulse=rel*(1+BALL_RESTITUTION)/2;a.vx-=impulse*nx;a.vy-=impulse*ny;b.vx+=impulse*nx;b.vy+=impulse*ny}}
  }
  // 충돌 처리로 정지한 공이 다시 움직일 수 있으므로, 모든 충돌이 끝난 뒤 속도를 다시 확인한다.
  moving=r.balls.some(b=>!b.pocketed&&Math.hypot(b.vx,b.vy)>=STOP);
  steps++;
  if(moving&&steps<1800){setTimeout(tick,16); send(r);return}
  finish();
 };
 function finish(){
  if(rooms.get(r.code)!==r||r.shotToken!==shotToken)return;
  const cueScratch=pocketed.includes(cueId);
  const opponent=r.players.find(id=>id!==shooter);
  if(r.mode==="fourball"){
   const foul=opponentCueHit||firstContact===null;
   const scored=!foul&&redHits.size===2;
   if(scored){r.scores[shooter]=(r.scores[shooter]||0)+1;r.scoreFlash={text:"득점 +1",at:Date.now()};}
   if((r.scores[shooter]||0)>=10){r.status="finished";r.winner=shooter;}
   r.turn=scored?shooter:opponent;
   r.notice=(r.status==="finished"?"10점 달성! 4구 경기에서 승리했어!":foul?(opponentCueHit?"파울! 상대 수구를 먼저 맞혔어.":"파울! 빨간 공을 맞히지 못했어."):(scored?"득점! 빨간 공 두 개를 모두 맞혔어. 계속 공격해!":"득점 실패. 상대 차례야."));
   r.balls.forEach(b=>{b.vx=0;b.vy=0});r.shotInProgress=false;if(r.status==="playing")startTurnTimer(r);send(r);return;
  }
  const objPocketed=pocketed.filter(id=>id>0);
  const eight=objPocketed.includes(8);
  let myGroup=r.groups[shooter];
  const firstBall=r.balls.find(b=>b.id===firstContact);
  const remainingBefore=before.filter(b=>!b.pocketed&&b.id!==0&&b.id!==8&&
    (!myGroup||(myGroup==="solid"?b.id<8:b.id>8))).length;
  const clearedGroup=r.assigned&&myGroup&&remainingBefore===0;
  const wrongFirstHit=firstContact===null ||
    (!r.assigned&&firstContact===8) ||
    (clearedGroup&&firstContact!==8) ||
    (r.assigned&&myGroup&&remainingBefore>0&&(!firstBall||firstBall.type!==myGroup));
  const noRailAfterContact=objPocketed.length===0&&!railAfterContact;
  const foul=cueScratch||wrongFirstHit||noRailAfterContact;
  if(!r.assigned&&!foul){
   const first=objPocketed.find(id=>id!==8);
   if(first){r.groups[shooter]=first<8?"solid":"stripe";r.groups[opponent]=first<8?"stripe":"solid";r.assigned=true;myGroup=r.groups[shooter]}
  }
  const ownPocketed=objPocketed.filter(id=>id!==8&&(!myGroup|| (myGroup==="solid"?id<8:id>8)));
  if(ownPocketed.length>0&&!foul)r.scoreFlash={text:"득점!",at:Date.now()};
  const remaining=r.balls.filter(b=>!b.pocketed&&b.id!==0&&b.id!==8&&(!myGroup||(myGroup==="solid"?b.id<8:b.id>8))).length;
  if(eight){
   if(remaining===0&&!foul){r.status="finished";r.winner=shooter;r.notice="마지막 8번 공을 합법적으로 넣었어! 승리!"}
   else {r.status="finished";r.winner=opponent;r.notice="8번 공을 넣었지만 파울이거나 그룹 공이 남아 있어. 상대 승리!"}
  }else if(foul){
   cue.pocketed=false;cue.x=245;cue.y=250;cue.vx=cue.vy=0;r.ballInHand=opponent;r.turn=opponent;
   r.notice=cueScratch?"파울! 흰 공이 빠졌어. 상대에게 공 배치권이 넘어가.":firstContact===null?"파울! 첫 번째로 맞힌 공이 없어. 상대에게 공 배치권이 넘어가.":clearedGroup&&firstContact!==8?"파울! 내 그룹 공을 모두 넣었으니 8번 공을 먼저 맞혀야 해. 상대에게 공 배치권이 넘어가.":noRailAfterContact&&!wrongFirstHit?"파울! 공이 들어가지 않았고, 접촉 후 쿠션에도 닿지 않았어. 상대에게 공 배치권이 넘어가.":"파울! 먼저 맞혀야 할 공이 아니야. 상대에게 공 배치권이 넘어가.";
  }else{
   r.turn=ownPocketed.length>0?shooter:opponent;r.notice=ownPocketed.length>0?"자기 공을 넣었어. 한 번 더!":"상대 차례야.";
  }
  r.balls.forEach(b=>{b.vx=0;b.vy=0});
  r.shotInProgress=false;
  if(r.status==="playing")startTurnTimer(r);else stopTurnTimer(r);
  send(r);
 }
 tick();
}
io.on("connection",socket=>{
 socket.on("createRoom",name=>{
  if(roomFor(socket))return socket.emit("errorMessage","이미 방에 참가 중이야. 먼저 로비로 나가줘.");
  const opts=typeof name==="object"&&name?name:{name,mode:"eight"};const mode=opts.mode==="fourball"?"fourball":"eight";
  let c;do{c=code()}while(rooms.has(c));
  const r={code:c,mode,scores:{},cueByPlayer:{[socket.id]:0},players:[socket.id],names:{[socket.id]:String(opts.name||"플레이어 1").slice(0,12)},balls:mode==="fourball"?fourBallRack():rack(),turn:socket.id,status:"waiting",winner:null,groups:{},assigned:false,ballInHand:null,rematchVotes:[],shotInProgress:false,notice:"친구가 입장하면 게임이 시작돼."};
  rooms.set(c,r);socket.join(c);send(r);
 });
 socket.on("joinRoom",payload=>{
  if(roomFor(socket))return socket.emit("errorMessage","이미 방에 참가 중이야. 먼저 로비로 나가줘.");
  const {code:c,name}=payload&&typeof payload==="object"?payload:{};
  const r=rooms.get(String(c||"").toUpperCase());
  if(!r)return socket.emit("errorMessage","방 코드를 찾을 수 없어.");
  if(r.players.length>=2)return socket.emit("errorMessage","이미 두 명이 플레이 중이야.");
  r.players.push(socket.id);
  if(r.mode==="fourball")r.cueByPlayer[socket.id]=3;
  r.names[socket.id]=String(name||"플레이어 2").slice(0,12);

// 참가자도 Socket.IO 방에 입장
  socket.join(r.code);

  r.status="playing";
  startTurnTimer(r);
  r.notice=r.mode==="fourball"?"게임 시작! 내 수구로 빨간 공 두 개를 맞혀 득점해 봐.":"게임 시작! 흰 공을 당겨서 쳐 봐.";
  send(r);});
 socket.on("leaveRoom",()=>{
  const r=roomFor(socket);if(!r)return;
  stopTurnTimer(r);r.shotToken=(r.shotToken||0)+1;r.shotInProgress=false;rooms.delete(r.code);
  io.to(r.code).except(socket.id).emit("roomClosed");
  for(const id of r.players){const member=io.sockets.sockets.get(id);if(member)member.leave(r.code)}
 });
 socket.on("requestRematch",()=>{
  const r=roomFor(socket);
  if(!r||r.status!=="finished"||r.players.length!==2)return;
  if(!r.rematchVotes)r.rematchVotes=[];
  if(r.rematchVotes.includes(socket.id))return;
  r.rematchVotes.push(socket.id);
  if(r.rematchVotes.length===2){
   r.balls=r.mode==="fourball"?fourBallRack():rack();r.turn=r.players[0];r.status="playing";r.winner=null;r.scores={};
   r.groups={};r.assigned=false;r.ballInHand=null;r.shotInProgress=false;
   r.rematchVotes=[];r.scoreFlash=null;r.notice="두 플레이어가 재대결에 동의했어. 새 게임 시작!";startTurnTimer(r);
  }else{
   r.notice="한 명이 재대결을 요청했어. 상대의 동의를 기다리는 중.";
  }
  send(r);
 });
 socket.on("shoot",({angle,power})=>{
  const r=roomFor(socket);if(!r||r.status!=="playing"||r.turn!==socket.id||r.ballInHand||r.shotInProgress)return;
  if(!Number.isFinite(angle)||!Number.isFinite(power))return;
  simulateShot(r,socket.id,angle,Math.max(1,Math.min(18,power)));
 });
 socket.on("placeCue",({x,y})=>{
  const r=roomFor(socket);if(!r||r.ballInHand!==socket.id||r.turn!==socket.id)return;
  x=Number(x);y=Number(y);if(!Number.isFinite(x)||!Number.isFinite(y))return;
  x=Math.max(65,Math.min(835,x));y=Math.max(65,Math.min(435,y));
  if(r.mode==="fourball")return;const cue=r.balls.find(b=>b.id===0);
  const overlap=r.balls.some(b=>b.id!==0&&!b.pocketed&&Math.hypot(b.x-x,b.y-y)<21);
  if(overlap)return socket.emit("errorMessage","다른 공과 겹치지 않는 곳에 놓아줘.");
  cue.x=x;cue.y=y;cue.pocketed=false;r.ballInHand=null;r.notice="흰 공을 배치했어. 이제 쳐 봐!";send(r);
 });
 socket.on("disconnect",()=>{
  const r=roomFor(socket);if(!r)return;
  r.players=r.players.filter(id=>id!==socket.id);
  if(!r.players.length){stopTurnTimer(r);rooms.delete(r.code)}
  else{stopTurnTimer(r);r.shotToken=(r.shotToken||0)+1;r.shotInProgress=false;r.status="waiting";r.turn=r.players[0];r.balls=r.mode==="fourball"?fourBallRack():rack();r.scores={};r.groups={};r.assigned=false;r.ballInHand=null;r.shotInProgress=false;r.winner=null;r.rematchVotes=[];r.cueByPlayer={[r.players[0]]:0};delete r.names[socket.id];r.notice="상대가 나갔어. 새 플레이어를 기다리는 중이야.";send(r)}
 });
});
const PORT=process.env.PORT||3000;server.listen(PORT, "0.0.0.0", () => {
 console.log("Pool server on " + PORT);
});