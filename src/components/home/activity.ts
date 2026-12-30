// SPDX-License-Identifier: Apache-2.0
import { useEffect, useState } from "react";
import { isEvent, subscribeNubiEvents, type AgentTurnPayload } from "../../api/bridge";
import { parseMessageMeta, type RoomMessage } from "../../types/nubi";
import type { Mission } from "./mission";

export type View = "chat" | "browser" | "terminal" | "workspace";
type Source = {roomId:string;agentId:string};
export type Frame = Source & {
  data:string;mimeType:string;final:boolean;url:string;tabs?:string[];activeTab?:number;
};
interface Line extends Source {commandId:string;stream:string;chunk:string}
export interface Terminal {agentId:string;commandId:string;text:string;state:string;exit?:string}
export type Step = {message:RoomMessage;tool:string;phase:"running"|"approval"|"verified"|"failed"};
type Pulse = "complete"|"error"|"stopped";

const tools:Record<string,[string,string]> = {
  browser:["Usar o navegador","Use browser"],browser_inspect:["Ler página","Read page"],
  intelligent_navigate:["Ler fonte","Read source"],intelligent_search:["Buscar fontes","Find sources"],
  intelligent_follow:["Seguir link","Follow link"],intelligent_scroll:["Ler página","Read page"],
  intelligent_paginate:["Próxima página","Next page"],read_file:["Ler arquivo","Read file"],
  write_file:["Salvar arquivo","Save file"],create_pdf:["Criar PDF","Create PDF"],
  list_files:["Listar arquivos","List files"],run_command:["Executar comando","Run command"],
  create_team:["Criar equipe","Create team"],delegate_task:["Delegar tarefa","Delegate task"],
  create_schedule:["Agendar rotina","Schedule routine"],manage_schedule:["Alterar rotina","Edit routine"],
  draft_workflow:["Preparar automação","Draft automation"],remember_fact:["Guardar na memória","Remember"],
  recall:["Consultar memória","Recall"],github_list:["Consultar GitHub","Check GitHub"],
};
export function toolTitle(tool:string,pt:boolean) {
  return tools[tool]?.[pt?0:1]??tool.replaceAll("_"," ");
}
export function sourceOf(frame:Frame|undefined,room:string,agents:string[]) {
  return frame?.roomId===room && agents.includes(frame.agentId) ? frame : undefined;
}

export function recentSteps(messages:RoomMessage[]) {
  let start=messages.length-1;
  while(start>=0&&messages[start].senderKind!=="user")start--;
  const steps:Step[]=[];
  const files:{agentId:string;name:string}[]=[];
  for(const message of messages.slice(start+1)) {
    if(message.senderKind!=="tool")continue;
    const {phase,tool}=parseMessageMeta(message.metadataJson);
    if(!phase||!tool)continue;
    // Resolve an earlier step from the same sender. Consecutive calls of
    // the same tool are separate actions, even if their final state matches.
    let index=steps.length-1;
    while(index>=0&&(steps[index].tool!==tool||steps[index].message.senderId!==message.senderId))index--;
    const prev=steps[index];
    const step={message,tool,phase};
    if(prev&&(prev.phase==="approval"||prev.phase==="running")&&phase!==prev.phase) steps[index]=step;
    else steps.push(step);
    if(phase!=="verified"||!message.senderId)continue;
    const agentId=message.senderId;
    const add=(name:unknown)=>{
      if(typeof name==="string"&&name&&name!=="OK"&&!files.some(item=>item.agentId===agentId&&item.name===name))
        files.push({agentId,name});
    };
    if(tool==="write_file"||tool==="create_pdf")add(message.content.split(" · ")[0].trim());
    if(tool==="browser"){
      try { for(const file of JSON.parse(message.content).files??[])add(file.name); }
      catch { /* Older messages can contain a plain text receipt. */ }
    }
  }
  return {steps,files,request:messages[start]};
}

export function missionFor(steps:Step[],pending:string[],live:string[],pulse?:Pulse):Mission {
  if(steps.some(s=>s.phase==="approval"&&pending.includes(parseMessageMeta(s.message.metadataJson).approval||"")))
    return "approval";
  const active=steps.filter(step=>step.phase==="running"&&live.includes(step.message.senderId||""));
  const last=steps.at(-1);
  if(live.length>1 || active.some(s=>s.tool==="delegate_task"))return "collaborating";
  const tool=active.at(-1)?.tool||"";
  if(/^(browser|intelligent_)/.test(tool))return "research";
  if(tool==="run_command"||tool==="write_file")return "coding";
  if(live.length)return last?.phase==="failed"?"error":"thinking";
  if(pulse==="error"||pulse==="complete"&&last&&last.phase!=="verified")return "error";
  return pulse==="complete"?"complete":"available";
}

export function terminalUpdate(previous:Terminal|undefined,line:Line):Terminal {
  const {agentId,commandId,stream,chunk}=line;
  const start=stream==="start";
  const before=previous?.commandId===commandId?previous.text:"";
  const text=start?"$ "+chunk+"\n":before+(/^(stdout|stderr)$/.test(stream)?chunk:"");
  return {agentId,commandId,text:text.slice(-24000),
    state:["exit","failed","cancelled"].includes(stream)?stream:"running",
    exit:stream==="exit"?chunk:undefined};
}

// A frame or terminal chunk is never put into localStorage or the chat log.
export function useWorkspace(room:string,allowed:string[]) {
  const [pulse,setPulse]=useState<Pulse>();
  const [frame,setFrame]=useState<Frame>();
  const [terminal,setTerminal]=useState<Terminal>();
  const [view,setView]=useState<View>("chat");
  const [expanded,setExpanded]=useState(false);
  const members=JSON.stringify(allowed);
  useEffect(()=>{
    const ids=JSON.parse(members) as string[];
    const reset=()=>{
      setFrame(undefined);setTerminal(undefined);setPulse(undefined);
      setView("chat");setExpanded(false);
    };
    reset();
    if(!room)return;
    let timer:number|undefined;
    const off=subscribeNubiEvents(e=>{
      const message=isEvent<RoomMessage>(e,"room.message");
      if(message?.roomId===room){
        if(message.senderKind==="user")reset();
        if(message.senderKind==="tool"){
          const meta=parseMessageMeta(message.metadataJson);
          if(meta.phase==="approval"||meta.phase==="failed"){setExpanded(false);setView("chat");}
          if(meta.phase==="running"){
            if(meta.tool==="run_command"){setTerminal(undefined);setView("terminal");}
            else if(["browser","intelligent_search","intelligent_navigate"].includes(meta.tool??"")){
              setFrame(undefined);setView("browser");
            }
          }
        }
      }
      const turn=isEvent<AgentTurnPayload>(e,"agent.turn");
      if(turn?.roomId===room) {
        clearTimeout(timer);
        if(turn.phase==="started"){setPulse(undefined);return;}
        setPulse(turn.phase==="completed"?"complete":turn.phase==="failed"?"error":"stopped");
        timer=window.setTimeout(()=>setPulse(undefined),4500);
        setFrame(old=>old?{...old,final:true}:old);
        setExpanded(false);setView("chat");
      }
      const capture=sourceOf(isEvent<Frame>(e,"browser.frame")??undefined,room,ids);
      if(capture&&capture.mimeType==="image/jpeg"&&capture.data)setFrame(capture);
      const line=isEvent<Line>(e,"terminal.output");
      if(line?.roomId===room&&ids.includes(line.agentId)&&typeof line.chunk==="string")
        setTerminal(previous=>terminalUpdate(previous,line));
    });
    return ()=>{clearTimeout(timer);off();};
  },[room,members]);
  return {pulse,frame,terminal,view,setView,expanded,setExpanded};
}
export type WorkspaceState = ReturnType<typeof useWorkspace>;
