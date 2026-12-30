// SPDX-License-Identifier: Apache-2.0
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronLeft, CircleAlert, Clock3, File, Folder, Globe, LoaderCircle, Maximize2, MessageCircle, Minimize2, Paperclip, Shield, TerminalSquare, X } from "lucide-react";
import { nubiRpc } from "../../api/bridge";
import type { AgentProfile, WorkspaceFileEntry } from "../../types/nubi";
import { CloudOffice } from "./CloudOffice";
import type { Mission } from "./mission";
import { toolTitle, type Step, type View, type WorkspaceState } from "./activity";

const views = [
  ["chat", MessageCircle, "Conversa","Chat"],
  ["browser",Globe,"Navegador","Browser"],
  ["terminal",TerminalSquare,"Terminal","Terminal"],
  ["workspace",Folder,"Arquivos","Files"],
] as const;
export type ToolLink=(tool:Exclude<View,"chat">,agentId:string)=>void;
const moods:Record<Mission,[string,string]>={
  available:["Disponível","Available"],thinking:["Pensando","Thinking"],research:["Pesquisando","Researching"],
  coding:["Trabalhando","Working"],complete:["Resposta pronta","Reply ready"],error:["Algo deu errado","Something went wrong"],
  approval:["Aguardando sua aprovação","Waiting for your approval"],sleeping:["Descansando","Resting"],
  collaborating:["Trabalhando em equipe","Working together"],
};
function readable(url:string) {
  try{return new URL(url).hostname.replace(/^www\./,"");}catch{return url;}
}

interface WorkProps {
  pt:boolean;
  state:WorkspaceState;
  agents:AgentProfile[];
  live:string[];
  steps:Step[];
  files:{agentId:string;name:string}[];
  mood:Mission;
  professional:boolean;
  openTool?:ToolLink;
  children:ReactNode;
}

export function Workbench({pt,state,agents,steps,files,live,mood,professional,openTool,children}:WorkProps){
  const {frame,terminal,view,setView,expanded,setExpanded}=state;
  const last=steps.at(-1);
  const browsing=last?.phase==="running"&&live.includes(last.message.senderId??"")&&mood==="research";
  const agentId=(view==="browser"?frame?.agentId:view==="terminal"?terminal?.agentId:undefined)
    ??last?.message.senderId??agents[0]?.id;
  const partner=agents.find(a=>live.includes(a.id)&&a.id!==agents[0]?.id);
  const caption=moods[mood][pt?0:1];
  const scroll=useRef<HTMLOListElement>(null);
  useEffect(()=>{
    const el=scroll.current;
    if(el)el.scrollTop=el.scrollHeight;
  },[steps.length,last?.phase]);
  useEffect(()=>{
    if(!expanded)return;
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")setExpanded(false);};
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  },[expanded,setExpanded]);
  const fullscreen=expanded?(pt?"Restaurar painel":"Restore panel"):(pt?"Ampliar painel":"Expand panel");
  const terminalEnd=terminal?.state==="exit" ? (pt?"Código de saída ":"Exit code ")+terminal.exit
    :terminal?.state==="failed"?(pt?"Falha no comando":"Command failed")
    :terminal?.state==="cancelled"?(pt?"Interrompido":"Stopped"):"";
  return <div className={`nubi-workbench ${expanded?"work-expanded":""}`} data-testid="mission-workspace">
    {!expanded&&<aside className="work-progress" aria-label={pt?"Atividade":"Activity"}>
      {!professional&&<CloudOffice pt={pt} mission={mood} partner={partner}/>}
      <div className="work-mood" role="status" data-mood={mood}>
        <span/>{caption}
      </div>
      {live.length>1&&<div className="working-team">{agents.filter(a=>live.includes(a.id)).map(a=><span key={a.id}>{a.name}</span>)}</div>}
      <ol ref={scroll} className="work-timeline">
        {steps.map(({message,phase,tool})=>{
          const active=phase==="running"&&live.includes(message.senderId??"");
          const Icon=phase==="verified"?Check:phase==="failed"?CircleAlert:phase==="approval"?Shield:active?LoaderCircle:Clock3;
          return <li key={message.id} data-step={active?"active":phase}>
            <Icon size={17} aria-hidden/>
            <div><strong>{toolTitle(tool,pt)}</strong>
              <small>{message.senderName} · {phase==="verified"?(pt?"Verificado":"Verified"):
                phase==="failed"?(pt?"Falhou":"Failed"):phase==="approval"?(pt?"Revisão":"Review"):
                active?(pt?"Em execução":"Running"):(pt?"Sem confirmação":"Unconfirmed")}</small>
              {phase==="verified"&&tool==="intelligent_navigate"&&<span className="read-source" title={message.content}>{readable(message.content)}</span>}
            </div>
          </li>;
        })}
      </ol>
    </aside>}
    <div className="work-views">
      <div className="work-tabs" role="group" aria-label={pt?"Acompanhar tarefa":"Track task"}>
        {views.map(([id,Icon,br,en])=><button type="button" key={id} data-testid={"work-"+id}
          title={pt?br:en} aria-label={pt?br:en} aria-pressed={id===view} onClick={()=>setView(id)}>
          <Icon size={17}/><span>{pt?br:en}</span>
          {id==="workspace"&&files.length>0&&<b>{files.length}</b>}
        </button>)}
        <button className="work-expand" type="button" title={fullscreen} aria-label={fullscreen} onClick={()=>setExpanded(!expanded)}>
          {expanded?<Minimize2 size={17}/>:<Maximize2 size={17}/>}
        </button>
      </div>
      <div className="work-chat" hidden={view!=="chat"}>{children}</div>
      {view==="browser"&&<section className="work-browser" aria-label={pt?"Sessão do agente":"Agent session"}>
        {frame?<><div className="browser-pages">
          {frame.tabs?.map((url,i)=><span key={i} data-active={i===frame.activeTab} title={url}>{readable(url)}</span>)}
        </div>
        <div className="work-address" dir="ltr"><Globe size={15}/><span title={frame.url}>{frame.url}</span></div>
        <img src={"data:image/jpeg;base64,"+frame.data} alt={pt?"Página aberta pelo agente":"Page opened by the agent"}/>
        <small className="work-session-status" data-live={browsing&&!frame.final}>{browsing&&!frame.final?(pt?"Navegador ao vivo":"Live browser"):(pt?"Última captura":"Last capture")}</small>
        </>:<p>{browsing?(pt?"Aguardando a primeira imagem do navegador…":"Waiting for the first browser frame…"):
          (pt?"Nenhuma imagem recebida nesta conversa. Abra a sessão para consultar a página atual.":"No image received in this chat. Open the session to check the current page.")}</p>}
      </section>}
      {view==="terminal"&&<section className="work-terminal" aria-label="Terminal">
        <pre tabIndex={0} ref={el=>{if(el&&terminal?.state==="running")el.scrollTop=el.scrollHeight;}}>
          {terminal?.text|| (pt?"Ainda não há saída de comandos nesta tarefa.":"No command output for this task yet.")}
        </pre>
        {terminalEnd&&<small>{terminalEnd}</small>}
      </section>}
      {view==="workspace"&&<section className="work-files">
        {files.length===0&&<p>{pt?"Nenhum arquivo confirmado nesta tarefa.":"No confirmed files for this task yet."}</p>}
        {files.map(item=><div key={item.agentId+item.name}><File size={18}/><span>{item.name}</span>
          <button type="button" onClick={()=>openTool?.("workspace",item.agentId)}>{pt?"Abrir pasta":"Open workspace"}<ArrowUpRight size={15}/></button>
        </div>)}
      </section>}
      {view!=="chat"&&agentId&&openTool&&<button type="button" className="open-tool" onClick={()=>openTool(view,agentId)}>
        {view==="browser"?(pt?"Abrir sessão interativa":"Open interactive session"):
          view==="terminal"?(pt?"Abrir terminal interativo":"Open interactive terminal"):(pt?"Abrir área de arquivos":"Open files")}
        <ArrowUpRight size={16}/>
      </button>}
    </div>
  </div>;
}

// Attach a workspace reference, not the contents of a file. Any read is
// requested by the agent under the usual policy, after the user sends.
export function FileReference({pt,agentId,choose}:{pt:boolean;agentId:string;choose:(path:string)=>void}) {
  const [items,setItems]=useState<WorkspaceFileEntry[]>([]);
  const [dir,setDir]=useState<string|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(dir===null)return;
    let live=true;
    setError("");setItems([]);setBusy(true);
    void nubiRpc<WorkspaceFileEntry[]>("list_workspace_files",{agentId,relativeDir:dir})
      .then(data=>{if(live)setItems(data);})
      .catch(err=>{if(live)setError(String(err));})
      .finally(()=>{if(live)setBusy(false);});
    return ()=>{live=false;};
  },[agentId,dir]);
  const label=pt?"Vincular arquivo da pasta do agente":"Link a file from the agent’s workspace";
  return <>
    <button type="button" className="paperclip" title={label} aria-label={label} onClick={()=>{setDir("");dialog.current?.showModal();}}>
      <Paperclip/>
    </button>
    <dialog ref={dialog} aria-label={label} className="workspace-picker" onClose={()=>setDir(null)}>
      <header><strong>{label}</strong><button type="button" aria-label={pt?"Fechar":"Close"} onClick={()=>dialog.current?.close()}><X size={19}/></button></header>
      <p>{pt?"Só o caminho entra no rascunho. Se o agente ler o arquivo, o conteúdo poderá ser enviado à IA conectada.":"Only the path is added to the draft. If the agent reads the file, its contents may be shared with your AI provider."}</p>
      {dir&&<button type="button" onClick={()=>setDir(dir.replaceAll("\\","/").split("/").slice(0,-1).join("/"))}><ChevronLeft size={16}/>{dir}</button>}
      {error&&<p role="alert">{error}</p>}
      {busy&&<p role="status">{pt?"Lendo a pasta…":"Reading folder…"}</p>}
      {!busy&&!error&&!items.length&&<p>{pt?"Esta pasta está vazia.":"This folder is empty."}</p>}
      {items.map(item=><button type="button" key={item.relativePath} onClick={()=>{
        if(item.isDir)setDir(item.relativePath);
        else{choose(item.relativePath);dialog.current?.close();}
      }}>{item.isDir?<Folder size={17}/>:<File size={17}/>}{item.name}</button>)}
    </dialog>
  </>;
}
