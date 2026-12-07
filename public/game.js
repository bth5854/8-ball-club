const socket=io({transports:["websocket","polling"],upgrade:true}),$=id=>document.getElementById(id),canvas=$("table"),ctx=canvas.getContext("2d",{alpha:false,desynchronized:true});
const W=900,H=500,R=12,pockets=[[45,45],[450,40],[855,45],[45,455],[450,460],[855,455]],colors={cue:"#f7f7ef",yellowCue:"#f1c84b",red:"#d83b3b",eight:"#17191d",solid:"#e9b949",stripe:"#4b91d2"};
let state=null,code=null,balls=[],previousBalls=[],snapshotAt=0,rollAngles={},lastDrawPositions={},tableMode=null,drag=false,start=null,current=null,placementPoint=null,shotLocked=false,raf=0,predicted=null,localMax=false,visualEffects=[],shotFeedback=null,audioContext=null,collisionCooldown={};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const isLocal=["localhost","127.0.0.1","::1"].includes(location.hostname);
if(isLocal){$("localTools").classList.remove("hidden");$("maxPower").addEventListener("change",e=>localMax=e.target.checked)}
const invitedRoom=new URLSearchParams(location.search).get("room")?.trim().toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,6);
let inviteJoined=false;
if(invitedRoom&&invitedRoom.length===6)$("roomCode").value=invitedRoom;
socket.on("connect",()=>{
 $("connection").innerHTML="<i></i> 서버 연결됨";$("connection").classList.add("online");
 if(invitedRoom&&invitedRoom.length===6&&!inviteJoined){
  inviteJoined=true;
  socket.emit("joinRoom",{code:invitedRoom,name:$("nickname").value.trim()||"플레이어"});
 }
});
socket.on("disconnect",()=>{$("connection").textContent="연결 끊김";$("connection").classList.remove("online");shotLocked=false});
socket.on("errorMessage",t=>{shotLocked=false;toast(t)});
socket.on("roomClosed",()=>{$("game").classList.add("hidden");$("lobby").classList.remove("hidden");state=null;code=null;drag=false;shotLocked=false;predicted=null;toast("방이 종료됐어.");scheduleDraw()});
socket.on("state",s=>{
 state=s;code=s.code;previousBalls=balls.length?balls.map(b=>({...b})):s.balls.map(b=>({...b}));
 // 서버 스냅샷에서 새로 포켓된 공을 찾아 포켓 연출을 한 번만 생성한다.
 const nowTime=performance.now();
 for(const old of previousBalls){const now=s.balls.find(b=>b.id===old.id);if(now?.pocketed&&!old.pocketed){const pocket=pockets.reduce((best,p)=>Math.hypot(p[0]-old.x,p[1]-old.y)<Math.hypot(best[0]-old.x,best[1]-old.y)?p:best,pockets[0]);visualEffects.push({type:"pocket",x:old.x,y:old.y,tx:pocket[0],ty:pocket[1],born:nowTime,id:old.id});playEffectTone(72,.19,.055);}}
 // 공끼리 새롭게 접촉한 순간에만 작은 충돌 링과 소리를 재생한다.
 if(s.shotInProgress&&previousBalls.length){for(let i=0;i<s.balls.length;i++)for(let j=i+1;j<s.balls.length;j++){const a=s.balls[i],b=s.balls[j],pa=previousBalls.find(v=>v.id===a.id),pb=previousBalls.find(v=>v.id===b.id);if(!pa||!pb||a.pocketed||b.pocketed)continue;const beforeD=Math.hypot(pa.x-pb.x,pa.y-pb.y),afterD=Math.hypot(a.x-b.x,a.y-b.y);if(beforeD>24.7&&afterD<=24.7){const key=[a.id,b.id].join("-");if(!collisionCooldown[key]||nowTime-collisionCooldown[key]>110){collisionCooldown[key]=nowTime;const x=(a.x+b.x)/2,y=(a.y+b.y)/2;visualEffects.push({type:"impact",x,y,tx:x,ty:y,born:nowTime,id:a.id});playEffectTone(190,.075,.025);}}}}
 balls=s.balls.map(b=>({...b}));snapshotAt=performance.now();shotLocked=!!s.shotInProgress;
 $("lobby").classList.add("hidden");$("game").classList.remove("hidden");$("codeLabel").textContent=code;
 const me=s.players.find(p=>p.id===socket.id),op=s.players.find(p=>p.id!==socket.id),mine=s.turn===socket.id;
 $("meName").textContent=me?.name||"나";$("opName").textContent=op?.name||"입장 대기";
 $("groupLabel").textContent=s.mode==="fourball"?`4구 점수 · 나 ${s.scores?.[socket.id]||0}점 : 상대 ${s.scores?.[op?.id]||0}점 · ${s.cueByPlayer?.[socket.id]===3?"노란 수구":"흰 수구"}`:s.groups?.[socket.id]?`내 공: ${s.groups[socket.id]==="solid"?"솔리드(1~7)":"스트라이프(9~15)"} · 초록 테두리가 내 목표 공`:"내 공: 아직 미배정";
 $("turnLabel").textContent=s.status==="finished"?(s.winner===socket.id?"승리":"패배"):(s.status==="waiting"?"친구 대기":s.shotInProgress?"공 이동 중":mine?"내 차례":"상대 차례");
 $("turnLabel").className="turn "+(mine&&s.status==="playing"&&!s.shotInProgress?"my-turn":"");
 $("status").textContent=s.status==="finished"?(s.winner===socket.id?"🎉 승리!":"이번 판은 졌어."):(s.notice||"게임 중");
 const placing=s.ballInHand===socket.id;
 $("guideTitle").textContent=s.mode==="fourball"?(s.shotInProgress?"4구 샷 진행 중":mine?"4구 · 내 차례":"4구 · 상대 차례"):placing?"흰 공 배치 모드":s.shotInProgress?"샷 진행 중":mine?"내 차례 · 샷 준비":"상대 차례";
 $("guideText").textContent=s.mode==="fourball"?"내 수구(흰색 또는 노란색)를 뒤로 당겨 쳐. 빨간 공 두 개를 모두 맞히면 1점이고 공격을 이어가.":placing?"테이블 안의 빈 곳을 한 번 클릭해 흰 공을 배치해. 배치하면 다시 잡을 수 없어.":s.shotInProgress?"공이 멈출 때까지 기다려 줘. 연속 입력은 잠겨 있어.":s.status==="waiting"?"초대 코드를 친구에게 보내고 입장을 기다려.":mine?"흰 공을 누른 채 뒤로 당겨. 짧은 조준선 색으로 첫 충돌 공을 확인하고, 아래 게이지로 파워를 조절해.":"상대가 샷을 준비하고 있어. 네 차례가 되면 조준할 수 있어.";
 const rematch=$("rematch"),votes=s.rematchVotes||[];
 rematch.classList.toggle("hidden",s.status!=="finished");
 rematch.textContent=votes.includes(socket.id)?"재대결 요청 완료 · 상대 대기":votes.some(id=>id!==socket.id)?"상대가 요청함 · 재대결 수락":"재대결 요청";
 rematch.disabled=votes.includes(socket.id);
 $("help").textContent=s.mode==="fourball"?(mine?"내 수구를 뒤로 당겨 빨간 공 두 개를 맞혀 봐.":"상대의 4구 샷을 기다리는 중이야."):placing?"빈 위치를 한 번 클릭해 흰 공을 놓아줘.":s.status==="waiting"?"초대 코드를 친구에게 보내줘.":mine?"흰 공을 뒤로 당겼다가 놓으면 쳐져.":"상대가 샷을 준비하고 있어.";
 predicted=null;drag=false;placementPoint=null;if(tableMode!==s.mode)buildTable(s.mode);scheduleDraw();
});
$("create").onclick=()=>socket.emit("createRoom",{name:$("nickname").value.trim()||"플레이어",mode:$("gameMode").value});
$("join").onclick=()=>{const c=$("roomCode").value.trim().toUpperCase();if(c.length!==6){toast("초대 코드 6자리를 입력해줘.");return}socket.emit("joinRoom",{code:c,name:$("nickname").value.trim()||"플레이어"})};
$("roomCode").addEventListener("input",e=>e.target.value=e.target.value.replace(/[^a-z0-9]/gi,"").toUpperCase().slice(0,6));
$("copy").onclick=async()=>{if(!code)return;const invite=new URL(location.href);invite.searchParams.set("room",code);try{await navigator.clipboard.writeText(invite.toString());toast("친구 초대 링크 복사 완료")}catch{toast("초대 코드: "+code)}};
$("rematch").onclick=()=>{if(state?.status==="finished"&&!state.rematchVotes?.includes(socket.id))socket.emit("requestRematch")};
$("reset").onclick=()=>{socket.emit("leaveRoom");$("game").classList.add("hidden");$("lobby").classList.remove("hidden");state=null;code=null;drag=false;predicted=null;scheduleDraw()};
function toast(t){$("toast").textContent=t;$("toast").classList.add("show");clearTimeout(toast.timer);toast.timer=setTimeout(()=>$("toast").classList.remove("show"),2300)}
function rr(c,x,y,w,h,r){c.beginPath();c.roundRect(x,y,w,h,r)}
// Draw the felt and rails once; subsequent frames only blit this cached layer.
const tableLayer=document.createElement("canvas");tableLayer.width=W;tableLayer.height=H;const tctx=tableLayer.getContext("2d");
function buildTable(mode=state?.mode||"eight"){
 tableMode=mode;const c=tctx;c.clearRect(0,0,W,H);const wood=c.createLinearGradient(0,0,W,H);wood.addColorStop(0,"#bd8a55");wood.addColorStop(.3,"#63412b");wood.addColorStop(.65,"#9a6840");wood.addColorStop(1,"#3d291f");c.fillStyle=wood;rr(c,8,8,884,484,25);c.fill();c.strokeStyle="#e1b783";c.lineWidth=2;rr(c,12,12,876,476,21);c.stroke();c.fillStyle="#183c2e";rr(c,25,25,850,450,17);c.fill();const cloth=c.createLinearGradient(0,30,0,470);cloth.addColorStop(0,"#16795a");cloth.addColorStop(.5,"#0d694c");cloth.addColorStop(1,"#084b39");c.fillStyle=cloth;rr(c,39,39,822,422,12);c.fill();
 c.save();c.globalAlpha=.055;c.strokeStyle="#d4f0d9";for(let x=55;x<855;x+=24){c.beginPath();c.moveTo(x,48);c.lineTo(x,452);c.stroke()}c.restore();c.save();c.globalAlpha=.2;c.strokeStyle="#e3f4e9";c.setLineDash([5,7]);c.beginPath();c.moveTo(245,48);c.lineTo(245,452);c.stroke();c.restore();
 for(let i=0;i<9;i++){const x=105+i*86.25;for(const y of [29,471]){c.save();c.translate(x,y);c.rotate(Math.PI/4);c.fillStyle="#e7c89c";c.fillRect(-3,-3,6,6);c.restore()}}
 for(let i=0;i<5;i++){const y=105+i*72.5;for(const x of [29,871]){c.save();c.translate(x,y);c.rotate(Math.PI/4);c.fillStyle="#e7c89c";c.fillRect(-3,-3,6,6);c.restore()}}
 if(mode!=="fourball")pockets.forEach(([x,y])=>{const g=c.createRadialGradient(x-4,y-5,2,x,y,23);g.addColorStop(0,"#020706");g.addColorStop(.7,"#070e0c");g.addColorStop(1,"#263a30");c.beginPath();c.arc(x,y,22,0,Math.PI*2);c.fillStyle=g;c.fill();c.strokeStyle="#b18a5d";c.lineWidth=2;c.stroke()});
}buildTable();
function drawBall(b){
 if(b.pocketed)return;
 ctx.save();
 const vx=b.vx||0,vy=b.vy||0,speed=Math.hypot(vx,vy);
 const spinAngle=rollAngles[b.id]??0;
 // Player's target balls get a restrained halo so they remain easy to identify.
 if(state?.groups?.[socket.id]&&b.id!==0&&((state.groups[socket.id]==="solid"&&b.type==="solid")||(state.groups[socket.id]==="stripe"&&b.type==="stripe"))){
  ctx.beginPath();ctx.arc(b.x,b.y,R+4,0,Math.PI*2);ctx.strokeStyle="#72f0a5";ctx.lineWidth=2.2;ctx.shadowColor="#45f58b";ctx.shadowBlur=9;ctx.stroke();ctx.shadowBlur=0;
 }
 // Soft contact shadow and polished outer shell.
 ctx.beginPath();ctx.ellipse(b.x+1.5,b.y+3.2,R*.98,R*.82,0,0,Math.PI*2);ctx.fillStyle="#00110dcc";ctx.fill();
 const base=colors[b.type]||"#eee";
 const ballGrad=ctx.createRadialGradient(b.x-4.5,b.y-5.5,1,b.x+1,b.y+1,R+1);
 if(b.type==="yellowCue"){
  ballGrad.addColorStop(0,"#fff3ad");ballGrad.addColorStop(.58,"#f0c83e");ballGrad.addColorStop(.88,"#c99a1e");ballGrad.addColorStop(1,"#725018");
 }else if(b.type==="cue"||b.type==="stripe"){
  ballGrad.addColorStop(0,"#ffffff");ballGrad.addColorStop(.58,"#f4f2e9");ballGrad.addColorStop(.88,"#d8d8d0");ballGrad.addColorStop(1,"#858d89");
 }else{
  ballGrad.addColorStop(0,b.type==="eight"?"#62676d":"#fff0bb");
  ballGrad.addColorStop(.28,base);ballGrad.addColorStop(.78,base);ballGrad.addColorStop(1,b.type==="eight"?"#020407":"#343b40");
 }
 ctx.beginPath();ctx.arc(b.x,b.y,R,0,Math.PI*2);ctx.fillStyle=ballGrad;ctx.shadowColor="#0009";ctx.shadowBlur=3;ctx.fill();ctx.shadowBlur=0;
 // Numbered stripes are clipped to the sphere and rotate as the ball rolls.
 if(b.type==="stripe"){
  ctx.save();ctx.beginPath();ctx.arc(b.x,b.y,R-.25,0,Math.PI*2);ctx.clip();
  ctx.translate(b.x,b.y);ctx.rotate(spinAngle);
  const stripeColor= b.id===9?"#f2c94c":b.id===10?"#397bc2":b.id===11?"#bd3c42":b.id===12?"#7651a4":b.id===13?"#e88c32":b.id===14?"#319b68":"#a53c83";
  ctx.fillStyle=stripeColor;ctx.fillRect(-R-2,-R*.43,R*2+4,R*.86);
  ctx.restore();
 }
 // A curved, rotating seam makes even plain carom balls visibly roll.
 if(b.type!=="eight"&&b.type!=="stripe"){
  ctx.save();ctx.beginPath();ctx.arc(b.x,b.y,R-.5,0,Math.PI*2);ctx.clip();ctx.translate(b.x,b.y);ctx.rotate(spinAngle);
  ctx.beginPath();ctx.ellipse(0,0,R*.42,R*1.12,0,0,Math.PI*2);ctx.strokeStyle=b.type==="red"?"#6e101b99":b.type==="yellowCue"?"#8c641e88":"#a6a69c88";ctx.lineWidth=1.15;ctx.stroke();
  ctx.beginPath();ctx.ellipse(0,0,R*.78,R*.33,0,0,Math.PI*2);ctx.strokeStyle="#ffffff55";ctx.lineWidth=.8;ctx.stroke();
  ctx.restore();
 }
 // Thin reflective rim gives the ball a rounded, lacquered finish.
 ctx.beginPath();ctx.arc(b.x,b.y,R-.45,0,Math.PI*2);ctx.strokeStyle="#ffffffa8";ctx.lineWidth=.65;ctx.stroke();
 if(b.type!=="cue"&&b.type!=="yellowCue"&&b.type!=="red"){
  ctx.beginPath();ctx.arc(b.x,b.y,5.1,0,Math.PI*2);ctx.fillStyle="#fffdf5";ctx.fill();
  ctx.fillStyle="#172019";ctx.font="900 6.5px Arial,sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(b.id,b.x,b.y+.25);
 }
 // Moving curved reflections add a subtle rolling cue without changing physics.
 ctx.save();ctx.translate(b.x,b.y);ctx.rotate(spinAngle);
 ctx.beginPath();ctx.ellipse(0,0,R*.88,R*.22,0,0,Math.PI*2);ctx.strokeStyle=`rgba(255,255,255,${speed>.12?.24:.11})`;ctx.lineWidth=.8;ctx.stroke();
 ctx.beginPath();ctx.ellipse(0,0,R*.72,R*.13,0,Math.PI*.12,Math.PI*.88);ctx.strokeStyle="rgba(5,18,13,.14)";ctx.lineWidth=.7;ctx.stroke();
 ctx.restore();
 // Crisp studio highlight.
 const shine=ctx.createRadialGradient(b.x-5,b.y-6,.2,b.x-4,b.y-5,5.5);shine.addColorStop(0,"#ffffffed");shine.addColorStop(1,"#ffffff00");
 ctx.beginPath();ctx.arc(b.x-4,b.y-4,5.5,0,Math.PI*2);ctx.fillStyle=shine;ctx.fill();
 ctx.restore();
}
function predict(angle,power){
 const cueId=state?.mode==="fourball"?(state.cueByPlayer?.[socket.id]??0):0;const cue=balls.find(b=>b.id===cueId);if(!cue||cue.pocketed)return null;
 const dx=Math.cos(angle),dy=Math.sin(angle);let best=null,bestT=Infinity;
 for(const b of balls){if(b.id===cueId||b.pocketed||(state?.mode==="fourball"&&b.id===3-cueId))continue;const ox=b.x-cue.x,oy=b.y-cue.y,t=ox*dx+oy*dy;if(t<=0)continue;const perp=Math.abs(ox*dy-oy*dx);if(perp<=R*2){const hit=t-Math.sqrt(Math.max(0,(R*2)**2-perp**2));if(hit<bestT){bestT=hit;best=b}}}
 if(!best)return {firstHit:null,cuePath:null,objectPath:null};
 const contact=Math.max(0,bestT),cx=cue.x+dx*contact,cy=cue.y+dy*contact;
 // 충돌 순간의 두 공 중심을 잇는 법선으로 실제 반발 방향을 계산.
 const nx=best.x-cx,ny=best.y-cy,nd=Math.hypot(nx,ny)||1,nux=nx/nd,nuy=ny/nd;
 const normalSpeed=dx*nux+dy*nuy;
 // 서버와 같은 공 반발계수(.94), 같은 질량의 충돌 근사.
 const impulse=Math.max(0,normalSpeed)*(1+.96)/2;
 let outX=dx-impulse*nux,outY=dy-impulse*nuy,outLen=Math.hypot(outX,outY);
 if(outLen>.035){outX/=outLen;outY/=outLen}else{outX=outY=0}
 return {firstHit:best.id,cuePath:{x:cx,y:cy,dx:outX,dy:outY},objectPath:{x:best.x+nux*(R*2),y:best.y+nuy*(R*2),dx:nux,dy:nuy}};
}
function strokePath(points,color,width,dash){if(!points||points.length<2)return;ctx.save();ctx.beginPath();ctx.moveTo(points[0][0],points[0][1]);for(let i=1;i<points.length;i++)ctx.lineTo(points[i][0],points[i][1]);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash||[]);ctx.lineCap="round";ctx.lineJoin="round";ctx.stroke();ctx.restore()}
function drawAim(){
 if(!drag||!start||!current||!state||state.turn!==socket.id||shotLocked)return;
 const cueId=state?.mode==="fourball"?(state.cueByPlayer?.[socket.id]??0):0;const cue=balls.find(b=>b.id===cueId);if(!cue||cue.pocketed)return;
 const dx=start.x-current.x,dy=start.y-current.y,dist=Math.hypot(dx,dy);if(dist<2)return;
 const a=Math.atan2(dy,dx),ux=Math.cos(a),uy=Math.sin(a),pull=clamp(dist*.22,0,38);
 const own=state.groups?.[socket.id],hit=predicted?.firstHit==null?null:balls.find(b=>b.id===predicted.firstHit);
 const illegal=!!(own&&hit&&((own==="solid"&&hit.type==="stripe")||(own==="stripe"&&hit.type==="solid")));
 ctx.save();
 // 큐를 당기는 동안 수구의 진행 방향을 항상 표시한다. 첫 충돌이 없어도 쿠션 직전까지 안내한다.
 let aimDistance=760;
 if(hit){const ox=hit.x-cue.x,oy=hit.y-cue.y,proj=ox*ux+oy*uy,perp=Math.abs(ox*uy-oy*ux);if(proj>0&&perp<=R*2)aimDistance=Math.max(0,proj-Math.sqrt(Math.max(0,(R*2)**2-perp**2)));}
 else {const tx=ux>0?(835-cue.x)/ux:ux<0?(65-cue.x)/ux:Infinity,ty=uy>0?(435-cue.y)/uy:uy<0?(65-cue.y)/uy:Infinity;aimDistance=Math.min(tx>0?tx:Infinity,ty>0?ty:Infinity,760);}
 ctx.beginPath();ctx.moveTo(cue.x+ux*(R+2),cue.y+uy*(R+2));ctx.lineTo(cue.x+ux*Math.max(R+3,aimDistance),cue.y+uy*Math.max(R+3,aimDistance));ctx.strokeStyle="#fff4c5";ctx.lineWidth=2.2;ctx.setLineDash([8,6]);ctx.shadowColor="#fff0a0";ctx.shadowBlur=7;ctx.stroke();ctx.setLineDash([]);ctx.shadowBlur=0;
 if(state.mode==="fourball"){
  ctx.save();ctx.beginPath();ctx.moveTo(cue.x+ux*(R+3),cue.y+uy*(R+3));
  const rayEnd=hit?Math.max(R+4,Math.hypot(hit.x-cue.x,hit.y-cue.y)-R):150;
  ctx.lineTo(cue.x+ux*rayEnd,cue.y+uy*rayEnd);ctx.strokeStyle="#b9f4d8e8";ctx.lineWidth=2.3;ctx.setLineDash([7,6]);ctx.shadowColor="#69e0b4";ctx.shadowBlur=7;ctx.stroke();ctx.restore();
 }
 if(hit){
  // 11 canvas pixels are approximately 3cm on this table.
  const cueGuideLength=41.25,objectGuideLength=27.5,guide=predicted; // 수구 경로 표시선을 기존보다 1.5배 연장
  if(guide?.cuePath&&Math.hypot(guide.cuePath.dx,guide.cuePath.dy)>.05){
   const p=guide.cuePath,ex=p.x+p.dx*cueGuideLength,ey=p.y+p.dy*cueGuideLength;
   const hitDistance=Math.hypot(hit.x-cue.x,hit.y-cue.y)-R;
   ctx.beginPath();ctx.moveTo(cue.x+ux*hitDistance,cue.y+uy*hitDistance);ctx.lineTo(p.x,p.y);
   ctx.strokeStyle="#f4f0c2";ctx.lineWidth=2.1;ctx.setLineDash([5,4]);ctx.shadowColor="#f5e7a1";ctx.shadowBlur=5;ctx.stroke();
   ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(ex,ey);ctx.strokeStyle="#f4f0c2";ctx.lineWidth=2.6;ctx.setLineDash([3,3]);ctx.stroke();
   ctx.setLineDash([]);ctx.shadowBlur=0;ctx.beginPath();ctx.arc(p.x,p.y,2.7,0,Math.PI*2);ctx.fillStyle="#fff2b5";ctx.fill();
  }
  const op=guide?.objectPath||{x:hit.x+ux*(R*2),y:hit.y+uy*(R*2),dx:ux,dy:uy};
  ctx.beginPath();ctx.moveTo(op.x,op.y);ctx.lineTo(op.x+op.dx*objectGuideLength,op.y+op.dy*objectGuideLength);
  ctx.strokeStyle=illegal?"#ff7278":"#8df0bd";ctx.lineWidth=2.6;ctx.lineCap="round";ctx.setLineDash([3,3]);ctx.shadowColor=illegal?"#ff3949":"#72f0a5";ctx.shadowBlur=6;ctx.stroke();
  ctx.setLineDash([]);ctx.shadowBlur=0;ctx.beginPath();ctx.arc(op.x,op.y,2.8,0,Math.PI*2);ctx.fillStyle=illegal?"#ff9a9f":"#d5ffe8";ctx.fill();
 }
 const back=R+pull+5,len=116,x1=cue.x-ux*back,y1=cue.y-uy*back,x2=x1-ux*len,y2=y1-uy*len;
 const grad=ctx.createLinearGradient(x2,y2,x1,y1);grad.addColorStop(0,"#b88a55");grad.addColorStop(.22,"#e5c18b");grad.addColorStop(.78,"#f0d6a5");grad.addColorStop(1,"#8b6039");
 ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x1,y1);ctx.strokeStyle=grad;ctx.lineWidth=5;ctx.lineCap="round";ctx.stroke();
 ctx.beginPath();ctx.moveTo(x1+ux*4,y1+uy*4);ctx.lineTo(x1+ux*10,y1+uy*10);ctx.strokeStyle="#f4eee0";ctx.lineWidth=2.5;ctx.stroke();ctx.restore();
 const pct=clamp(dist/130,0,1),power=localMax?18:clamp(dist*.135,1,18);
 ctx.save();rr(ctx,330,475,240,9,5);ctx.fillStyle="#071a12";ctx.fill();const pg=ctx.createLinearGradient(330,0,570,0);pg.addColorStop(0,"#8ccf8b");pg.addColorStop(1,"#e5d77a");rr(ctx,332,477,236*pct,5,3);ctx.fillStyle=pg;ctx.fill();ctx.fillStyle="#e9f4e8";ctx.font="700 10px sans-serif";ctx.textAlign="center";ctx.fillText("POWER · "+Math.round(power/18*100)+"%",450,468);ctx.restore();
}
function placementInvalid(p){return p.x<65||p.x>835||p.y<65||p.y>435||balls.some(b=>b.id!==(state?.cueByPlayer?.[socket.id]??0)&&!b.pocketed&&Math.hypot(p.x-b.x,p.y-b.y)<R*2+2)}
function drawPlacement(){if(!state||state.ballInHand!==socket.id)return;ctx.save();ctx.strokeStyle="#a8f4d7aa";ctx.lineWidth=2;ctx.setLineDash([6,6]);rr(ctx,65,65,770,370,10);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle="#d9fff0";ctx.font="bold 13px sans-serif";ctx.textAlign="center";ctx.fillText("빈 곳을 클릭해 흰 공 배치",450,82);if(placementPoint){const p=placementPoint,invalid=placementInvalid(p);ctx.globalAlpha=.55;ctx.beginPath();ctx.arc(p.x,p.y,R,0,Math.PI*2);ctx.fillStyle=invalid?"#ff7272":"#f4fff8";ctx.fill();ctx.globalAlpha=1;ctx.setLineDash([3,3]);ctx.strokeStyle=invalid?"#ff9b9b":"#a8f4d7";ctx.lineWidth=2;ctx.stroke()}ctx.restore()}
function drawTimerAndScore(){
 if(!state||state.status!=="playing")return;
 const remaining=state.turnDeadline?Math.max(0,Math.ceil((state.turnDeadline-Date.now())/1000)):30;
 ctx.save();ctx.textAlign="center";ctx.font="800 17px sans-serif";ctx.fillStyle=remaining<=5?"#ffaaa5":"#f2f7e9";ctx.shadowColor="#06120dcc";ctx.shadowBlur=5;ctx.fillText("남은 시간 "+remaining+"초",450,67);ctx.restore();
 const flash=state.scoreFlash;
 if(flash&&Date.now()-flash.at<1900){
  const alpha=1-Math.max(0,Date.now()-flash.at)/1900;
  ctx.save();ctx.globalAlpha=alpha;ctx.textAlign="center";ctx.font="900 30px sans-serif";ctx.fillStyle="#ffe58c";ctx.shadowColor="#241b08";ctx.shadowBlur=12;ctx.fillText(flash.text,450,112);ctx.restore();
 }
}
function drawResult(){if(!state||state.status!=="finished")return;ctx.save();ctx.fillStyle="#06120dcc";ctx.fillRect(0,0,W,H);const win=state.winner===socket.id;rr(ctx,270,178,360,144,22);ctx.fillStyle="#10251f";ctx.fill();ctx.strokeStyle=win?"#76e5b5":"#e17b83";ctx.lineWidth=2;ctx.stroke();ctx.textAlign="center";ctx.fillStyle=win?"#8cf0c3":"#ff9ba2";ctx.font="900 52px sans-serif";ctx.fillText(win?"WIN":"LOSE",450,245);ctx.fillStyle="#e6f2ed";ctx.font="600 14px sans-serif";ctx.fillText(win?"멋진 승리야!":"다음 판에서 다시 도전해 봐.",450,282);ctx.restore()}
function draw(){
 raf=0;ctx.drawImage(tableLayer,0,0);
 if(drag)drawAim();drawPlacement();
 const alpha=state?.shotInProgress?clamp((performance.now()-snapshotAt)/24,0,1):1;
 const displayBalls=balls.map((b,i)=>{const p=previousBalls[i]&&previousBalls[i].id===b.id?previousBalls[i]:b;return {...b,x:p.x+(b.x-p.x)*alpha,y:p.y+(b.y-p.y)*alpha}});
 for(const b of displayBalls){const prev=lastDrawPositions[b.id];if(prev){const dx=b.x-prev.x,dy=b.y-prev.y,dist=Math.hypot(dx,dy);if(dist>.01)rollAngles[b.id]=(rollAngles[b.id]||0)+dist/R}lastDrawPositions[b.id]={x:b.x,y:b.y};}
 displayBalls.forEach(drawBall);drawVisualEffects();drawShotFeedback();drawTimerAndScore();drawResult();
 // Keep rendering between server snapshots so movement stays smooth at the display refresh rate.
 if(state?.shotInProgress||visualEffects.length||shotFeedback)raf=requestAnimationFrame(draw);
}
function drawVisualEffects(){
 const now=performance.now();visualEffects=visualEffects.filter(e=>now-e.born<(e.type==="impact"?230:520));
 for(const e of visualEffects){const t=clamp((now-e.born)/(e.type==="impact"?230:520),0,1);ctx.save();ctx.globalAlpha=1-t;const x=e.x+(e.tx-e.x)*t*.72,y=e.y+(e.ty-e.y)*t*.72;if(e.type==="impact"){ctx.beginPath();ctx.arc(x,y,4+14*t,0,Math.PI*2);ctx.strokeStyle="#fff0b6";ctx.lineWidth=2.2*(1-t)+.5;ctx.shadowColor="#fff0b6";ctx.shadowBlur=9;ctx.stroke();}else{ctx.beginPath();ctx.arc(x,y,R*(1-t*.78),0,Math.PI*2);ctx.fillStyle=e.id===8?"#34383d":e.id===1||e.id===2?"#d83b3b":"#e8d49a";ctx.shadowColor="#fff0b0";ctx.shadowBlur=10*(1-t);ctx.fill();ctx.beginPath();ctx.arc(e.tx,e.ty,7+18*t,0,Math.PI*2);ctx.strokeStyle="#f5dba8";ctx.lineWidth=2;ctx.stroke();}ctx.restore();}
}
function drawShotFeedback(){if(!shotFeedback)return;const t=(performance.now()-shotFeedback.born)/190;if(t>=1){shotFeedback=null;return;}const cue=balls.find(b=>b.id===shotFeedback.cueId);if(!cue)return;const a=shotFeedback.angle,ux=Math.cos(a),uy=Math.sin(a),back=(1-t)*Math.min(17,5+shotFeedback.power*.65);ctx.save();ctx.globalAlpha=1-t;ctx.beginPath();ctx.moveTo(cue.x-ux*(R+back),cue.y-uy*(R+back));ctx.lineTo(cue.x-ux*(R+back+76),cue.y-uy*(R+back+76));ctx.strokeStyle="#e9c58f";ctx.lineWidth=5;ctx.lineCap="round";ctx.shadowColor="#ffd99c";ctx.shadowBlur=7;ctx.stroke();ctx.restore();}
function playEffectTone(freq,duration,volume){try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;if(!audioContext)audioContext=new AC();if(audioContext.state==="suspended")audioContext.resume();const osc=audioContext.createOscillator(),gain=audioContext.createGain(),now=audioContext.currentTime;osc.type="triangle";osc.frequency.setValueAtTime(freq,now);osc.frequency.exponentialRampToValueAtTime(Math.max(35,freq*.48),now+duration);gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(volume,now+.004);gain.gain.exponentialRampToValueAtTime(.0001,now+duration);osc.connect(gain);gain.connect(audioContext.destination);osc.start(now);osc.stop(now+duration+.01);}catch{}}
function playCueImpact(){playEffectTone(125,.11,.11)}
function scheduleDraw(){if(!raf)raf=requestAnimationFrame(draw)}
function point(e){const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)*W/r.width,y:(e.clientY-r.top)*H/r.height}}
function dragPoint(e){return point(e)}
canvas.addEventListener("pointerdown",e=>{if(!state||state.status!=="playing"||state.turn!==socket.id||shotLocked)return;const p=point(e);if(state.ballInHand===socket.id){placementPoint=p;if(placementInvalid(p)){toast("테이블 안의 다른 공과 겹치지 않는 곳을 골라줘.");scheduleDraw();return}placementPoint=null;socket.emit("placeCue",p);scheduleDraw();return}const cueId=state.mode==="fourball"?(state.cueByPlayer?.[socket.id]??0):0;const cue=balls.find(b=>b.id===cueId);if(!cue||cue.pocketed||Math.hypot(p.x-cue.x,p.y-cue.y)>25)return;drag=true;start=p;current=p;predicted=null;try{canvas.setPointerCapture(e.pointerId)}catch{}scheduleDraw()});
canvas.addEventListener("pointermove",e=>{if(!drag){if(state?.ballInHand===socket.id){placementPoint=point(e);scheduleDraw()}return}current=dragPoint(e);const dx=start.x-current.x,dy=start.y-current.y,dist=Math.hypot(dx,dy);predicted=dist>5?predict(Math.atan2(dy,dx),localMax?18:clamp(dist*.135,1,18)):null;scheduleDraw()});
canvas.addEventListener("pointerleave",()=>{if(!drag){placementPoint=null;scheduleDraw()}});
function cancelDrag(){if(!drag)return;drag=false;start=null;current=null;predicted=null;scheduleDraw()}
function release(e){if(!drag)return;const p=dragPoint(e),dx=start.x-p.x,dy=start.y-p.y,dist=Math.hypot(dx,dy);drag=false;if(dist>5&&!shotLocked){const angle=Math.atan2(dy,dx),power=localMax?18:clamp(dist*.135,1,18),cueId=state?.mode==="fourball"?(state.cueByPlayer?.[socket.id]??0):0;shotFeedback={angle,power,cueId,born:performance.now()};playCueImpact();shotLocked=true;socket.emit("shoot",{angle,power})}start=null;current=null;predicted=null;scheduleDraw()}
canvas.addEventListener("pointerup",release);
window.addEventListener("pointerup",release);
canvas.addEventListener("pointercancel",cancelDrag);
canvas.addEventListener("lostpointercapture",cancelDrag);
scheduleDraw();

setInterval(scheduleDraw,250);
