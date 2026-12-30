// SPDX-License-Identifier: Apache-2.0
import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AgentProfile } from "../../types/nubi";
import type { AccessoryKind } from "../NubiMascot";
import { makePartner, missionRig, type Mission } from "./mission";

export type Lighting = "sunrise" | "day" | "sunset" | "night";
export type Studio = {
  lighting: Lighting;
  accent: string;
  accessory: AccessoryKind;
  mission: Mission;
  partner?: AgentProfile;
};

const skies: Record<Lighting, string[]> = {
  sunrise: ["#b4bee9","#f9cce6","#ffe6bb","#fff0ca","#f99795"],
  day: ["#87b5ff","#bbcbfc","#fce3e2","#fff7ef","#dba9da"],
  sunset: ["#949ae8","#ebb6de","#ffcf9c","#ffedc8","#e293ab"],
  night: ["#221e59","#615596","#de99b6","#a999d6","#5e559a"],
};

let asset: Promise<ArrayBuffer> | undefined;
function office() {
  asset ??= fetch("/models/cloud-office.glb").then(r=>{
    if (!r.ok) throw Error("Office unavailable");
    return r.arrayBuffer();
  }).catch(error=>{asset=undefined;throw error;});
  return asset.then(bytes=>new GLTFLoader().parseAsync(bytes.slice(0),""));
}

function skyTexture(light: Lighting) {
  const c=document.createElement("canvas");
  c.width=c.height=768;
  const ctx=c.getContext("2d")!;
  const [top,middle,bottom,cloud,shadow]=skies[light];
  const sky=ctx.createLinearGradient(0,0,0,768);
  sky.addColorStop(0,top); sky.addColorStop(.45,middle); sky.addColorStop(.89,bottom);
  ctx.fillStyle=sky;ctx.fillRect(0,0,768,768);
  const night=light==="night";
  let state=47;
  const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  if (night) {
    ctx.fillStyle="#fff6cd";
    for(let i=0;i<152;i++){
      ctx.beginPath();ctx.arc(rand()*768,rand()*575,rand()*1.81,0,Math.PI*2);ctx.fill();
    }
    ctx.shadowBlur=43;ctx.shadowColor="#fff5ae";
    ctx.beginPath();ctx.arc(511,309,45,0,Math.PI*2);ctx.fill();
    ctx.shadowBlur=0;
  }
  for(let j=0;j<10;j++){
    const cx=rand()*666+28, cy=rand()*248+128;
    for(let k=0;k<12;k++){
      ctx.fillStyle=cloud+"26";
      ctx.beginPath();ctx.ellipse(cx+rand()*123,cy+rand()*31,rand()*57,rand()*13,0,0,2*Math.PI);ctx.fill();
    }
  }
  for(let j=0;j<4;j++) {
    const y=434+j*87;
    for(let i=0;i<25;i++){
      const x=i*35-60;
      const r=41+rand()*86;
      const cy=y+Math.cos(i*.55+j)*46+rand()*25;
      const glow=ctx.createRadialGradient(x+r*.46,cy-r*.74,1,x,cy,r*1.5);
      glow.addColorStop(0,cloud);glow.addColorStop(.45,night?"#938acb":"#ffe0db");
      glow.addColorStop(1,shadow);
      ctx.beginPath();ctx.arc(x,cy,r,0,2*Math.PI);ctx.fillStyle=glow;ctx.fill();
    }
  }
  const texture = new T.CanvasTexture(c);
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
}

function contact() {
  const c=document.createElement("canvas");c.width=c.height=128;
  const ctx=c.getContext("2d")!;
  const g=ctx.createRadialGradient(64,64,8,64,64,64);
  g.addColorStop(0,"#ffffff");g.addColorStop(.44,"#ffffff88");g.addColorStop(1,"#ffffff00");
  ctx.fillStyle=g;ctx.fillRect(0,0,128,128);
  return new T.CanvasTexture(c);
}

function releaseRoom(group:T.Object3D) {
  group.traverse(part=>{
    if(part instanceof T.Mesh) {
      part.geometry.dispose();
      part.material.map?.dispose();
      part.material.dispose();
    }
  });
}

// Texture coordinates are computed from the bentwood and velvet meshes after
// Blender groups the static pieces. Nothing external is loaded at runtime.
function surface(wood:boolean) {
  const data=new Uint8Array(256*256);
  let seed=1227;
  for(let i=0;i<data.length;i++) {
    const x=i%256, y=Math.floor(i/256);
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=seed/4294967296;
    const vein=Math.sin(.57*y+.91*Math.sin(.025*x+Math.sin(.245*y)));
    data[i]=wood?145+vein*36+noise*49:noise*255;
  }
  const tex=new T.DataTexture(data,256,256,T.RedFormat);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.minFilter=T.LinearMipmapLinearFilter;
  tex.magFilter=T.LinearFilter;
  tex.generateMipmaps=true;tex.needsUpdate=true;
  return tex;
}

export function mountStudio(canvas:HTMLCanvasElement, initial:Studio, ready:()=>void, fail:()=>void) {
  const renderer=new T.WebGLRenderer({canvas,alpha:false,antialias:true,powerPreference:"low-power"});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.setClearColor("#f2ccdc");
  const scene=new T.Scene();
  const camera=new T.PerspectiveCamera(25.26,2,.12,16);
  camera.position.set(0,1.869,5.38);
  camera.lookAt(0,1.167,0);
  const hemi = new T.HemisphereLight("#fff5fc","#f5ae93",1.85);
  const key = new T.DirectionalLight("#fff1e1",2.14);
  key.position.set(2.4,4.56,3.75);
  key.target.position.set(0,1,0);
  key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{top:2.36,bottom:-2.36,left:-3.39,right:3.39,near:.4,far:13});
  key.shadow.bias=-.00032;
  key.shadow.normalBias=.008;
  key.shadow.radius=4;
  const rim=new T.DirectionalLight("#ffe8db",2.39);
  rim.position.set(1.43,2.331,-2.56);
  const windowLight=new T.PointLight("#ffdfbc",3,4,1.72);
  windowLight.position.set(.73,1.83,-.989);
  const lamp=new T.PointLight("#ffbc59",.56,1.78,1.7);
  lamp.position.set(-2.22,1,-.46);
  const bounce=new T.DirectionalLight("#ffd1ef",.594);
  bounce.position.set(-2.55,1.23,.71);
  scene.add(hemi,key,key.target,rim,windowLight,lamp,bounce);
  const wood=surface(true), velvet=surface(false), shade=contact();
  const contactShadows=new T.Group();
  scene.add(contactShadows);
  function shadow(x:number,y:number,z:number,w:number,h:number,opacity:number){
    const part=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({
      transparent:true,map:shade,color:"#59243c",opacity,depthWrite:false,
    }));
    part.rotation.x=-Math.PI*.5;part.position.set(x,y,z);contactShadows.add(part);
    return part;
  }
  const petShade=shadow(-.184,.426,.134,1.51,1.05,.57);
  shadow(1.54,.565,.305,.981,.76,.41);
  shadow(2.197,.566,.352,.765,.639,.445);
  shadow(1.811,.565,-.554,.745,.538,.535);
  shadow(-2.28,.719,-.755,.626,.488,.46);
  shadow(-1.604,.719,-.755,.545,.435,.456);
  const cursor=new T.Vector2(),target=new T.Vector2();
  const reduce=window.matchMedia("(prefers-reduced-motion: reduce)");
  let disposed=false,visible=true,loaded=false,raf=0,last=-1000,start=performance.now(),greeting=-3000;
  let state=initial;
  let room:T.Group|undefined, sky:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>|undefined;
  let plush:ReturnType<typeof missionRig>|undefined, partner:ReturnType<typeof makePartner>|undefined;
  const settings=(next:Studio)=>{
    const night=next.lighting==="night";
    const dawn=next.lighting==="sunrise", dusk=next.lighting==="sunset";
    hemi.intensity=night?1.18:1.816;
    hemi.color.set(night?"#adb3ff":"#fff5fc");
    key.intensity=night?1.204:2.186;
    key.color.set(night?"#ffdeed":dusk?"#ffdebb":"#fff0e1");
    rim.color.set(night?"#96afff":dawn?"#ffc4be":dusk?"#ffb1a2":"#ffe2ca");
    windowLight.intensity=night?1.45:2.39;
    windowLight.color.set(night?"#aabaff":dusk?"#ffb395":"#ffdfbc");
    lamp.intensity=night?1.261:.58;
    if (sky) {
      sky.material.map?.dispose();
      sky.material.map=skyTexture(next.lighting);
      sky.material.emissiveMap=sky.material.map;
      sky.material.color.set("#000000");
      sky.material.emissive.set("#ffffff");
      sky.material.emissiveIntensity=1;
      sky.material.needsUpdate=true;
    }
  };
  function draw(now:number) {
    raf=0;
    if(disposed||!visible||document.hidden||!loaded||!plush)return;
    const still=reduce.matches;
    if(still||now-last>=1000/25) {
      last=now;
      const t=still?.35:(now-start)/1000;
      cursor.lerp(still?new T.Vector2():target,.168);
      const greet=still?0:Math.max(0,1-(now-greeting)/1750);
      const jump=plush.pose(t,cursor,greet);
      const together=!!partner;
      const pairScale=camera.aspect<1.38?.771:.894;
      plush.root.scale.setScalar(together?pairScale:1);
      plush.root.position.x=together?-.437:camera.aspect<1.38?0:-.164;
      if(together)plush.root.position.y-=(1-pairScale)*.787;
      petShade.material.opacity=.58-jump*1.491;
      petShade.position.x=plush.root.position.x;
      if(partner) {
        partner.root.scale.setScalar(pairScale*.754);
        partner.root.position.set(.512,.401+pairScale*.568+.018*Math.sin(t*4.13),.009);
        partner.root.rotation.y=-.464;
        partner.head.rotation.z=-.091+.106*Math.sin(t*2.69);
        partner.arms[0].rotation.z=-1.791+.188*Math.sin(t*4.55);
      }
      try { renderer.render(scene,camera); } catch { fail();return; }
      if(canvas.dataset.rendered!=="true"){
        canvas.dataset.rendered="true";ready();
      }
    }
    if(!still)raf=requestAnimationFrame(draw);
  }
  function startFrame(){
    if(!raf&&!disposed){last=-1000;raf=requestAnimationFrame(draw);}
  }
  function resize() {
    const {width,height}=canvas.getBoundingClientRect();
    if(width<2||height<2)return;
    camera.aspect=width/height;
    camera.fov=25.26*Math.max(1, .902/camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(1.6,window.devicePixelRatio,1590/width));
    renderer.setSize(width,height,false);
    startFrame();
  }
  function update(next:Studio) {
    if(!plush||next.mission!==state.mission||next.accent!==state.accent||next.accessory!==state.accessory) {
      if(plush){scene.remove(plush.root);plush.dispose();}
      plush=missionRig(next.mission,next.accent,next.accessory,canvas.clientWidth>505);
      scene.add(plush.root);
      start=performance.now();
    }
    if(next.partner?.id!==state.partner?.id || next.mission!==state.mission || !partner) {
      if(partner){scene.remove(partner.root);partner.dispose();partner=undefined;}
      if(next.mission==="collaborating"&&next.partner){
        partner=makePartner(next.partner);
        scene.add(partner.root);
      }
    }
    if(next.lighting!==state.lighting)settings(next);
    state=next;
    startFrame();
  }
  function pointer(event:PointerEvent) {
    const bounds=canvas.getBoundingClientRect();
    target.set(T.MathUtils.clamp((event.clientX-bounds.left)/bounds.width*2-1,-1,1),
      T.MathUtils.clamp(1-(event.clientY-bounds.top)/bounds.height*2,-1,1));
  }
  function greet(){greeting=performance.now();startFrame();}
  const observer=new ResizeObserver(resize);
  const visibility=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;startFrame();});
  observer.observe(canvas);visibility.observe(canvas);
  window.addEventListener("pointermove",pointer);
  document.addEventListener("visibilitychange",startFrame);
  reduce.addEventListener("change",startFrame);
  canvas.addEventListener("webglcontextlost",fail);
  resize();settings(initial);update(initial);
  office().then(asset=>{
    if(disposed){releaseRoom(asset.scene);return;}
    room=asset.scene;
    room.traverse(part=>{
      if(!(part instanceof T.Mesh))return;
      const m=part.material as T.MeshStandardMaterial;
      const name=m.name;
      part.castShadow=part.receiveShadow=!["Sky","StarBulb","CloudBulb","BlushPlaster"].includes(name);
      if(name==="Sky")sky=part;
      const timber=["Bark","Oak","Honey","OakInside","WoodEdge"].includes(name);
      const fabric=["Violet","Lavender","Seat","Satin","Piping","BlushPlaster","Lilac"].includes(name);
      if(timber||fabric||name==="Sky"){
        const p=part.geometry.attributes.position;
        const uv=new Float32Array(p.count*2);
        for(let i=0;i<p.count;i++) {
          const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
          if(name==="Sky"){
            uv[i*2]=(x-.61)/2.19+.5;uv[i*2+1]=(y-1.84)/2.19+.5;
          }else{
            uv[i*2]=x*1.62+.31*z;uv[i*2+1]=y*1.54+z*1.41;
          }
        }
        part.geometry.setAttribute("uv",new T.BufferAttribute(uv,2));
        if(timber||fabric){
          m.bumpMap=timber?wood:velvet;
          m.bumpScale=timber?.055:.041;
          m.needsUpdate=true;
        }
      }
      if(name==="Seat")m.color.set(state.accent).lerp(new T.Color("#e8acc8"),.384);
    });
    scene.add(room);
    settings(state);loaded=true;start=performance.now();startFrame();
  }).catch(()=>{if(!disposed)fail();});
  return {update,greet,dispose(){
    disposed=true;cancelAnimationFrame(raf);
    observer.disconnect();visibility.disconnect();
    window.removeEventListener("pointermove",pointer);
    document.removeEventListener("visibilitychange",startFrame);
    reduce.removeEventListener("change",startFrame);
    canvas.removeEventListener("webglcontextlost",fail);
    if(room)releaseRoom(room);
    releaseRoom(contactShadows);
    wood.dispose();velvet.dispose();
    plush?.dispose();partner?.dispose();key.shadow.dispose();
    renderer.dispose();
  }};
}
