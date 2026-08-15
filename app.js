(() => {
'use strict';

const canvas = document.getElementById('game');
const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
if (!gl) {
  document.body.innerHTML = '<div style="padding:30px;font-family:sans-serif">このブラウザではWebGLを利用できません。</div>';
  return;
}

const UI = {
  startScreen: document.getElementById('startScreen'), startBtn: document.getElementById('startBtn'),
  menu: document.getElementById('menu'), menuBtn: document.getElementById('menuBtn'), closeMenu: document.getElementById('closeMenu'), resumeBtn: document.getElementById('resumeBtn'),
  saveBtn: document.getElementById('saveBtn'), newWorldBtn: document.getElementById('newWorldBtn'), resetBtn: document.getElementById('resetBtn'),
  coords: document.getElementById('coords'), toast: document.getElementById('toast'), hotbar: document.getElementById('hotbar'),
  breakBtn: document.getElementById('breakBtn'), placeBtn: document.getElementById('placeBtn')
};

const BLOCKS = [
  null,
  { name:'草', color:[0.36,0.72,0.24] },
  { name:'土', color:[0.48,0.31,0.18] },
  { name:'石', color:[0.47,0.49,0.50] },
  { name:'木', color:[0.47,0.29,0.13] },
  { name:'葉', color:[0.18,0.52,0.20] },
  { name:'砂', color:[0.82,0.74,0.49] },
  { name:'レンガ', color:[0.68,0.28,0.20] }
];
let selectedBlock = 1;

const WORLD = { sx: 28, sy: 16, sz: 28, blocks: new Uint8Array(28*16*28), seed: 1337 };
const idx = (x,y,z) => x + WORLD.sx * (z + WORLD.sz * y);
const inside = (x,y,z) => x>=0&&x<WORLD.sx&&y>=0&&y<WORLD.sy&&z>=0&&z<WORLD.sz;
const getBlock = (x,y,z) => inside(x,y,z) ? WORLD.blocks[idx(x,y,z)] : 0;
const setBlock = (x,y,z,v) => { if (inside(x,y,z)) WORLD.blocks[idx(x,y,z)] = v; };

function hash2(x,z,seed){
  let n = (x*374761393 + z*668265263 + seed*1447) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n ^= n >>> 16;
  return (n >>> 0) / 4294967295;
}
function terrainHeight(x,z){
  const n = hash2(x,z,WORLD.seed)*1.5 + hash2((x>>1)+19,(z>>1)-7,WORLD.seed+99)*1.4;
  return Math.max(2, Math.min(8, Math.floor(3 + Math.sin(x*.32)*.7 + Math.cos(z*.28)*.6 + n)));
}
function generateWorld(seed=Math.floor(Math.random()*999999)){
  WORLD.seed = seed; WORLD.blocks.fill(0);
  for(let x=0;x<WORLD.sx;x++) for(let z=0;z<WORLD.sz;z++){
    const h = terrainHeight(x,z);
    for(let y=0;y<=h;y++){
      let b = y===h ? (h<=3 ? 6 : 1) : y>=h-2 ? 2 : 3;
      setBlock(x,y,z,b);
    }
  }
  for(let x=3;x<WORLD.sx-3;x++) for(let z=3;z<WORLD.sz-3;z++){
    const h=terrainHeight(x,z);
    if(h>3 && hash2(x,z,WORLD.seed+313)>0.965){
      for(let y=1;y<=3;y++) setBlock(x,h+y,z,4);
      for(let dx=-2;dx<=2;dx++) for(let dz=-2;dz<=2;dz++) for(let dy=2;dy<=4;dy++){
        if(Math.abs(dx)+Math.abs(dz)+(dy===4?1:0) <= 4 && getBlock(x+dx,h+dy,z+dz)===0) setBlock(x+dx,h+dy,z+dz,5);
      }
    }
  }
  buildMesh();
  spawnPlayer();
}

const VERT = `
attribute vec3 aPosition;
attribute vec3 aColor;
uniform mat4 uMatrix;
varying vec3 vColor;
varying float vDepth;
void main(){
  gl_Position = uMatrix * vec4(aPosition,1.0);
  vColor = aColor;
  vDepth = gl_Position.z / gl_Position.w;
}`;
const FRAG = `
precision mediump float;
varying vec3 vColor;
varying float vDepth;
void main(){
  float fog = smoothstep(0.30, 1.0, vDepth);
  vec3 sky = vec3(0.48,0.76,0.93);
  gl_FragColor = vec4(mix(vColor, sky, fog*0.70),1.0);
}`;
function shader(type,src){ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
const program = gl.createProgram();
gl.attachShader(program,shader(gl.VERTEX_SHADER,VERT)); gl.attachShader(program,shader(gl.FRAGMENT_SHADER,FRAG)); gl.linkProgram(program);
if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
gl.useProgram(program);
const aPosition=gl.getAttribLocation(program,'aPosition'), aColor=gl.getAttribLocation(program,'aColor'), uMatrix=gl.getUniformLocation(program,'uMatrix');
const buffer=gl.createBuffer();

const FACES = [
  {n:[1,0,0], shade:.82, v:[[1,0,0],[1,1,0],[1,1,1],[1,0,0],[1,1,1],[1,0,1]]},
  {n:[-1,0,0],shade:.68, v:[[0,0,1],[0,1,1],[0,1,0],[0,0,1],[0,1,0],[0,0,0]]},
  {n:[0,1,0], shade:1.05, v:[[0,1,1],[1,1,1],[1,1,0],[0,1,1],[1,1,0],[0,1,0]]},
  {n:[0,-1,0],shade:.55, v:[[0,0,0],[1,0,0],[1,0,1],[0,0,0],[1,0,1],[0,0,1]]},
  {n:[0,0,1], shade:.90, v:[[1,0,1],[1,1,1],[0,1,1],[1,0,1],[0,1,1],[0,0,1]]},
  {n:[0,0,-1],shade:.74, v:[[0,0,0],[0,1,0],[1,1,0],[0,0,0],[1,1,0],[1,0,0]]}
];
let vertexCount=0;
function blockColor(type,x,y,z,shade){
  const c=BLOCKS[type].color; const jitter=.92+hash2(x+y*7,z-y*3,WORLD.seed+type*11)*.14;
  if(type===1 && shade<1){ return [0.42*shade*jitter,0.34*shade*jitter,0.19*shade*jitter]; }
  return c.map(v=>Math.min(1,v*shade*jitter));
}
function buildMesh(){
  const data=[];
  for(let y=0;y<WORLD.sy;y++) for(let z=0;z<WORLD.sz;z++) for(let x=0;x<WORLD.sx;x++){
    const type=getBlock(x,y,z); if(!type) continue;
    for(const f of FACES){
      if(getBlock(x+f.n[0],y+f.n[1],z+f.n[2])) continue;
      const c=blockColor(type,x,y,z,f.shade);
      for(const p of f.v) data.push(x+p[0],y+p[1],z+p[2],c[0],c[1],c[2]);
    }
  }
  const arr=new Float32Array(data); vertexCount=arr.length/6;
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer); gl.bufferData(gl.ARRAY_BUFFER,arr,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(aPosition); gl.vertexAttribPointer(aPosition,3,gl.FLOAT,false,24,0);
  gl.enableVertexAttribArray(aColor); gl.vertexAttribPointer(aColor,3,gl.FLOAT,false,24,12);
}

function perspective(out,fovy,aspect,near,far){
  const f=1/Math.tan(fovy/2), nf=1/(near-far); out.fill(0); out[0]=f/aspect; out[5]=f; out[10]=(far+near)*nf; out[11]=-1; out[14]=2*far*near*nf; return out;
}
function normalize(v){const l=Math.hypot(v[0],v[1],v[2])||1; return [v[0]/l,v[1]/l,v[2]/l]}
function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]}
function lookAt(out,eye,center,up){
  const z=normalize([eye[0]-center[0],eye[1]-center[1],eye[2]-center[2]]); const x=normalize(cross(up,z)); const y=cross(z,x);
  out[0]=x[0];out[1]=y[0];out[2]=z[0];out[3]=0; out[4]=x[1];out[5]=y[1];out[6]=z[1];out[7]=0; out[8]=x[2];out[9]=y[2];out[10]=z[2];out[11]=0;
  out[12]=-(x[0]*eye[0]+x[1]*eye[1]+x[2]*eye[2]); out[13]=-(y[0]*eye[0]+y[1]*eye[1]+y[2]*eye[2]); out[14]=-(z[0]*eye[0]+z[1]*eye[1]+z[2]*eye[2]); out[15]=1; return out;
}
function mul(out,a,b){
  const r=new Float32Array(16); for(let c=0;c<4;c++) for(let row=0;row<4;row++) r[c*4+row]=a[row]*b[c*4]+a[4+row]*b[c*4+1]+a[8+row]*b[c*4+2]+a[12+row]*b[c*4+3]; out.set(r); return out;
}
const proj=new Float32Array(16), view=new Float32Array(16), matrix=new Float32Array(16);

const player={x:WORLD.sx/2,y:9,z:WORLD.sz/2,yaw:0,pitch:-.16,speed:7.0};
function spawnPlayer(){
  const x=Math.floor(WORLD.sx/2), z=Math.floor(WORLD.sz/2); player.x=x+.5; player.z=z+.5; player.y=terrainHeight(x,z)+4.2; player.yaw=0.7; player.pitch=-.25;
}
const keys={};
let pointerLocked=false, dragging=false, lastTouch=null;
function dir(){ const cp=Math.cos(player.pitch); return [Math.sin(player.yaw)*cp,Math.sin(player.pitch),-Math.cos(player.yaw)*cp]; }
function move(dt){
  let fx=Math.sin(player.yaw), fz=-Math.cos(player.yaw), rx=Math.cos(player.yaw), rz=Math.sin(player.yaw); let mx=0,my=0,mz=0;
  if(keys.KeyW||keys.forward){mx+=fx;mz+=fz} if(keys.KeyS||keys.back){mx-=fx;mz-=fz} if(keys.KeyA||keys.left){mx-=rx;mz-=rz} if(keys.KeyD||keys.right){mx+=rx;mz+=rz}
  if(keys.Space||keys.up) my+=1; if(keys.ShiftLeft||keys.ShiftRight||keys.down) my-=1;
  const l=Math.hypot(mx,my,mz)||1, s=player.speed*dt; player.x+=mx/l*s;player.y+=my/l*s;player.z+=mz/l*s;
  player.x=Math.max(.2,Math.min(WORLD.sx-.2,player.x));player.y=Math.max(1.2,Math.min(WORLD.sy+10,player.y));player.z=Math.max(.2,Math.min(WORLD.sz-.2,player.z));
}

function raycast(maxDist=8){
  const d=dir(); let prev=null, lastCell='';
  for(let t=0;t<=maxDist;t+=0.045){
    const px=player.x+d[0]*t, py=player.y+d[1]*t, pz=player.z+d[2]*t;
    const x=Math.floor(px),y=Math.floor(py),z=Math.floor(pz); const key=x+','+y+','+z; if(key===lastCell) continue; lastCell=key;
    if(!inside(x,y,z)){prev={x,y,z};continue}
    const b=getBlock(x,y,z); if(b) return {hit:{x,y,z,b},place:prev}; prev={x,y,z};
  }
  return null;
}
function breakBlock(){ const r=raycast(); if(!r) return toast('届くブロックがありません'); if(r.hit.y===0) return toast('一番下は壊せません'); setBlock(r.hit.x,r.hit.y,r.hit.z,0); buildMesh(); autosave(); toast(BLOCKS[r.hit.b].name+'を壊した'); }
function placeBlock(){ const r=raycast(); if(!r||!r.place||!inside(r.place.x,r.place.y,r.place.z)) return toast('ここには置けません'); if(Math.abs((r.place.x+.5)-player.x)<.6&&Math.abs((r.place.y+.5)-player.y)<1.7&&Math.abs((r.place.z+.5)-player.z)<.6) return toast('自分の場所には置けません'); setBlock(r.place.x,r.place.y,r.place.z,selectedBlock); buildMesh(); autosave(); toast(BLOCKS[selectedBlock].name+'を置いた'); }

let toastTimer; function toast(msg){UI.toast.textContent=msg;UI.toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>UI.toast.classList.remove('show'),1200)}
function renderHotbar(){ UI.hotbar.innerHTML=''; for(let i=1;i<BLOCKS.length;i++){const b=document.createElement('button');b.className='slot'+(i===selectedBlock?' selected':'');b.innerHTML=`<span class="num">${i}</span><span class="cube-icon" style="background:rgb(${BLOCKS[i].color.map(v=>Math.round(v*255)).join(',')})"></span><b>${BLOCKS[i].name}</b>`;b.onclick=()=>{selectedBlock=i;renderHotbar();toast(BLOCKS[i].name+'を選択')};UI.hotbar.appendChild(b)} }

const SAVE_KEY='blockcraft-mini-world-v1';
function saveWorld(show=true){ try{localStorage.setItem(SAVE_KEY,JSON.stringify({seed:WORLD.seed,blocks:Array.from(WORLD.blocks),player:{x:player.x,y:player.y,z:player.z,yaw:player.yaw,pitch:player.pitch}}));if(show)toast('ワールドを保存しました')}catch(e){if(show)toast('保存できませんでした')} }
function autosave(){ clearTimeout(autosave.t); autosave.t=setTimeout(()=>saveWorld(false),350); }
function loadWorld(){
  try{const raw=localStorage.getItem(SAVE_KEY);if(!raw)return false;const s=JSON.parse(raw);if(!s.blocks||s.blocks.length!==WORLD.blocks.length)return false;WORLD.seed=s.seed||1337;WORLD.blocks.set(s.blocks);if(s.player)Object.assign(player,s.player);buildMesh();return true}catch(e){return false}
}
function newWorld(){ generateWorld(Math.floor(Math.random()*999999));saveWorld(false);toast('新しい世界を作りました') }

function resize(){const dpr=Math.min(devicePixelRatio||1,2),w=Math.floor(innerWidth*dpr),h=Math.floor(innerHeight*dpr);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;gl.viewport(0,0,w,h)} }
let last=performance.now();
function frame(now){resize();const dt=Math.min(.035,(now-last)/1000);last=now;move(dt);const d=dir(); perspective(proj,Math.PI/3,canvas.width/canvas.height,.08,70);lookAt(view,[player.x,player.y,player.z],[player.x+d[0],player.y+d[1],player.z+d[2]],[0,1,0]);mul(matrix,proj,view);gl.clearColor(.48,.76,.93,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.useProgram(program);gl.uniformMatrix4fv(uMatrix,false,matrix);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.vertexAttribPointer(aPosition,3,gl.FLOAT,false,24,0);gl.vertexAttribPointer(aColor,3,gl.FLOAT,false,24,12);gl.drawArrays(gl.TRIANGLES,0,vertexCount);UI.coords.textContent=`X ${player.x.toFixed(1)} / Y ${player.y.toFixed(1)} / Z ${player.z.toFixed(1)}`;requestAnimationFrame(frame)}

function openMenu(){UI.menu.classList.add('open');if(document.pointerLockElement)document.exitPointerLock();}
function closeMenuAndResume(){UI.menu.classList.remove('open'); if(matchMedia('(pointer:fine)').matches) canvas.requestPointerLock?.();}
UI.startBtn.addEventListener('click',()=>{UI.startScreen.classList.remove('open');if(matchMedia('(pointer:fine)').matches)canvas.requestPointerLock?.();});
UI.menuBtn.onclick=openMenu; UI.closeMenu.onclick=closeMenuAndResume; UI.resumeBtn.onclick=closeMenuAndResume; UI.saveBtn.onclick=()=>saveWorld(true); UI.newWorldBtn.onclick=()=>{newWorld();UI.menu.classList.remove('open')}; UI.resetBtn.onclick=()=>{localStorage.removeItem(SAVE_KEY);generateWorld(1337);saveWorld(false);UI.menu.classList.remove('open');toast('初期ワールドに戻しました')};

addEventListener('keydown',e=>{keys[e.code]=true;if(/^Digit[1-7]$/.test(e.code)){selectedBlock=Number(e.code.slice(-1));renderHotbar()}if(e.code==='Escape'&&!UI.startScreen.classList.contains('open'))openMenu();});
addEventListener('keyup',e=>{keys[e.code]=false});
document.addEventListener('pointerlockchange',()=>{pointerLocked=document.pointerLockElement===canvas});
document.addEventListener('mousemove',e=>{if(pointerLocked){player.yaw+=e.movementX*.0025;player.pitch-=e.movementY*.0022;player.pitch=Math.max(-1.48,Math.min(1.48,player.pitch));}});
canvas.addEventListener('click',()=>{if(!pointerLocked&&matchMedia('(pointer:fine)').matches&&!UI.startScreen.classList.contains('open')&&!UI.menu.classList.contains('open'))canvas.requestPointerLock?.();});
canvas.addEventListener('mousedown',e=>{if(!pointerLocked)return;if(e.button===0)breakBlock();if(e.button===2)placeBlock();});
canvas.addEventListener('contextmenu',e=>e.preventDefault());

canvas.addEventListener('touchstart',e=>{if(UI.startScreen.classList.contains('open')||UI.menu.classList.contains('open'))return;dragging=true;const t=e.touches[0];lastTouch={x:t.clientX,y:t.clientY};},{passive:false});
canvas.addEventListener('touchmove',e=>{if(!dragging||!lastTouch)return;e.preventDefault();const t=e.touches[0],dx=t.clientX-lastTouch.x,dy=t.clientY-lastTouch.y;player.yaw+=dx*.007;player.pitch-=dy*.007;player.pitch=Math.max(-1.48,Math.min(1.48,player.pitch));lastTouch={x:t.clientX,y:t.clientY};},{passive:false});
canvas.addEventListener('touchend',()=>{dragging=false;lastTouch=null});

document.querySelectorAll('[data-move]').forEach(btn=>{const k=btn.dataset.move;const on=e=>{e.preventDefault();keys[k]=true},off=e=>{e.preventDefault();keys[k]=false};btn.addEventListener('pointerdown',on);btn.addEventListener('pointerup',off);btn.addEventListener('pointercancel',off);btn.addEventListener('pointerleave',off)});
UI.breakBtn.addEventListener('pointerdown',e=>{e.preventDefault();breakBlock()}); UI.placeBtn.addEventListener('pointerdown',e=>{e.preventDefault();placeBlock()});

renderHotbar(); if(!loadWorld()) generateWorld(1337); requestAnimationFrame(frame);
setInterval(()=>saveWorld(false),15000);

if('serviceWorker' in navigator){ addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{})); }
})();
