// SPDX-License-Identifier: Apache-2.0
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { AgentProfile } from "../../types/nubi";
import { sculptCompanion } from "../companion3d";
import { describeAvatar, faceParts, type AccessoryKind, type MascotActivity } from "../NubiMascot";

export type Mission = "available" | "research" | "coding" | "thinking" | "approval"
  | "complete" | "error" | "sleeping" | "collaborating";

const expression: Record<Mission, MascotActivity> = {
  available: "idle", research: "curious", coding: "listening", thinking: "curious",
  approval: "curious", complete: "done", error: "alert", sleeping: "resting",
  collaborating: "collaborating",
};

export function makePartner(agent: AgentProfile) {
  const avatar = describeAvatar(agent.avatarVariant, agent.avatarAccessory, agent.avatarEyes);
  const [eyes, mouth] = faceParts(avatar.eyes);
  return sculptCompanion({ ...avatar, eyes, mouth, animated: true, activity: "listening", color: agent.accentColor });
}

// The props share one moving reference frame with the arms. Only meshes owned
// by this instance are disposed. Shared plush geometry belongs to companion3d.
function missionProp(mission: Mission) {
  const group = new T.Group();
  const confetti: T.Mesh[] = [];
  const gold = new T.MeshStandardMaterial({color:"#ffc350", metalness:.51, roughness:.28});
  const satin = (color: string) => new T.MeshStandardMaterial({color, roughness:.66});
  const violet = satin("#ad78c8");
  const lavender = satin("#d6a1e4");
  const pink = satin("#fff0e6");
  function add(geometry: T.BufferGeometry, material: T.Material, x=0, y=0, z=0) {
    const part = new T.Mesh(geometry,material);
    part.position.set(x,y,z);
    part.castShadow = true;
    group.add(part);
    return part;
  }
  function box(w:number,h:number,d:number,material:T.Material,x:number,y:number,z:number) {
    return add(new RoundedBoxGeometry(w,h,d,3,Math.min(w,h,d)*.38),material,x,y,z);
  }
  function medal(shape: T.Shape, depth: number, material:T.Material, bevel=.02) {
    return add(new T.ExtrudeGeometry(shape,{depth,bevelThickness:bevel,bevelSize:bevel,
      curveSegments:16,bevelSegments:5}), material);
  }
  if (mission==="research") {
    add(new T.TorusGeometry(.208,.025,20,64),gold);
    const glass = new T.MeshPhysicalMaterial({
      color:"#ffe1ac",transparent:true,opacity:.13,roughness:.03,clearcoat:1,depthWrite:false,
    });
    add(new T.SphereGeometry(.191,40,28),glass).scale.z=.29;
    add(new T.TorusGeometry(.169,.009,9,30,.93),pink,0,0,.046).rotation.z=.45;
    const handle=add(new T.CylinderGeometry(.032,.041,.359,24),satin("#a35d2c"),0,-.405);
    handle.position.z=-.009;
    for(const y of [-.227,-.575]) add(new T.CylinderGeometry(.044,.044,.04,24),gold,0,y);
    group.position.set(-.245,.148,.706);
    group.rotation.z=-.288;
  } else if (mission==="coding") {
    box(.94,.052,.603,violet,0,-.612,.701);
    for (let row=0;row<4;row++) for(let i=0;i<10;i++) {
      box(.067,.017,.054,lavender,-.354+.079*i,-.58,.547+row*.072);
    }
    box(.223,.008,.116,lavender,0,-.586,.903);
    add(new T.CylinderGeometry(.033,.033,.843,16),violet,0,-.568,.966).rotation.z=Math.PI/2;
    const cover=box(.955,.582,.052,lavender,0,-.288,1.016);
    cover.rotation.x=.18;
    for(const [x,y,r] of [[-.062,-.299,.045],[0,-.274,.062],[.058,-.303,.043]]){
      const puff = add(new T.SphereGeometry(r,20,14),pink,x,y,1.05+(y+.29)*.18);
      puff.scale.z=.25;
      puff.rotation.x=.18;
    }
    for(const x of [-.039,.039])add(new T.SphereGeometry(.009,12,8),violet,x,-.294,1.065);
    group.rotation.y=-.16;
  } else if (mission==="approval") {
    const shape=new T.Shape();
    shape.moveTo(0,.255);
    shape.quadraticCurveTo(.11,.167,.233,.164);
    shape.bezierCurveTo(.254,-.074,.163,-.169,0,-.265);
    shape.bezierCurveTo(-.163,-.169,-.254,-.074,-.233,.164);
    shape.quadraticCurveTo(-.11,.167,0,.255);
    medal(shape,.028,gold);
    const insert=medal(shape,.019,satin("#eba143"),.009);
    insert.position.z=.036;
    insert.scale.set(.87,.855,1);
    const dark=satin("#733a23");
    add(new T.CircleGeometry(.053,32),dark,0,.026,.07);
    const key=new T.Shape();
    key.moveTo(-.015,.012);key.lineTo(-.038,-.098);key.lineTo(.038,-.098);key.lineTo(.015,.012);
    add(new T.ShapeGeometry(key),dark,0,0,.07);
    group.position.set(0,-.39,.545);
  } else if (mission==="complete") {
    const sage=satin("#99d583");
    const check = new T.Group();
    for(const [x,y,h,angle] of [[-.151,-.036,.237,.79],[.066,.032,.46,-.711]]){
      const bar=add(new T.CapsuleGeometry(.073,h,8,18),sage,x,y,0);
      bar.rotation.z=angle;
      check.add(bar);
    }
    check.position.set(0,-.385,.571);
    group.add(check);
    for(let i=0;i<16;i++) {
      const part=box(.044,.109,.024,[lavender,gold,satin("#ff99ad"),sage][i%4],0,0,.33);
      part.castShadow=false;
      confetti.push(part);
    }
  }
  return {group,confetti,dispose(){
    group.traverse(o=>{if(o instanceof T.Mesh){o.geometry.dispose();o.material.dispose();}});
    [gold,violet,lavender,pink].forEach(m=>m.dispose());
  }};
}

export function missionRig(mission: Mission, accent: string, accessory: AccessoryKind, detailed: boolean) {
  const pet = sculptCompanion({
    species:"cloud", color:accent, accessory, eyes:"round", mouth:
      mission==="research" || mission==="approval" ? "wonder" : "smile",
    activity:expression[mission], animated:true,
  }, detailed);
  const prop=missionProp(mission);
  pet.body.add(prop.group);
  const [left,right]=pet.arms;
  const waving = mission==="available";
  const typing = mission==="coding";
  const sleeping = mission==="sleeping";
  const done = mission==="complete";
  const workingTogether = mission==="collaborating";
  if (mission==="research") {
    left.position.set(-.405,-.213,.585);
    left.rotation.x=-.865;
  }
  if (typing) {
    for (const [index,paw] of pet.arms.entries()) {
      paw.position.set(index===0?-.234:.234,-.342,.446);
      paw.rotation.x=-.791;
    }
  } else if (mission==="approval" || done) {
    left.position.set(-.245,-.275,.524);
    right.position.set(.245,-.275,.524);
    left.rotation.z=.49;
    right.rotation.z=-.49;
    left.rotation.x=right.rotation.x=-.64;
  } else if (waving || workingTogether) {
    right.position.set(.339,-.341,.353);
    right.rotation.x=-.13;
    right.scale.setScalar(1.104);
    const pads=right.getObjectByName("PawPads");
    if (pads) pads.visible=true;
    left.position.set(-.274,-.318,.321);
    left.rotation.x=-.52;
  } else if (sleeping) {
    left.position.set(-.12,-.438,.387);
    right.position.set(.12,-.438,.387);
    left.rotation.z=.93;
    right.rotation.z=-.93;
  }
  pet.root.traverse(o=>{
    if (o instanceof T.Mesh && !o.material.vertexColors) {
      o.castShadow=!o.material.transparent;
      o.receiveShadow=true;
    }
  });
  function pose(t: number, cursor: T.Vector2, greet: number) {
    const breath=Math.sin(t*2.28);
    const jump=done ? Math.max(0,Math.sin(Math.min(t*5.3,Math.PI*3)))*.183 : 0;
    const lean=mission==="thinking"?.202+.078*Math.sin(t*2.33):
      mission==="error"?-.146:sleeping?-.221:mission==="approval"?.07:
      mission==="research"?-.076:waving?.078:.0;
    pet.root.position.y=1.151+jump;
    pet.body.scale.y=1+.012*breath;
    pet.body.rotation.y=typing?-.171:workingTogether?.35:0;
    pet.head.rotation.z=lean+.017*breath+greet*.095;
    pet.head.rotation.x=(sleeping?.41:typing?.222:mission==="error"?.18:-.068)
      +.02*Math.sin(t*2.1)-(waving?cursor.y*.117:0);
    pet.head.rotation.y=(waving?cursor.x*.198:0)+(workingTogether?.143*Math.sin(t*2.7):0);
    pet.head.position.y=(sleeping?-.168:0)+(typing?.021*Math.sin(t*6.9):0);
    pet.ears.forEach((ear,i)=>ear.rotation.z=(i===0?-1:1)*(.346+.034*Math.sin(2.81*t+i*.7)+.364*jump+greet*.185));
    if (pet.tail)pet.tail.rotation.z=Math.sin(t*5.6)*.287;
    const blink=t%4.331;
    const eye=1-Math.max(0,1-Math.abs(blink-3.841)/.116);
    for(const lid of pet.lids) lid.scale.y=Math.max(.048,eye);
    if (waving || workingTogether) {
      const wave=Math.max(0,1-(t%7.4)*.411)+greet;
      right.rotation.z=2.174+.069*breath+.256*Math.sin(t*8.71)*wave;
    }
    if (typing)pet.arms.forEach((paw,i)=>paw.position.y=-.342+.041*Math.sin(t*13+Math.PI*i));
    if (mission==="research")prop.group.position.x=-.245+.037*Math.sin(t*2.712);
    prop.confetti.forEach((p,i)=>{
      const progress=(t*.697+i*.321)%1;
      p.position.set((i%2?-1:1)*(.636+.492*progress),.896-1.49*progress,.102+i%4*.113);
      p.rotation.set(t*3+i,0,t*4+i*7);
      p.scale.setScalar(Math.sin(progress*Math.PI));
    });
    return jump;
  }
  return {root:pet.root,pose,dispose(){pet.body.remove(prop.group);prop.dispose();pet.dispose();}};
}
