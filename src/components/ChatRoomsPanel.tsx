import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActiveTurn,
  AgentProfile,
  ChatRoom,
  MemoryEntry,
  PermissionRequest,
  RoomMessage,
  parseMessageMeta,
} from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import {
  AgentDeltaPayload,
  AgentTurnPayload,
  isEvent,
  nubiRpc,
  subscribeNubiEvents,
} from "../api/bridge";
import { AgentAvatar } from "./MascotWidgets";
import { actionSummary, chatError } from "./chatFeedback";
import { GoalControls } from "./GoalControls";
import { MessageContent } from "./MessageContent";
import { NubiMascot } from "./NubiMascot";
import { Appearance, CloudOffice, useProfessional } from "./home/CloudOffice";
import { FileReference, Workbench, type ToolLink } from "./home/Workbench";
import { missionFor, recentSteps, toolTitle, useWorkspace } from "./home/activity";
import { CalendarDays, Folder, History, Search, SlidersHorizontal, Brain, MessageCircle, Plug, Plus, Repeat2, Send, Square, Trash2, Users } from "lucide-react";

interface ChatRoomsPanelProps {
  personal?: boolean;
  requestedHome?: boolean;
  closeHome?: () => void;
  memoryOpened?: boolean;
  openTool?: ToolLink;
  savedDraft?: string;
  onSaveDraft?: (text: string) => void;
  onOpenRooms?: () => void;
  onOpenPersonal?: () => void;
  initialDraft?: { room: string; text: string };
  onDraftLoaded?: () => void;
  locale: Locale;
  rooms: ChatRoom[];
  activeRoomId: string;
  agents: AgentProfile[];
  onSelectRoom: (roomId: string) => void;
  onRefreshRooms: () => Promise<void>;
  onNotify: (msg: string) => void;
  onOpenProviders: () => void;
  /** Reports whether the user is writing, so the mascots can "listen". */
  onTypingChange: (typing: boolean) => void;
}

/** An answer being streamed: empty text means the agent is still thinking. */
interface Draft {
  text: string;
  startedAt: number;
}

const EMPTY_AGENT: AgentProfile = {
  id: "",
  name: "",
  role: "",
  personality: "",
  avatarVariant: "nubi-core",
  accentColor: "#8B76F6",
  mood: "happy",
  providerId: "",
  model: "",
  workspacePath: "",
  autonomyLevel: "balanced",
  allowedTools: [],
  status: "idle",
  createdAt: "",
  updatedAt: "",
};

function placeholderAgent(name: string): AgentProfile {
  return { ...EMPTY_AGENT, name };
}

function withoutDraft(drafts: Record<string, Draft>, agentId: string): Record<string, Draft> {
  if (!drafts[agentId]) return drafts;
  const next = { ...drafts };
  delete next[agentId];
  return next;
}

export const ChatRoomsPanel: React.FC<ChatRoomsPanelProps> = ({
  requestedHome, closeHome, memoryOpened, openTool,
  personal = false, savedDraft, onSaveDraft, onOpenRooms, onOpenPersonal,
  initialDraft,
  onDraftLoaded,
  locale,
  rooms,
  activeRoomId,
  agents,
  onSelectRoom,
  onRefreshRooms,
  onNotify,
  onOpenProviders,
  onTypingChange,
}) => {
  const tr = t(locale);
  const pt = locale === "pt-BR";
  const [options, setOptions] = useState(false);
  const [failure, setFailure] = useState("");
  const [inspector, setInspector] = useState(!!memoryOpened);
  useEffect(()=>{if(memoryOpened)setInspector(true);},[memoryOpened]);
  const [deciding, setDeciding] = useState<string[]>([]);
  const prompt = pt ? "O que você quer fazer?" : "What would you like to do?";
  const [temporary,setTemporary]=useState(false);
  const [ephemeral,setEphemeral]=useState("");
  const [memoryOff,setMemoryOff]=useState(false);
  const [editing,setEditing]=useState<MemoryEntry>();
  useEffect(()=>{nubiRpc<boolean>("memory_privacy").then(v=>setMemoryOff(v===true)).catch(()=>{});},[]);
  const [pending, setPending] = useState<string[]>([]);
  const refreshApprovals = () => nubiRpc<PermissionRequest[]>("list_permission_requests")
    .then(items => setPending(items.filter(item => item.status === "pending" && item.scope.startsWith("goal.")).map(item => item.id)));
  const ROUTINE_ALLOW_TOOLS = new Set([
    "run_command",
    "intelligent_search",
    "intelligent_navigate",
    "remember_fact",
    "delegate_task",
  ]);
  const decide = (id: string, approved: boolean, alwaysTool?: string) => {
    if (deciding.includes(id)) return;
    setDeciding(ids => [...ids, id]);
    setFailure("");
    const job = alwaysTool
      ? nubiRpc("set_tool_grant", { tool: alwaysTool, decision: "allow" }).then(() =>
          nubiRpc("resolve_permission_request", { id, approved: true })
        )
      : nubiRpc("resolve_permission_request", { id, approved });
    job.then(refreshApprovals).catch(err => {
      setFailure(String(err));
      void refreshApprovals().catch(err => setFailure(String(err)));
    }).finally(() => setDeciding(ids => ids.filter(x => x !== id)));
  };
  const labels = locale === "pt-BR"
    ? { running:"Executando", approval:"Revisão", verified:"Verificado", failed:"Falhou" }
    : { running:"Running", approval:"Review", verified:"Verified", failed:"Failed" };
  const activeRoom = rooms.find((r) => r.id === activeRoomId) || rooms[0];
  const roomId = activeRoom?.id;
  const roomIdRef = useRef(roomId);
  const ephemeralId=useRef(0);
  useEffect(()=>{ephemeralId.current++;setTemporary(false);setEphemeral("");},[roomId]);
  roomIdRef.current = roomId;

  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [memorySearch, setMemorySearch] = useState("");
  const [newMemoryText, setNewMemoryText] = useState("");
  const [input, setInput] = useState("");
  useEffect(() => {
    // Never carry an unsent personal prompt into another agent's conversation.
    const draft = initialDraft && initialDraft.room === roomId ? initialDraft.text : personal ? savedDraft ?? "" : "";
    setInput(draft);
    if (personal && draft) onSaveDraft?.(draft);
    setFailure("");
    if (initialDraft?.room === roomId) onDraftLoaded?.();
  }, [roomId, initialDraft?.room]);
  // Locked only until the user's own message comes back as an event.
  const [awaitingEcho, setAwaitingEcho] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [newRoomModal, setNewRoomModal] = useState(false);
  const [roomTitle, setRoomTitle] = useState("");
  const [roomKind, setRoomKind] = useState<"team" | "direct">("team");
  const [roomGoal, setRoomGoal] = useState("");
  const [selectedAgents, setSelectedAgents] = useState<string[]>(agents.map((a) => a.id));

  const streamRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const echoTimer = useRef<number | null>(null);
  // Messages that arrive as events before the room's history finished loading.
  const earlyMessages = useRef<RoomMessage[]>([]);
  const loadedRoom = useRef<string | null>(null);

  const roomAgents = agents.filter((a) => activeRoom?.agentIds.includes(a.id));
  const liveAgentIds = Object.keys(drafts);
  const professional = useProfessional();
  const work = useWorkspace(roomId ?? "", activeRoom?.agentIds ?? []);
  const {steps,files,request} = useMemo(()=>recentSteps(messages),[messages]);
  const mood = missionFor(steps,pending,liveAgentIds,work.pulse);
  const home = personal && (requestedHome || !messages.length) && !temporary && !options
    && !awaitingEcho && !failure && !liveAgentIds.length && mood !== "approval";
  const tracking = !home && !temporary && !!request &&
    (personal || steps.length > 0) && (steps.length > 0 || !!liveAgentIds.length || !!work.pulse);
  const [compactHistory,setCompactHistory]=useState(false);
  const desk = tracking && (!compactHistory || mood==="approval" || !!liveAgentIds.length);
  const composerRef=useRef<HTMLTextAreaElement>(null);
  const setPrompt=(text:string)=>{
    setInput(text);
    if(personal&&!temporary)onSaveDraft?.(text);
    composerRef.current?.focus();
    setTyping(!!text.trim());
  };
  const streamedChars = useMemo(
    () => Object.values(drafts).reduce((sum, draft) => sum + draft.text.length, 0),
    [drafts]
  );

  const setTyping = (typing: boolean) => {
    stickToBottom.current = true;
    onTypingChange(typing);
  };

  useEffect(() => {
    onTypingChange(false);
  }, [roomId]);

  // Loading a room: its history plus whatever turns are still running in it.
  useEffect(() => {
    if (!roomId) return;
          void refreshApprovals().catch(err => setFailure(String(err)));
    let cancelled = false;
    loadedRoom.current = null;
    setMessages([]);
    setDrafts({});
    earlyMessages.current = [];
    stickToBottom.current = true;
    setAwaitingEcho(false);
    Promise.all([
      nubiRpc<RoomMessage[]>("list_messages", { roomId }),
      nubiRpc<ActiveTurn[]>("list_active_turns", { roomId }).catch(() => [] as ActiveTurn[]),
    ])
      .then(([loaded, active]) => {
        if (cancelled) return;
        const merged = [...loaded];
        for (const message of earlyMessages.current) {
          if (!merged.some((m) => m.id === message.id)) merged.push(message);
        }
        earlyMessages.current = [];
        loadedRoom.current = roomId;
        setMessages(merged);
        const restored: Record<string, Draft> = {};
        for (const turn of active) {
          restored[turn.agentId] = { text: "", startedAt: Date.now() - turn.elapsedMs };
        }
        setDrafts(restored);
      })
      .catch((err) => {
        if (!cancelled) setFailure(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  // Real-time: replies stream in as deltas and land as full messages.
  useEffect(() => {
    return subscribeNubiEvents((ev) => {
      const current = roomIdRef.current;

      const message = isEvent<RoomMessage>(ev, "room.message");
      if (message) {
        if (message.roomId !== current) return;
        if (message.senderKind === "user") {
          setAwaitingEcho(false);
          stickToBottom.current = true;
        }
        if (message.senderKind === "tool") {
          if (parseMessageMeta(message.metadataJson).phase === "approval") void refreshApprovals().catch(() => {});
          if (message.senderId) setDrafts(prev => prev[message.senderId!] ? {...prev, [message.senderId!]: {text:"",startedAt:Date.now()}} : prev);
        } else if (message.senderId) setDrafts((prev) => withoutDraft(prev, message.senderId as string));
        if (loadedRoom.current !== current) {
          earlyMessages.current.push(message);
          return;
        }
        setMessages((prev) =>
          prev.some((m) => m.id === message.id)
            ? prev.map((m) => (m.id === message.id ? message : m))
            : [...prev, message]
        );
        return;
      }

      const delta = isEvent<AgentDeltaPayload>(ev, "agent.delta");
      if (delta) {
        if (delta.roomId !== current) return;
        setDrafts((prev) => {
          const existing = prev[delta.agentId];
          return {
            ...prev,
            [delta.agentId]: {
              text: (existing?.text ?? "") + delta.text,
              startedAt: existing?.startedAt ?? Date.now(),
            },
          };
        });
        return;
      }

      const turn = isEvent<AgentTurnPayload>(ev, "agent.turn");
      if (turn) {
        if (turn.roomId !== current) return;
        if (turn.phase === "started") {
          stickToBottom.current = true;
          setDrafts((prev) =>
            prev[turn.agentId] ? prev : { ...prev, [turn.agentId]: { text: "", startedAt: Date.now() } }
          );
        } else {
          setDrafts((prev) => withoutDraft(prev, turn.agentId));
        }
      }
    });
  }, []);

  // One tick per second while replies are streaming, for the "thinking for Ns" caption.
  useEffect(() => {
    if (liveAgentIds.length === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [liveAgentIds.length]);

  useEffect(() => {
    const el = streamRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamedChars, liveAgentIds.length, roomId, home, desk, work.view]);

  useEffect(
    () => () => {
      if (echoTimer.current) window.clearTimeout(echoTimer.current);
      onTypingChange(false);
    },
  []);

  const handleStreamScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  };

  const loadMemories = async () => {
    try {
      setMemories(
        await nubiRpc<MemoryEntry[]>("list_memories", { query: memorySearch.trim() || null })
      );
    } catch (err) {
      onNotify(String(err));
    }
  };

  useEffect(() => {
    if (!personal) void loadMemories();
  }, [memorySearch, personal]);

  const send = (text: string) => {
    if (!activeRoom) return;
    setFailure("");
    setAwaitingEcho(true);
    stickToBottom.current = true;
    if (echoTimer.current) window.clearTimeout(echoTimer.current);
    echoTimer.current = window.setTimeout(() => setAwaitingEcho(false), 4000);
    // Replies arrive as events; the promise resolves when every turn is done, which is the
    // moment to resync in case an event was missed, and reports immediate failures.
    const room = activeRoom.id;
    nubiRpc("send_room_message", { roomId: room, content: text })
      .then(() => {
        if (roomIdRef.current === room && loadedRoom.current === room) {
          return nubiRpc<RoomMessage[]>("list_messages", { roomId: room }).then((fresh) => {
            if (roomIdRef.current === room) setMessages(fresh);
          });
        }
        return undefined;
      })
      .catch((err) => {
        if (roomIdRef.current !== room) return;
        setAwaitingEcho(false);
        setFailure((pt ? "Não consegui confirmar o envio. Confira o histórico antes de repetir. " : "Could not confirm delivery. Check the conversation before retrying. ") + String(err));
      });
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || awaitingEcho) return;
    closeHome?.();
    setCompactHistory(false);
    setInput("");
    if (personal) onSaveDraft?.("");
    onTypingChange(false);
    if(temporary && roomAgents[0]){
      const id=++ephemeralId.current;
      setEphemeral("…");
      nubiRpc<string>("temporary_message",{agentId:roomAgents[0].id,content:text})
        .then(reply=>{if(id===ephemeralId.current)setEphemeral(reply)})
        .catch(e=>{if(id===ephemeralId.current)setEphemeral(String(e))});
      return;
    }
    send(text);
  };

  const handleStop = async () => {
    if (!roomId) return;
    try {
      await nubiRpc("cancel_turns", { roomId });
    } catch (err) {
      onNotify(String(err));
    }
  };

  /** Re-asks the question that preceded a failed answer. */
  const retryAfter = (message: RoomMessage) => {
    const index = messages.findIndex((m) => m.id === message.id);
    for (let i = index - 1; i >= 0; i--) {
      if (messages[i].senderKind === "user") {
        send(messages[i].content);
        return;
      }
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomTitle.trim() || selectedAgents.length === 0) return;
    try {
      const created = await nubiRpc<ChatRoom>("create_room", {
        title: roomTitle.trim(),
        kind: roomKind,
        goal: roomGoal.trim(),
        agentIds: selectedAgents,
      });
      setNewRoomModal(false);
      setRoomTitle("");
      setRoomGoal("");
      await onRefreshRooms();
      onSelectRoom(created.id);
    } catch (err) {
      onNotify(String(err));
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemoryText.trim()) return;
    try {
      await nubiRpc("store_memory", {
        category: "fact",
        content: newMemoryText.trim(),
        tags: ["team-context"],
        importance: 4,
      });
      setNewMemoryText("");
      await loadMemories();
    } catch (err) {
      onNotify(String(err));
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await nubiRpc("delete_memory", { id });
      await loadMemories();
    } catch (err) {
      onNotify(String(err));
    }
  };

  const insertMention = (name: string) => {
    setInput((prev) => `${prev}${prev.endsWith(" ") || !prev ? "" : " "}@${name} `);
    streamRef.current?.parentElement?.querySelector<HTMLInputElement>("[data-testid=chat-composer-input]")?.focus();
  };

  const roomDialog = newRoomModal && (
        <div className="modal-backdrop" onClick={() => setNewRoomModal(false)}>
          <div className="modal-panel" role="dialog" aria-modal="true" aria-label={tr.actions.newRoom} onClick={(e) => e.stopPropagation()}>
            <h3>{tr.actions.newRoom}</h3>
            <form onSubmit={handleCreateRoom}>
              <div className="form-group">
                <label className="form-label" htmlFor="room-title">{tr.chat.roomTitle}</label>
                <input
                  id="room-title"
                  className="input"
                  required
                  value={roomTitle}
                  onChange={(e) => setRoomTitle(e.target.value)}
                  placeholder="e.g. Release Sprint v1.0"
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="room-kind">{tr.chat.roomMode}</label>
                <select
                  id="room-kind"
                  className="select"
                  value={roomKind}
                  onChange={(e) => setRoomKind(e.target.value as "team" | "direct")}
                >
                  <option value="team">{tr.labels.groupChat}</option>
                  <option value="direct">{tr.labels.directChat}</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="room-goal">{tr.chat.roomGoal}</label>
                <input
                  id="room-goal"
                  className="input"
                  value={roomGoal}
                  onChange={(e) => setRoomGoal(e.target.value)}
                />
              </div>

              <div className="form-group">
                <span className="form-label">{tr.chat.roomAgents}</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }} role="group" aria-label={tr.chat.roomAgents}>
                  {agents.map((ag) => {
                    const checked = selectedAgents.includes(ag.id);
                    return (
                      <button
                        type="button"
                        key={ag.id}
                        aria-pressed={checked}
                        className={`mention-chip ${checked ? "btn-soft" : ""}`}
                        style={checked ? { background: "var(--accent-lavender-soft)", color: "var(--accent-lavender-text)", borderColor: "transparent" } : undefined}
                        onClick={() =>
                          setSelectedAgents((prev) =>
                            checked ? prev.filter((x) => x !== ag.id) : [...prev, ag.id]
                          )
                        }
                      >
                        <NubiMascot
                          size={20}
                          variant={ag.avatarVariant}
                          accessory={ag.avatarAccessory}
                          eyes={ag.avatarEyes}
                          accentColor={ag.accentColor}
                          animated={false}
                          label=""
                        />
                        {ag.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setNewRoomModal(false)}>
                  {tr.actions.cancel}
                </button>
                <button type="submit" className="btn btn-primary">
                  {tr.actions.save}
                </button>
              </div>
            </form>
          </div>
        </div>
  );

  if (!activeRoom) {
    if (!agents.length) return <div className="empty-state" style={{margin:"auto"}}>
      <NubiMascot size={96} mood="curious" label="Nubi"/>
      <p>{pt ? "Comece sua primeira conversa com o Nubi." : "Start your first conversation with Nubi."}</p>
      <button className="btn btn-primary" onClick={onOpenPersonal}>{pt ? "Começar" : "Get started"}</button>
    </div>;
    return (
      <div className="chat-layout no-inspector">
        {roomDialog}
        <div className="chat-pane">
          <div className="empty-state" style={{ margin: "auto" }}>
            <NubiMascot size={96} mood="curious" label={tr.mascot.label} />
            <div>
              <strong>{tr.actions.newRoom}</strong>
              <br />
              {tr.chat.retryHint} {agents.map((a) => a.name).join(", ")}.
            </div>
            <button
              className="btn btn-primary"
              onClick={() => {
                setSelectedAgents(agents.map((a) => a.id));
                setNewRoomModal(true);
              }}
              data-testid="btn-new-room"
            >
              <Plus size={15} />
              {tr.actions.newRoom}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const tokenLabel = (m: RoomMessage) => {
    const total = m.promptTokens + m.completionTokens;
    return total > 0 ? `${total} tok` : null;
  };

  const log = <div
          className="messages-stream"
          ref={streamRef}
          onScroll={handleStreamScroll}
          tabIndex={0}
          data-testid="messages-stream"
          aria-label={activeRoom.title}
        >
          {/* Only saved messages are announced; streamed text would be too chatty. */}
          <div role="log" aria-live="polite" style={{ display: "contents" }}>
          {!personal && activeRoom.goal && (
            <div className="room-goal">
              <Brain size={15} aria-hidden="true" />
              <span>
                <strong>{tr.chat.goal}:</strong> {activeRoom.goal}
              </span>
            </div>
          )}

          {!personal && messages.length === 0 && liveAgentIds.length === 0 && (
            <div className="empty-state">
              <AgentAvatar agent={roomAgents[0] ?? placeholderAgent("Nubi")} size={104} />
              <div>
                {tr.chat.retryHint} <strong>{roomAgents.map((a) => a.name).join(", ") || "—"}</strong>.
              </div>
            </div>
          )}

          {messages.map((message) => {
            const meta = parseMessageMeta(message.metadataJson);
            if (message.senderKind === "tool" && meta.phase) {
              const summary = meta.phase === "approval" ? actionSummary(meta.tool, message.content, pt)
                : meta.phase === "failed" && /^Permission denied:/i.test(message.content)
                  ? (pt ? "Ação não autorizada." : "Action not authorized.")
                  : meta.phase === "verified" && message.content === "OK"
                    ? (pt ? "Concluído." : "Completed.") : message.content;
              return <div className="goal-step" key={message.id} data-phase={meta.phase}>
                <small>{message.senderName} · <strong>{labels[meta.phase]}</strong> · {meta.tool && toolTitle(meta.tool, pt)}</small>
                <div dir="auto">{summary}</div>
                {meta.phase === "approval" && summary !== message.content &&
                  <details><summary>{pt ? "Dados da ação" : "Action details"}</summary><code>{message.content}</code></details>}
                {meta.phase==="verified" && meta.tool==="create_pdf" && <button type="button" className="btn btn-soft" onClick={async()=>{
                  const file=message.content.split(" · ")[0];
                  try{
                    const bytes=await nubiRpc<string>("download_pdf",{agentId:message.senderId,file});
                    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],{type:"application/pdf"}));
                    const link=document.createElement("a"); link.download=file;link.href=url;link.click();
                    setTimeout(()=>URL.revokeObjectURL(url),30000);
                  }catch(e){onNotify(String(e));}
                }}>{locale==="pt-BR"?"Baixar PDF":"Download PDF"}</button>}
                {meta.approval && pending.includes(meta.approval) && <div className="goal-approval-actions">
                  <p>{pt ? "Aprovar permite esta ação uma vez. Negar impede a execução. O resultado pode ser enviado à IA conectada." : "Approve allows this action once. Deny blocks it. The result may be shared with your AI provider."}</p>
                  {meta.tool && ROUTINE_ALLOW_TOOLS.has(meta.tool) && <p>{pt ? "Permitir rotina também autoriza usos futuros desta ferramenta quando a política permitir. Revogue em Avançado → Governança e Memória." : "Allow routine also grants future use of this tool where policy allows. Revoke it under Advanced → Governance & Memory."}</p>}
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                    <button type="button" className="btn btn-sm btn-soft" disabled={deciding.includes(meta.approval)} onClick={() => decide(meta.approval!, false)}>{tr.actions.deny}</button>
                    <button type="button" className="btn btn-sm btn-primary" disabled={deciding.includes(meta.approval)} onClick={() => decide(meta.approval!, true)}>{tr.actions.approve}</button>
                    {meta.tool && ROUTINE_ALLOW_TOOLS.has(meta.tool) && (
                      <button
                        type="button"
                        className="btn btn-sm btn-soft"
                        disabled={deciding.includes(meta.approval)} onClick={() => decide(meta.approval!, true, meta.tool)}
                      >
                        {locale === "pt-BR" ? "Aprovar e permitir rotina" : "Approve & allow routine"}
                      </button>
                    )}
                  </div>
                </div>}
              </div>;
            }
            if (message.senderKind === "user") {
              return (
                <div key={message.id} className="msg-row user" data-testid="chat-message-user">
                  <div className="msg-body">
                    <div className="msg-meta">
                      <strong>{pt ? "Você" : "You"}</strong>
                    </div>
                    <div className="msg-bubble">{message.content}</div>
                  </div>
                </div>
              );
            }
            const agent = agents.find((a) => a.id === message.senderId);
            if (message.senderKind === "system" && meta.error) {
              const raw = meta.reason ?? message.content.replace(/^⚠️\s*/, "");
              const explanation = chatError(raw, pt);
              const denied = /^Permission denied:/i.test(raw);
              return (
                <div key={message.id} className="msg-row system" data-testid="chat-message-error">
                  <div className="msg-avatar">
                    <NubiMascot
                      size={38}
                      variant={agent?.avatarVariant}
                      accentColor={agent?.accentColor}
                      mood="alert"
                      animated={false}
                      label={tr.mascot.label}
                    />
                  </div>
                  <div className="msg-body">
                    <div className="msg-meta">
                      <strong>{message.senderName}</strong>
                    </div>
                    <div className="msg-bubble">
                      {!denied && <p><strong>{message.senderName}</strong> {tr.chat.errorTitle}</p>}
                      <div role="alert">{explanation}</div>
                      {raw !== explanation && <details>
                        <summary>{pt ? "Detalhes técnicos" : "Technical details"}</summary>
                        <div dir="auto">{raw.replace(/^Provider error:\s*/i, "")}</div>
                      </details>}
                      {!denied && <div className="msg-actions">
                        {/provider|model|modelo|api key|sent nothing back/i.test(raw) && <button className="btn btn-sm btn-soft" onClick={onOpenProviders} data-testid="btn-open-providers">
                          <Plug size={13} />
                          {tr.chat.openProviders}
                        </button>}
                        <button className="btn btn-sm" onClick={() => retryAfter(message)} data-testid="btn-retry-reply">
                          <Repeat2 size={13} />
                          {tr.actions.retry}
                        </button>
                      </div>}
                    </div>
                  </div>
                </div>
              );
            }
            const tokens = tokenLabel(message);
            return (
              <div key={message.id} className={`msg-row ${message.senderKind}`} data-testid="chat-message-agent">
                <div className="msg-avatar">
                  <AgentAvatar agent={agent ?? placeholderAgent(message.senderName)} size={38} animated={false} />
                </div>
                <div className="msg-body">
                  <div className="msg-meta">
                    <strong>{message.senderName}</strong>
                    {agent && <span>· {agent.role}</span>}
                    {tokens && <span className="badge">{tokens}</span>}
                  </div>
                  <div className="msg-bubble">
                    <MessageContent content={message.content} />
                  </div>
                  {meta.stopped && <div className="msg-note">{tr.chat.stopped}</div>}
                  {meta.truncated && !meta.stopped && <div className="msg-note">{tr.chat.truncated}</div>}
                  {meta.actions && meta.actions.length > 0 && (
                    <div className="msg-note">
                      <span>{tr.chat.actionPrefix}</span>
                      {meta.actions.map((action, index) => (
                        <span key={index} className="action-chip">
                          {action.action}
                          {action.target ? ` → ${action.target}` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          </div>
          <div style={{ display: "contents" }}>
          {liveAgentIds.map((agentId) => {
            const agent = roomAgents.find((a) => a.id === agentId) ?? placeholderAgent(agentId);
            const draft = drafts[agentId];
            const waiting = pending.length > 0 && messages.some(message => {
              if (message.senderKind !== "tool" || message.senderId !== agentId) return false;
              const {approval} = parseMessageMeta(message.metadataJson);
              return !!approval && pending.includes(approval);
            });
            const elapsed = Math.max(0, Math.round((now - draft.startedAt) / 1000));
            return (
              <div key={`draft-${agentId}`} className="msg-row agent" data-testid={`typing-${agent.name}`}>
                <div className="msg-avatar">
                  <AgentAvatar agent={agent} size={38} activity={liveAgentIds.length > 1 ? "collaborating" : draft.text ? "working" : "thinking"} />
                </div>
                <div className="msg-body">
                  <div className="msg-meta">
                    <strong>{agent.name}</strong>
                    <span className="activity-text" role="status">
                      {waiting ? (pt ? "Aguardando sua aprovação" : "Waiting for your approval")
                        : draft.text ? tr.chat.typing : tr.chat.thinking} {elapsed}s
                    </span>
                  </div>
                  {draft.text ? (
                    <div className="msg-bubble" data-testid={`stream-${agent.name}`}>
                      <MessageContent content={draft.text} />
                      <span className="caret" aria-hidden="true" />
                    </div>
                  ) : (
                    <div className="typing-bubble" aria-hidden="true">
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          </div>
        </div>;

  return (
    <div className={`chat-layout ${home?"nubi-home":""} ${professional?"nubi-minimal":""} ${desk?"nubi-task":""} ${personal ? "personal-chat no-inspector" : ""} ${inspector ? "show-inspector" : ""}`}>
      <div className="chat-pane">
        {!personal && <div className="chat-roombar">
          <div className="room-tabs" role="tablist" aria-label={tr.nav.rooms}>
            {rooms.map((r) => (
              <button
                key={r.id}
                role="tab"
                aria-selected={r.id === activeRoom.id}
                className={`room-tab ${r.id === activeRoom.id ? "active" : ""}`}
                onClick={() => onSelectRoom(r.id)}
              >
                {r.kind === "team" ? <Users size={13} /> : <MessageCircle size={13} />}
                {r.title}
              </button>
            ))}
          </div>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => {
              setSelectedAgents(agents.map((a) => a.id));
              setNewRoomModal(true);
            }}
            data-testid="btn-new-room"
          >
            <Plus size={14} />
            {tr.actions.newRoom}
          </button>
          <button className="btn btn-sm btn-soft inspector-toggle" type="button" onClick={()=>setInspector(true)}>{pt ? "Memória" : "Memory"}</button>
        </div>}

        {home ? <section className="home-scene" data-testid="nubi-home">
          {!professional && <CloudOffice pt={pt}/>}
          <div className="home-actions">
            {!!messages.length && <button type="button" className="glass-action" onClick={closeHome}>
              <History size={18}/>{pt?"Histórico":"History"}
            </button>}
            <Appearance pt={pt}/>
          </div>
        </section> : <>
          {personal&&<div className="mission-title">
            <h2 title={request?.content}>{temporary?(pt?"Conversa temporária":"Temporary chat"):request?.content||(pt?"Conversa com Nubi":"Chat with Nubi")}</h2>
            {roomId&&!options&&<GoalControls compact key={roomId} room={roomId} pt={pt} onError={onNotify}/>}
            {tracking&&mood!=="approval"&&!liveAgentIds.length&&<button type="button" className="btn btn-soft btn-sm"
              aria-pressed={desk} onClick={()=>setCompactHistory(desk)}>{desk?(pt?"Só conversa":"Chat only"):(pt?"Ver atividade":"Activity")}</button>}
            <Appearance pt={pt}/>
          </div>}
          {desk?<Workbench pt={pt} state={work} agents={roomAgents} live={liveAgentIds} steps={steps}
            files={files} mood={mood} professional={professional} openTool={openTool}>
            {log}
          </Workbench>:log}
        </>}

        <form className="composer-bar" onSubmit={handleSend}>
          {home&&<h1>{pt?"O que vamos fazer hoje?":"What shall we do today?"}</h1>}
          {failure && <div role="alert" className="chat-error">{failure} <button type="button" className="btn btn-sm" onClick={()=>setFailure("")}>{pt ? "Fechar" : "Close"}</button></div>}
          {awaitingEcho && <div role="status">{pt ? "Enviando…" : "Sending…"}</div>}
          <div className="chat-options">
          {personal && options && <div className="personal-tools">
            <button className="mention-chip" type="button" aria-expanded={options} onClick={()=>setOptions(!options)}>{pt ? "Opções da conversa" : "Chat options"}</button>
            {options && <button type="button" className="mention-chip" onClick={onOpenRooms}>{pt ? "Salas e memória" : "Rooms and memory"}</button>}
          </div>}
          {(!personal || options || temporary) && <>
          <div className="composer-toggles">
            <label className={`toggle-pill ${temporary ? "is-on" : ""}`}>
              <input type="checkbox" checked={temporary} onChange={e=>{ephemeralId.current++;setTemporary(e.target.checked);setEphemeral("")}}/>
              <span>{locale==="pt-BR"?"Temporário · sem ferramentas":"Temporary · no tools"}</span>
            </label>
          </div>
          {temporary && <div role="status" style={{maxHeight:160,overflow:"auto",whiteSpace:"pre-wrap"}}>{ephemeral || (locale==="pt-BR"?"Uma resposta sem histórico local. O provedor recebe a pergunta.":"One response without local history. Your provider receives the question.")}</div>}
          </>}
          {roomId && (!personal || options) && <GoalControls compact={personal && !options} key={roomId} room={roomId} pt={locale==="pt-BR"} onError={onNotify}/>}
          {!personal && <div className="composer-mentions">
            <span className="composer-mentions-label">{tr.chat.mention}</span>
            <button type="button" className="mention-chip" onClick={() => insertMention("team")}>
              @team
            </button>
            {roomAgents.map((ag) => (
              <button
                type="button"
                key={ag.id}
                className="mention-chip"
                onClick={() => insertMention(ag.name)}
                aria-label={`@${ag.name}`}
              >
                <NubiMascot
                  size={20}
                  variant={ag.avatarVariant}
                  accessory={ag.avatarAccessory}
                  eyes={ag.avatarEyes}
                  accentColor={ag.accentColor}
                  animated={false}
                  label=""
                />
                @{ag.name}
              </button>
            ))}
          </div>}
          </div>
          <div className="composer-row">

            {liveAgentIds.length > 0 && (
              <button type="button" className="stop-btn" onClick={handleStop} data-testid="btn-stop-replies">
                <Square size={11} fill="currentColor" aria-hidden="true" />
                {tr.actions.stop}
              </button>
            )}
            {personal&&<div className="composer-tools">
              {!temporary&&roomAgents[0]&&<FileReference pt={pt} agentId={roomAgents[0].id}
                choose={path=>setPrompt((input.trimEnd()+" "+JSON.stringify(path)+" ").trimStart())}/>}
              <button type="button" aria-expanded={options} onClick={()=>setOptions(!options)}
                title={pt?"Opções da conversa":"Chat options"} aria-label={pt?"Opções da conversa":"Chat options"}>
                <SlidersHorizontal/>
              </button>
            </div>}
            <textarea ref={composerRef} rows={input.includes("\n") ? 3 : 1}
              className="input"
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) handleSend(e);
              }}
              data-testid="chat-composer-input"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (personal) onSaveDraft?.(temporary ? "" : e.target.value);
                setTyping(e.target.value.trim().length > 0);
              }}
              placeholder={home ? (pt?"Me conta sua ideia…":"Tell me your idea…") :
                desk?(pt?"Enviar orientação…":"Send guidance…"):personal ? prompt : pt ? "Escreva uma mensagem…" : "Write a message…"}
              aria-label={personal ? prompt : tr.labels.messagePlaceholder}
              autoComplete="off"
            />
            <button
              type="submit"
              className="btn btn-primary send-btn"
              disabled={awaitingEcho || !input.trim()}
              data-testid="chat-send-btn"
              aria-label={tr.actions.send}
              title={tr.actions.send}
            >
              <Send size={home?24:18} fill={personal?"currentColor":"none"} aria-hidden="true" />
            </button>
          </div>
          {home&&<div className="home-ideas">
            <button type="button" disabled={!!input.trim()} onClick={()=>setPrompt(pt?"Pesquise sobre ":"Research ")}><Search/>{pt?"Pesquisar":"Research"}</button>
            <button type="button" disabled={!!input.trim()} onClick={()=>setPrompt(pt?"Confira os arquivos da sua pasta e proponha uma organização antes de fazer alterações.":"Review the files in your workspace and suggest a plan before making changes.")}><Folder/>{pt?"Organizar arquivos":"Organize files"}</button>
            <button type="button" disabled={!!input.trim()} onClick={()=>setPrompt(pt?"Todos os dias às 9h, ":"Every day at 9am, ")}><CalendarDays/>{pt?"Criar rotina":"Create routine"}</button>
          </div>}
        </form>
      </div>

      {/* Right inspector: who is in the room, and what the team remembers */}
      {!personal && <aside className="inspector-pane" aria-label={tr.chat.agentsInRoom}>
        <button type="button" className="btn btn-soft inspector-toggle" onClick={()=>setInspector(false)}>{pt ? "Voltar ao chat" : "Back to chat"}</button>
        <div>
          <h4 className="section-title">
            {tr.chat.agentsInRoom} ({roomAgents.length})
          </h4>
          <div className="roster-list">
            {roomAgents.map((ag) => {
              const busy = ag.status === "thinking" || ag.status === "working";
              const statusKey = ag.status === "thinking" || ag.status === "working" || ag.status === "waiting_approval"
                ? ag.status
                : "idle";
              return (
                <div key={ag.id} className={`roster-row ${busy ? "is-busy" : ""}`}>
                  <AgentAvatar agent={ag} size={34} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: "0.84rem", fontWeight: 700 }}>{ag.name}</div>
                    <div style={{ fontSize: "0.73rem", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {ag.providerId}
                    </div>
                  </div>
                  <span className={`badge badge-status ${busy ? "badge-lavender is-busy" : "badge-mint"}`}>
                    {tr.status[statusKey]}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="inspector-section">
          <h4>
            <Brain size={15} color="var(--accent-lavender)" aria-hidden="true" />
            {tr.chat.memoryTitle}
          </h4>

          <input
            className="input"
            style={{ marginBottom: 8, fontSize: "0.8rem", padding: "6px 10px" }}
            value={memorySearch}
            onChange={(e) => setMemorySearch(e.target.value)}
            placeholder={tr.labels.searchMemories}
            aria-label={tr.labels.searchMemories}
          />

          <form onSubmit={handleAddMemory} style={{ display: "flex", gap: 6, marginBottom: 10 }}>
            <input
              className="input"
              data-testid="input-new-memory"
              style={{ fontSize: "0.8rem", padding: "6px 10px" }}
              value={newMemoryText}
              onChange={(e) => setNewMemoryText(e.target.value)}
              placeholder={tr.chat.newMemory}
              aria-label={tr.chat.newMemory}
            />
            <button type="submit" className="btn btn-sm btn-soft btn-icon" data-testid="btn-add-memory" aria-label={tr.actions.save}>
              <Plus size={14} />
            </button>
          </form>

          <label className={`toggle-pill ${memoryOff ? "is-on" : ""}`} style={{ marginBottom: 8 }}>
            <input type="checkbox" checked={memoryOff} onChange={e=>nubiRpc<boolean>("memory_privacy",{disabled:e.target.checked}).then(setMemoryOff).catch(e=>onNotify(String(e)))}/>
            <span>{locale==="pt-BR"?"Pausar memória automática e dos agentes":"Pause automatic and agent memory"}</span>
          </label>
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {memories.slice(0, 24).map((mem) => (
              <div key={`${mem.store || "legacy"}:${mem.id}`} className="memory-card">
                <div className="memory-card-head">
                  <span className="badge badge-lavender">{mem.category}</span>
                  {mem.store === "cognitive" && (
                    <span className="badge badge-mint">{mem.source || mem.memoryType || "learned"}</span>
                  )}
                  <button type="button" className="btn btn-sm" onClick={()=>setEditing(mem)}>{locale==="pt-BR"?"Editar":"Edit"}</button>
                  <button
                    className="btn btn-sm btn-icon btn-plain"
                    onClick={() => handleDeleteMemory(mem.id)}
                    title={tr.actions.delete}
                    aria-label={tr.actions.delete}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                {editing?.id===mem.id ? <form onSubmit={e=>{
                  e.preventDefault();
                  nubiRpc("edit_memory",{id:mem.id,content:editing.content}).then(()=>{setEditing(undefined);loadMemories()}).catch(e=>onNotify(String(e)));
                }}>
                  <textarea className="input" aria-label={tr.chat.newMemory} value={editing.content} onChange={e=>setEditing({...editing,content:e.target.value})}/>
                  <button className="btn btn-sm" type="submit">{tr.actions.save}</button>
                  <button className="btn btn-sm" type="button" onClick={()=>setEditing(undefined)}>{tr.actions.cancel}</button>
                </form>: <div style={{ color: "var(--text-primary)", lineHeight: 1.45 }}>{mem.content}</div>}
              </div>
            ))}
          </div>
        </div>
      </aside>}

      {roomDialog}
    </div>
  );
};

export default ChatRoomsPanel;
