// SPDX-License-Identifier: Apache-2.0
import { useEffect, useState } from "react";
import { nubiRpc, subscribeNubiEvents } from "../api/bridge";

type Limits = {mode:string; tokens:number; tools:number; seconds:number; usd:number; parallelism:number};
type Run = {id:string; goal:string; status:string; calls:number; tokens:number; usd:number};

export function GoalControls({room,pt,onError,compact=false}:{compact?:boolean;room:string;pt:boolean;onError:(s:string)=>void}) {
  const [runs,setRuns]=useState<Run[]>([]);
  const [limits,setLimits]=useState<Limits>();
  const [open,setOpen]=useState(false);
  const [saved,setSaved]=useState(false);
  const error=(err:unknown)=>onError(String(err));
  useEffect(()=>{
    let live=true;
    let sequence=0;
    const refresh=()=>{
      const request=++sequence;
      nubiRpc<Run[]>("goal_runs",{roomId:room}).then(rows=>{
        if(live && request===sequence && Array.isArray(rows)) setRuns(rows);
      }).catch(()=>{});
    };
    refresh();
    const off=subscribeNubiEvents(e=>{if(e.topic==="goal.changed")refresh();});
    return ()=>{live=false;off();};
  },[room]);
  const fields = [
    ["tokens","Tokens",1000,500000],["tools",pt?"Ferramentas":"Tools",1,100],
    ["seconds",pt?"Segundos":"Seconds",30,7200],["usd",pt?"USD estimado":"Estimated USD",0,50],
    ["parallelism",pt?"Tarefas simultâneas":"Concurrent tasks",1,32]
  ] as const;
  if(compact && !runs.length) return null;
  return <div className="goal-controls">
    {!compact && <>
    <button className="mention-chip" type="button" aria-expanded={open} onClick={()=>{
      if(!open)nubiRpc<Limits>("goal_budget").then(setLimits).catch(error);
      setOpen(!open);setSaved(false);
    }}>{pt?"Autonomia":"Autonomy"}</button>
    {open && limits && <div className="goal-options">
      <select className="input" aria-label={pt?"Orçamento":"Budget"} value={limits.mode}
        onChange={e=>{setSaved(false);setLimits({...limits,mode:e.target.value});}}>
        {["economy","balanced","advanced","custom"].map((mode,i)=><option key={mode} value={mode}>
          {(pt?["Econômico","Equilibrado","Avançado","Personalizado"]:["Economy","Balanced","Advanced","Custom"])[i]}
        </option>)}
      </select>
      {limits.mode==="custom" && fields.map(([key,label,min,max])=><label key={key}>{label}
        <input className="input" type="number" min={min} max={max} step={key==="usd"?0.01:1} value={limits[key]}
          onChange={e=>{setSaved(false);setLimits({...limits,[key]:Number(e.target.value)});}}/>
      </label>)}
      <button className="btn btn-sm btn-soft" type="button" onClick={()=>nubiRpc<Limits>("set_goal_budget",limits)
        .then(b=>{setLimits(b);setSaved(true);}).catch(error)}>{saved?"✓":pt?"Salvar":"Save"}</button>
    </div>}
    </>}
    {runs.map(run=><div className="goal-meter" key={run.id} role="status">
      {compact ? <span>{run.status==="paused" ? (pt?"Em pausa":"Paused") : run.status==="review" ? (pt?"Revisão necessária":"Review needed") : (pt?"Em andamento":"In progress")} · {run.calls} {run.calls===1 ? (pt?"ação":"action") : (pt?"ações":"actions")}</span> : <span>{run.goal.slice(0,68)} · {run.calls} {pt?"ações":"calls"} · {run.tokens} tokens · ≈ ${run.usd.toFixed(3)} USD</span>}
      {run.status==="review" ? (pt?"Confira a última ação antes de repetir":"Review the last action before retrying"):
        <button type="button" className="btn btn-sm btn-soft" onClick={()=>nubiRpc(run.status==="paused"?"resume_goal":"pause_goal",{roomId:room,id:run.id}).catch(error)}>
          {run.status==="paused"?(pt?"Continuar":"Resume"):(pt?"Pausar sala":"Pause room")}
        </button>}
    </div>)}
  </div>;
}
