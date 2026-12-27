import * as THREE from 'three/webgpu';
import { streetZ, avenueX, getLocationLabel } from './city-config.js';
import { REAL_BUILDINGS } from './building-geodata.js';
import { buildCityGrid } from './city-grid.js';
import { buildBoroughs } from './boroughs.js';
import { buildLandmarks } from './landmarks.js';
import { buildCityBlocks } from './buildings.js';
import { buildStreetDetails } from './street-details.js';
import { createTrafficSystem, createHighwayTraffic } from './traffic.js';
import { buildRoadPaint } from './road-paint.js';
import { LightingSystem } from './lighting.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { setupSceneCulling, updateSceneCulling } from './scene-culling.js';

const $ = id => document.getElementById(id);
const V = (x,y,z) => new THREE.Vector3(x,y,z);
const at = (ave,st) => V(avenueX(ave),0,streetZ(st));
const clamp = (x,min,max) => Math.max(min,Math.min(max,x));
const params = new URLSearchParams(location.search);
const low = params.get('quality') !== 'high';
const radius = low ? 1550 : 2600;

// Original, point-to-point ride: Central Park, Midtown, then a long avenue slalom.
const waypoints = [
  ['8',23],['8',110],['5',110],['5',23],['madison',23],['madison',57],
  ['park',57],['park',23],['lex',23],['lex',57],['3',57],['3',23],
  ['2',23],['2',57],['1',57],['1',23]
].map(([a,s])=>at(a,s));

function buildRoute() {
  const pts = [waypoints[0].clone()];
  const line = (a,b) => {
    const n = Math.max(1,Math.ceil(a.distanceTo(b)/3));
    for(let i=1;i<=n;i++) pts.push(a.clone().lerp(b,i/n));
  };
  for(let i=1;i<waypoints.length-1;i++){
    const a=waypoints[i-1],b=waypoints[i],c=waypoints[i+1];
    const r=Math.min(8,a.distanceTo(b)*.2,b.distanceTo(c)*.2);
    const p=b.clone().addScaledVector(a.clone().sub(b).normalize(),r);
    const q=b.clone().addScaledVector(c.clone().sub(b).normalize(),r);
    line(pts.at(-1),p);
    for(let j=1;j<=12;j++){
      const t=j/12,u=1-t;
      pts.push(p.clone().multiplyScalar(u*u).addScaledVector(b,2*u*t).addScaledVector(q,t*t));
    }
  }
  line(pts.at(-1),waypoints.at(-1));
  // Broad-phase roof clearance; conservative bounding-box checks keep a margin around real footprints.
  const cells=new Map(),size=100;
  for(const b of REAL_BUILDINGS){
    for(let x=Math.floor((b.minX-4)/size);x<=Math.floor((b.maxX+4)/size);x++)
      for(let z=Math.floor((b.minZ-4)/size);z<=Math.floor((b.maxZ+4)/size);z++){
        const k=x+','+z;if(!cells.has(k))cells.set(k,[]);cells.get(k).push(b);
      }
  }
  let d=0; const ground=[0];
  for(let i=0;i<pts.length;i++){
    if(i) d+=pts[i].distanceTo(pts[i-1]);
    ground[i]=d;
    const p=pts[i]; let h=12+16*(1+Math.sin(d/78))*.5+20*Math.pow((1+Math.sin(d/390))*.5,3);
    for(const b of cells.get(Math.floor(p.x/size)+','+Math.floor(p.z/size))||[]){
      if(p.x>=b.minX-4&&p.x<=b.maxX+4&&p.z>=b.minZ-4&&p.z<=b.maxZ+4)h=Math.max(h,b.height+9);
    }
    p.y=h;
  }
  // Extend hills around roof clearances rather than adding vertical jumps.
  for(let i=1;i<pts.length;i++) pts[i].y=Math.max(pts[i].y,pts[i-1].y-(ground[i]-ground[i-1])*.45);
  for(let i=pts.length-2;i>=0;i--) pts[i].y=Math.max(pts[i].y,pts[i+1].y-(ground[i+1]-ground[i])*.45);
  const cum=[0];
  for(let i=1;i<pts.length;i++)cum.push(cum[i-1]+pts[i].distanceTo(pts[i-1]));
  function sample(s,out=V(0,0,0)){
    s=clamp(s,0,cum.at(-1)); let a=0,b=cum.length-1;
    while(b-a>1){let m=(a+b)>>1;if(cum[m]<=s)a=m;else b=m;}
    return out.copy(pts[a]).lerp(pts[b],(s-cum[a])/(cum[b]-cum[a]||1));
  }
  return {sample,length:cum.at(-1),pts,cum};
}

function makeTrack(scene,route){
  const chunks=[],railGeo=new THREE.BoxGeometry(1,1,1);
  const railMat=new THREE.MeshStandardMaterial({color:0xff482c,metalness:.3,roughness:.45});
  const tieMat=new THREE.MeshStandardMaterial({color:0x26323d,roughness:.75});
  const supportMat=new THREE.MeshStandardMaterial({color:0x5c7383,roughness:.65});
  const cartMat=new THREE.MeshStandardMaterial({color:0xffbd43,metalness:.3,roughness:.4});
  const dummy=new THREE.Object3D(), yAxis=V(0,1,0);
  function beam(mesh,i,a,b,w,depth=w){
    dummy.position.copy(a).add(b).multiplyScalar(.5);
    dummy.quaternion.setFromUnitVectors(yAxis,b.clone().sub(a).normalize());
    dummy.scale.set(w,a.distanceTo(b)+.025,depth);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
  }
  function sideAt(s,side){
    const p=route.sample(s),f=route.sample(s+1).sub(route.sample(s-1));
    const r=V(f.z,0,-f.x).normalize();return p.addScaledVector(r,side);
  }
  const chunkSize=150, step=2.5;
  for(let start=0;start<route.length;start+=chunkSize){
    const end=Math.min(start+chunkSize,route.length),n=Math.ceil((end-start)/step);
    const g=new THREE.Group();
    const rail=new THREE.InstancedMesh(railGeo,railMat,n*2);
    const ties=new THREE.InstancedMesh(railGeo,tieMat,Math.ceil(n/2));
    const supports=new THREE.InstancedMesh(railGeo,supportMat,Math.ceil(n/16));
    let k=0,j=0;
    for(let i=0;i<n;i++){
      const a=start+(end-start)*i/n,b=start+(end-start)*(i+1)/n;
      for(const [idx,side] of [[0,-.85],[1,.85]])beam(rail,i*2+idx,sideAt(a,side),sideAt(b,side),.16);
      if(i%2===0)beam(ties,k++,sideAt(a,-1.25),sideAt(a,1.25),.23,.24);
      if(i%16===0){let p=route.sample(a);beam(supports,j++,V(p.x,0,p.z),p,.48,.48);}
    }
    for(const mesh of [rail,ties,supports]){mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();g.add(mesh);}
    const centre=route.sample((start+end)*.5);
    g.visible=false;scene.add(g);chunks.push({g,centre});
  }
  const cart=new THREE.Group();
  const box=(size,pos,mat)=>{const m=new THREE.Mesh(railGeo,mat);m.scale.set(...size);m.position.set(...pos);cart.add(m);};
  box([2.1,.34,3.3],[0,.35,0],cartMat);box([2.1,.65,.22],[0,.8,1.4],tieMat);
  box([2.1,.4,.3],[0,.65,-1.4],cartMat);box([.24,.5,2.8],[-.98,.7,0],cartMat);box([.24,.5,2.8],[.98,.7,0],cartMat);
  scene.add(cart);
  const frustum=new THREE.Frustum(),matrix=new THREE.Matrix4(),sphere=new THREE.Sphere();
  return {cart,update(camera){
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix,camera.coordinateSystem);
    let visible=0;
    for(const {g,centre} of chunks){
      sphere.center.copy(centre);sphere.radius=115;
      g.visible=centre.distanceToSquared(camera.position)<(radius+115)**2&&frustum.planes.slice(0,4).every(plane=>plane.distanceToPoint(centre)>=-sphere.radius);
      if(g.visible)visible++;
    }
    return visible;
  },count:chunks.length};
}

async function main(){
  const overlay=$('loading'), status=$('status'),progress=$('load-progress');
  const stage=async(t,p)=>{status.textContent=t;progress.value=p;await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));};
  await stage('Initializing WebGPU…',5);
  const renderer=new THREE.WebGPURenderer({antialias:false,powerPreference:'high-performance',reversedDepthBuffer:true});
  const unavailable='WebGPUが利用できません。GPUアクセラレーションを有効にした最新版のChrome / Edge / Safariで開いてください。';
  if(!navigator.gpu)throw new Error(unavailable);
  try { await renderer.init(); } catch (error) { console.warn(error); throw new Error(unavailable); }
  if(!renderer.backend.isWebGPUBackend)throw new Error(unavailable);
  renderer.setPixelRatio(low ? .7 : Math.min(devicePixelRatio,1));
  renderer.setSize(innerWidth,innerHeight);renderer.shadowMap.enabled=false;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1;
  renderer.lighting=new ClusteredLighting(256,32,28,48);
  $('viewport').append(renderer.domElement);
  const scene=new THREE.Scene(), light=new LightingSystem(scene,renderer);
  light.sunLight.castShadow=false;
  const camera=new THREE.PerspectiveCamera(72,innerWidth/innerHeight,.25,radius);
  await stage('Building Manhattan streets…',15);
  const grid=buildCityGrid(scene);
  await stage('Building boroughs and landmarks…',28);
  const boroughs=buildBoroughs(scene,{sidewalks:grid.sidewalks});
  const landmarks=buildLandmarks(scene);
  await stage('Loading surveyed buildings and window shaders…',44);
  const blocks=buildCityBlocks(scene,landmarks.colliders);
  const colliders=[...landmarks.colliders,...blocks.colliders,...boroughs.colliders,...(grid.colliders||[])];
  await stage('Placing street furniture…',62);
  const street=buildStreetDetails(scene,colliders);
  await stage('Starting traffic and pedestrians…',72);
  const traffic=createTrafficSystem(scene,grid.sidewalks,[...grid.footprints,...street.footprints,...colliders.filter(c=>!c.obb&&(c.minY??0)<3.5)],street.signalIntersections);
  const highway=createHighwayTraffic(scene,grid.highwayLanes);
  buildRoadPaint(scene,traffic.network,grid.roadPaint);
  await stage('Preparing visibility chunks…',83);
  const roots=['ManhattanCityGrid','ManhattanCityBlocks','ManhattanStreetDetails','ManhattanLandmarks','Boroughs','RoadMarkings'].map(n=>scene.getObjectByName(n)).filter(Boolean);
  for(const root of roots)root.traverse(o=>{o.castShadow=false;});
  setupSceneCulling(scene,roots,null);
  await stage('Constructing the mega coaster…',92);
  const route=buildRoute(),track=makeTrack(scene,route);
  $('total').textContent=(route.length/1000).toFixed(1)+' km';
  $('seek').max=route.length; 
  let pos=0,speed=10,playing=true,multiplier=1,chase=false,elapsed=0,last=performance.now(),uiClock=0,frames=0,simClock=0;
  const toggle=()=>{if(pos>=route.length){pos=0;speed=10;playing=true;}else playing=!playing;$('play').textContent=playing?'Pause':'Ride';};
  $('play').onclick=toggle;
  $('restart').onclick=()=>{pos=0;speed=10;playing=true;$('play').textContent='Pause';};
  $('speed').onchange=e=>{multiplier=Number(e.target.value);};
  $('view').onclick=()=>{chase=!chase;$('view').textContent=chase?'Chase view':'Front seat';};
  $('seek').oninput=e=>{pos=Number(e.target.value);speed=10;};
  $('time').onchange=e=>light.applyPreset(e.target.value,true);
  $('quality').value=low?'low':'high';
  $('quality').onchange=e=>{let u=new URL(location.href);u.searchParams.set('quality',e.target.value);location.href=u.href;};
  addEventListener('keydown',e=>{if(e.code==='Space'&&e.target===document.body){e.preventDefault();toggle();}});
  addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
  const dynamic=[traffic.group,highway.group,scene.getObjectByName('StoreClusteredLights'),scene.getObjectByName('StreetClusteredLights'),track.cart].filter(Boolean);
  scene.updateMatrixWorld(true);scene.matrixWorldAutoUpdate=false;
  function pose(){
    const p=route.sample(pos),f=route.sample(pos+4).sub(route.sample(pos-4)).normalize();
    const ahead=route.sample(pos+14), up=V(0,1,0);
    track.cart.position.copy(p);track.cart.quaternion.setFromUnitVectors(V(0,0,-1),f);track.cart.visible=chase;
    camera.position.copy(p).add(V(0,chase?5:1.55,0)).addScaledVector(f,chase?-10:.5);
    camera.up.copy(up);camera.lookAt(ahead.add(V(0,1.55,0)));camera.updateMatrixWorld(true);
    return {p,f};
  }
  pose();
  let firstFrame=true;
  renderer.setAnimationLoop(now=>{
    const real=Math.max(0,(now-last)/1000);last=now;const dt=Math.min(real,.05);elapsed+=dt;
    if(playing){
      const a=route.sample(pos),b=route.sample(pos+12),c=route.sample(pos+24);
      const t1=b.clone().sub(a).normalize(),t2=c.clone().sub(b).normalize();
      const turn=1-clamp(t1.dot(t2),-1,1);
      const goal=clamp(24-32*t1.y-45*turn,7,38);
      speed+=(goal-speed)*Math.min(1,dt*2);
      pos=Math.min(route.length,pos+speed*multiplier*dt);
      if(pos===route.length){playing=false;$('play').textContent='Ride again';}
    }
    const {p}=pose();
    const visible=track.update(camera);
    simClock+=dt;
    if(simClock>=1/30){const step=Math.min(simClock,.07);simClock=0;
      street.signalClock.value=elapsed;
      traffic.update(step,elapsed,camera.position,null,'coaster',camera);
      if(!low)highway.update(step,camera,null,'coaster');
      else highway.group.visible=false;
      blocks.update(p.x,p.z);blocks.updateLights?.(camera);street.update?.(camera);
      boroughs.update?.(elapsed);
      for(const root of dynamic)root.updateMatrixWorld(true);
    }
    updateSceneCulling(camera.position);light.update(camera.position);
    try { renderer.render(scene,camera); } catch(error) {
      renderer.setAnimationLoop(null); overlay.hidden=false; status.textContent='描画エラー: '+(error.message||error); console.error(error); return;
    }
    if(firstFrame){firstFrame=false;overlay.hidden=true;progress.value=100;}
    frames++;uiClock+=real;
    if(uiClock>=.25){
      const fps=Math.round(frames/uiClock);frames=0;uiClock=0;
      $('fps').textContent=fps+' fps';
      $('kmh').textContent=Math.round(playing?speed*3.6:0);
      $('alt').textContent=Math.round(p.y)+' m';
      $('distance').textContent=(pos/1000).toFixed(2)+' km';
      $('place').textContent=getLocationLabel(p.x,p.z);
      $('chunks').textContent=visible+' / '+track.count+' track chunks';
      $('seek').value=pos;
    }
  });
}
main().catch(e=>{console.error(e);$('loading').hidden=false;$('status').textContent=e.message||String(e);});
