// SPDX-License-Identifier: Apache-2.0
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Paintbrush, X } from "lucide-react";
import type { AgentProfile } from "../../types/nubi";
import type { AccessoryKind } from "../NubiMascot";
import type { Lighting, Studio, mountStudio } from "./studio";
import type { Mission } from "./mission";

const preference = "nubi.studio.appearance";
const accents = ["#ad70ca","#e97a93","#50b39a","#638ed7"];
const hats: AccessoryKind[] = ["antenna","bow","flower","beret","glasses","none"];
const periods = ["auto","sunrise","day","sunset","night"] as const;
type Style = {accent:string; accessory:AccessoryKind; lighting:Lighting|"auto"};
function readStyle():Style {
  let value:Partial<Style>={};
  try { value=JSON.parse(localStorage.getItem(preference)||"{}")??{}; } catch { /* use defaults */ }
  return {
    accent:value.accent&&accents.includes(value.accent)?value.accent:accents[0],
    accessory:value.accessory&&hats.includes(value.accessory)?value.accessory:hats[0],
    lighting:value.lighting&&periods.includes(value.lighting)?value.lighting:"auto",
  };
}
function observe(listener:()=>void) {
  window.addEventListener(preference,listener);
  window.addEventListener("storage",listener);
  return ()=>{window.removeEventListener(preference,listener);window.removeEventListener("storage",listener);};
}
function snapshot() {
  return localStorage.getItem("nubi.home.mode")==="professional";
}
export const useProfessional = ()=>useSyncExternalStore(observe,snapshot);
export function hourLighting(hour:number):Lighting {
  return hour<5||hour>=20?"night":hour<9?"sunrise":hour<17?"day":"sunset";
}

export function Appearance({pt}:{pt:boolean}) {
  const [open,setOpen]=useState(false);
  const [style,setStyle]=useState(readStyle);
  const minimal=useProfessional();
  const popup=useRef<HTMLDivElement>(null);
  function save(patch:Partial<Style>) {
    const value={...style,...patch};
    setStyle(value);localStorage.setItem(preference,JSON.stringify(value));window.dispatchEvent(new Event(preference));
  }
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!popup.current?.contains(e.target as Node))setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"){setOpen(false);popup.current?.querySelector("button")?.focus();}};
    document.addEventListener("pointerdown",outside);
    document.addEventListener("keydown",escape);
    return ()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape);};
  },[open]);
  const caption=pt?"Personalizar o Nubi":"Customize Nubi";
  return <div className="office-settings" ref={popup}>
    <button className="glass-action" type="button" title={caption} aria-label={caption} aria-expanded={open} onClick={()=>setOpen(!open)}>
      {open?<X/>:<Paintbrush/>}
    </button>
    {open&&<div className="office-menu" role="group" aria-label={caption}>
      <strong>{caption}</strong>
      <label className="office-mode"><input type="checkbox" checked={minimal} onChange={()=>{
        localStorage.setItem("nubi.home.mode",minimal?"living":"professional");
        window.dispatchEvent(new Event(preference));
      }}/>{pt?"Modo profissional":"Professional mode"}</label>
      {!minimal&&<>
        <label>{pt?"Luz do escritório":"Office light"}
          <select className="input" value={style.lighting} onChange={e=>save({lighting:e.target.value as Style["lighting"]})}>
            {periods.map((value,i)=><option key={value} value={value}>
              {(pt?["Hora local","Amanhecer","Dia","Pôr do sol","Noite"]:["Local time","Sunrise","Day","Sunset","Night"])[i]}
            </option>)}
          </select>
        </label>
        <label>{pt?"Acessório":"Accessory"}
          <select className="input" value={style.accessory} onChange={e=>save({accessory:e.target.value as AccessoryKind})}>
            {hats.map((value,i)=><option key={value} value={value}>
              {(pt?["Coração","Laço","Flor","Boina","Óculos","Nenhum"]:["Heart","Bow","Flower","Beret","Glasses","None"])[i]}
            </option>)}
          </select>
        </label>
        <span>{pt?"Orelhas e almofada":"Ears and cushion"}</span>
        <div className="studio-swatches">{accents.map((accent,i)=><button key={accent} type="button"
          aria-label={(pt?["Lilás","Rosa","Menta","Azul"]:["Lilac","Pink","Mint","Blue"])[i]}
          aria-pressed={accent===style.accent} style={{background:accent}} onClick={()=>save({accent})}/>)}</div>
      </>}
    </div>}
  </div>;
}

export function CloudOffice({mission="available",partner,greeting=false,pt}:{
  mission?:Mission;partner?:AgentProfile;greeting?:boolean;pt:boolean;
}) {
  const [style,setStyle]=useState(readStyle);
  const [automatic,setAutomatic]=useState(()=>hourLighting(new Date().getHours()));
  const [idle,setIdle]=useState(false);
  const [failed,setFailed]=useState(false);
  const [ready,setReady]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const handle=useRef<ReturnType<typeof mountStudio> | undefined>(undefined);
  const pose=idle&&mission==="available"?"sleeping":mission;
  const lighting=style.lighting==="auto"?automatic:style.lighting;
  const current=useRef<Studio>({...style,mission:pose,lighting,partner});
  current.current={...style,mission:pose,lighting,partner};
  useEffect(()=>observe(()=>setStyle(readStyle())),[]);
  useEffect(()=>{
    let last=Date.now();
    const wake=()=>{last=Date.now();setIdle(false);};
    const check=()=>{
      setAutomatic(hourLighting(new Date().getHours()));
      setIdle(Date.now()-last>=90000);
    };
    const id=window.setInterval(check,5000);
    window.addEventListener("pointermove",wake);
    window.addEventListener("keydown",wake);
    window.addEventListener("pointerdown",wake);
    return ()=>{
      window.clearInterval(id);
      window.removeEventListener("pointermove",wake);
      window.removeEventListener("keydown",wake);
      window.removeEventListener("pointerdown",wake);
    };
  },[mission]);
  useEffect(()=>{
    let live=true;
    const fail=()=>{if(live)setFailed(true);};
    if(!window.WebGL2RenderingContext){fail();return;}
    void import("./studio").then(({mountStudio})=>{
      if(!live||!canvas.current)return;
      handle.current=mountStudio(canvas.current,current.current,()=>setReady(true),fail);
    }).catch(fail);
    return ()=>{live=false;handle.current?.dispose();handle.current=undefined;};
  },[]);
  useEffect(()=>{handle.current?.update(current.current);},[pose,lighting,style,partner]);
  useEffect(()=>{if(greeting)handle.current?.greet();},[greeting]);
  return <span className="cloud-office" data-mission={pose} data-light={lighting} data-ready={ready}>
    {/* The canvas carries the readiness flag as well: it is the element that
        actually becomes usable, and a caller that only has the canvas (a test,
        the studio page) should not have to walk up the tree to find out. */}
    {failed?<img className="office-poster" src="/models/cloud-office.jpg" alt="Nubi"/>:
      <canvas ref={canvas} data-ready={ready} aria-label={pt?"Nubi no escritório das nuvens":"Nubi in the cloud office"} onClick={()=>handle.current?.greet()}/>}
  </span>;
}
