import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActiveTurn,
  AgentProfile,
  ChatRoom,
  CoordinatorPlanEvent,
  MemoryEntry,
  PermissionRequest,
  ProviderConfig,
  RoomMessage,
  SanctuarySummary,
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
import { actionSummary, chatError, formatUserError } from "./chatFeedback";
import { GoalControls } from "./GoalControls";
import { MessageContent } from "./MessageContent";
import { NubiMascot, describeAvatar, type AccessoryKind, type Species } from "./NubiMascot";
import { NubiStage3D } from "./NubiStage3D";
import type { SanctuaryDomain, SanctuaryHelper, SanctuaryMood } from "./sanctuary3d";
import { ActivityCapsule } from "./ActivityCapsule";
import { QuickConnectCard } from "./QuickConnectCard";
import { detectIntentWhispers } from "./intentWhisper";
import { greeting } from "../hooks/useAppMood";
import {
  Brain,
  Clock,
  Download,
  FileText,
  MessageCircle,
  Plug,
  Plus,
  RefreshCw,
  Repeat2,
  Send,
  Square,
  Trash2,
  Users,
} from "lucide-react";

interface ChatRoomsPanelProps {
  personal?: boolean;
  pendingSetup?: boolean;
  hasReadyProvider?: boolean;
  providers?: ProviderConfig[];
  activePlan?: CoordinatorPlanEvent | null;
  dark?: boolean;
  accentColor?: string;
  onConnected?: () => Promise<void>;
  onWakeSend?: (text: string) => Promise<void>;
  savedDraft?: string;
  onSaveDraft?: (text: string) => void;
  onOpenRooms?: () => void;
  onOpenPersonal?: () => void;
  initialDraft?: { room: string; text: string };
  onDraftLoaded?: () => void;
  locale: Locale;
  rooms: ChatRoom[];
  activeRoomId: string;
  personalRoomId?: string | null;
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
  personal = false,
  pendingSetup = false,
  hasReadyProvider = true,
  providers = [],
  activePlan = null,
  dark = false,
  accentColor = "#8B76F6",
  onConnected,
  onWakeSend,
  savedDraft,
  onSaveDraft,
  onOpenRooms,
  onOpenPersonal,
  initialDraft,
  onDraftLoaded,
  locale,
  rooms,
  activeRoomId,
  personalRoomId = null,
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
  const [inspector, setInspector] = useState(false);
  const [deciding, setDeciding] = useState<string[]>([]);
  const [highlightConnect, setHighlightConnect] = useState(false);
  const [summary, setSummary] = useState<SanctuarySummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [petFeedback, setPetFeedback] = useState(false);
  const prompt = pt ? "O que você quer fazer?" : "What would you like to do?";
  const toolLabels: Record<string, string> = pt ? {
    run_command:"Executar comando", read_file:"Ler arquivo", write_file:"Salvar arquivo", list_files:"Listar arquivos",
    intelligent_navigate:"Abrir página", intelligent_search:"Pesquisar na internet", create_schedule:"Agendar rotina",
    manage_schedule:"Alterar rotina", remember_fact:"Guardar na memória", recall:"Consultar memória",
    create_team:"Criar equipe", delegate_task:"Delegar tarefa", create_pdf:"Criar PDF"
  } : {};
  const [temporary,setTemporary]=useState(false);
  const [ephemeral,setEphemeral]=useState("");
  const [memoryOff,setMemoryOff]=useState(false);
  const [editing,setEditing]=useState<MemoryEntry>();
  useEffect(()=>{nubiRpc<boolean>("memory_privacy").then(v=>setMemoryOff(v===true)).catch(()=>{});},[]);
  const [pending, setPending] = useState<string[]>([]);
  const refreshApprovals = (targetRoom?: string) => {
    const rid = targetRoom ?? roomIdRef.current;
    return nubiRpc<PermissionRequest[]>(
      "list_permission_requests",
      rid ? { roomId: rid } : {},
    ).then((items) =>
      setPending(
        (Array.isArray(items) ? items : [])
          .filter(
            (item) =>
              item.status === "pending" &&
              item.scope.startsWith("goal.") &&
              (!rid || !item.roomId || item.roomId === rid),
          )
          .map((item) => item.id),
      ),
    );
  };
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
    job.then(() => refreshApprovals()).catch(err => {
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
  const [roomFormError, setRoomFormError] = useState("");
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null);
  const [selectedAgents, setSelectedAgents] = useState<string[]>(agents.map((a) => a.id));

  useEffect(() => {
    if (!confirmDeleteRoomId) return;
    const timer = window.setTimeout(() => setConfirmDeleteRoomId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteRoomId]);

  const streamRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const echoTimer = useRef<number | null>(null);
  // Messages that arrive as events before the room's history finished loading.
  const earlyMessages = useRef<RoomMessage[]>([]);
  const loadedRoom = useRef<string | null>(null);
  const pendingSendRef = useRef<{ roomId: string; text: string } | null>(null);

  const confirmSendReceipt = (targetRoom: string) => {
    const pendingSend = pendingSendRef.current;
    if (!pendingSend || pendingSend.roomId !== targetRoom) return;
    pendingSendRef.current = null;
    setAwaitingEcho(false);
    setInput((prev) => (prev.trim() === pendingSend.text ? "" : prev));
    if (personal) onSaveDraft?.("");
    onTypingChange(false);
  };

  const roomAgents = agents.filter((a) => activeRoom?.agentIds.includes(a.id));
  const liveAgentIds = Object.keys(drafts);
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
          void refreshApprovals(roomId).catch(err => setFailure(formatUserError(err, pt)));
    let cancelled = false;
    loadedRoom.current = null;
    setMessages([]);
    setDrafts({});
    earlyMessages.current = [];
    stickToBottom.current = true;
    setAwaitingEcho(false);
    pendingSendRef.current = null;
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
        if (!cancelled) setFailure(formatUserError(err, pt));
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
          confirmSendReceipt(message.roomId);
          setAwaitingEcho(false);
          stickToBottom.current = true;
        }
        if (message.senderKind === "tool") {
          if (parseMessageMeta(message.metadataJson).phase === "approval") void refreshApprovals(current).catch(() => {});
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
          confirmSendReceipt(turn.roomId);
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
  }, [messages.length, streamedChars, liveAgentIds.length, roomId]);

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
    const room = activeRoom.id;
    setFailure("");
    setAwaitingEcho(true);
    pendingSendRef.current = { roomId: room, text: text.trim() };
    stickToBottom.current = true;
    if (echoTimer.current) window.clearTimeout(echoTimer.current);
    echoTimer.current = window.setTimeout(() => setAwaitingEcho(false), 4000);
    // Replies arrive as events; the promise resolves when every turn is done, which is the
    // moment to resync in case an event was missed, and reports immediate failures.
    nubiRpc("send_room_message", { roomId: room, content: text })
      .then(() => {
        confirmSendReceipt(room);
        if (roomIdRef.current === room && loadedRoom.current === room) {
          return nubiRpc<RoomMessage[]>("list_messages", { roomId: room }).then((fresh) => {
            if (roomIdRef.current === room) setMessages(fresh);
          });
        }
        return undefined;
      })
      .catch((err) => {
        if (roomIdRef.current !== room) return;
        pendingSendRef.current = null;
        setAwaitingEcho(false);
        setFailure(
          (pt
            ? "Não consegui confirmar o envio. Seu texto foi mantido — confira antes de tentar novamente. "
            : "Could not confirm delivery. Your text was kept — check before retrying. ") +
            formatUserError(err, pt),
        );
      });
  };

  const loadSummary = () => {
    if (!personal || pendingSetup || !roomId) return;
    setLoadingSummary(true);
    nubiRpc<SanctuarySummary>("sanctuary_summary", { roomId })
      .then((res) => {
        if (res && typeof res === "object") setSummary(res);
      })
      .catch(() => {
        // Keep chat resilient if summary RPC is unavailable in isolated tests
      })
      .finally(() => setLoadingSummary(false));
  };

  useEffect(() => {
    if (personal && roomId && !pendingSetup) loadSummary();
  }, [personal, roomId, pendingSetup, messages.length, liveAgentIds.length]);

  useEffect(() => {
    if (!petFeedback) return;
    const timer = window.setTimeout(() => setPetFeedback(false), 2400);
    return () => window.clearTimeout(timer);
  }, [petFeedback]);

  const downloadPdf = async (agentId: string | null | undefined, content: string) => {
    const file = content.split(" · ")[0];
    try {
      const bytes = await nubiRpc<string>("download_pdf", { agentId, file });
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], {
          type: "application/pdf",
        }),
      );
      const link = document.createElement("a");
      link.download = file;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      onNotify(String(e));
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || awaitingEcho) return;
    if (personal && (pendingSetup || !activeRoom)) {
      if (hasReadyProvider && onWakeSend) {
        setAwaitingEcho(true);
        void onWakeSend(text)
          .then(() => {
            setInput("");
            onSaveDraft?.("");
            onTypingChange(false);
          })
          .catch((err) => setFailure(formatUserError(err, pt)))
          .finally(() => setAwaitingEcho(false));
        return;
      }
      setHighlightConnect(true);
      setFailure(tr.sanctuary.sendPendingHint);
      window.setTimeout(() => setHighlightConnect(false), 2400);
      streamRef.current?.querySelector<HTMLElement>("[data-testid=quick-connect-card]")?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
      return;
    }
    if(temporary && roomAgents[0]){
      const id=++ephemeralId.current;
      setEphemeral("…");
      nubiRpc<string>("temporary_message",{agentId:roomAgents[0].id,content:text})
        .then(reply=>{
          if(id===ephemeralId.current){
            setEphemeral(reply);
            setInput("");
            if (personal) onSaveDraft?.("");
            onTypingChange(false);
          }
        })
        .catch(e=>{
          if(id===ephemeralId.current){
            setEphemeral("");
            setFailure(formatUserError(e, pt));
          }
        });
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

  const openNewRoomDialog = () => {
    setRoomFormError("");
    setRoomTitle("");
    setRoomGoal("");
    setRoomKind("team");
    setSelectedAgents(agents.map((a) => a.id));
    setNewRoomModal(true);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = roomTitle.trim();
    if (!cleanTitle) {
      setRoomFormError(
        pt ? "Informe um título para a conversa." : "Enter a title for the conversation.",
      );
      return;
    }
    const cleanAgents = Array.from(new Set(selectedAgents));
    if (cleanAgents.length === 0) {
      setRoomFormError(
        pt ? "Selecione pelo menos um agente." : "Select at least one agent.",
      );
      return;
    }
    setRoomFormError("");
    try {
      const created = await nubiRpc<ChatRoom>("create_room", {
        title: cleanTitle,
        kind: roomKind,
        goal: roomGoal.trim(),
        agentIds: cleanAgents,
      });
      setNewRoomModal(false);
      setRoomTitle("");
      setRoomGoal("");
      await onRefreshRooms();
      onSelectRoom(created.id);
    } catch (err) {
      const formatted = formatUserError(err, pt);
      setRoomFormError(formatted);
      onNotify(formatted);
    }
  };

  const handleDeleteRoom = async (targetId: string) => {
    setConfirmDeleteRoomId(null);
    try {
      await nubiRpc("delete_room", { roomId: targetId });
      await onRefreshRooms();
      const next =
        rooms.find((r) => r.id !== targetId && r.id === personalRoomId) ??
        rooms.find((r) => r.id !== targetId);
      if (next) onSelectRoom(next.id);
      onNotify(pt ? "Conversa excluída." : "Conversation deleted.");
    } catch (err) {
      onNotify(formatUserError(err, pt));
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
            <form onSubmit={handleCreateRoom} noValidate>
              {roomFormError && (
                <div
                  className="nubi2-inline-error"
                  role="alert"
                  data-testid="room-form-error"
                  style={{ marginBottom: 12, padding: "8px 12px", borderRadius: "var(--radius-sm)", background: "rgba(217, 79, 108, 0.12)", border: "1px solid rgba(217, 79, 108, 0.35)", color: "var(--accent-rose-text, #a62642)", fontSize: "0.82rem" }}
                >
                  {roomFormError}
                </div>
              )}
              <div className="form-group">
                <label className="form-label" htmlFor="room-title">{tr.chat.roomTitle}</label>
                <input
                  id="room-title"
                  className="input"
                  value={roomTitle}
                  onChange={(e) => {
                    setRoomTitle(e.target.value);
                    if (roomFormError) setRoomFormError("");
                  }}
                  placeholder="e.g. Release Sprint v1.0"
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="room-kind">{tr.chat.roomMode}</label>
                <select
                  id="room-kind"
                  className="select"
                  value={roomKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as "team" | "direct";
                    setRoomKind(nextKind);
                    if (nextKind === "direct") {
                      setSelectedAgents((prev) =>
                        prev.length > 0 ? [prev[0]] : agents[0] ? [agents[0].id] : [],
                      );
                    } else if (selectedAgents.length === 0) {
                      setSelectedAgents(agents.map((a) => a.id));
                    }
                  }}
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
                        onClick={() => {
                          if (roomFormError) setRoomFormError("");
                          setSelectedAgents((prev) =>
                            checked
                              ? prev.filter((x) => x !== ag.id)
                              : roomKind === "direct"
                                ? [ag.id]
                                : [...prev, ag.id],
                          );
                        }}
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

  const isPendingSanctuary = personal && (pendingSetup || !activeRoom);
  if (!activeRoom && !personal) {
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
              onClick={openNewRoomDialog}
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

  const whispers = personal ? detectIntentWhispers(input) : [];
  const hasMessages = messages.length > 0 || liveAgentIds.length > 0 || awaitingEcho;
  const hasPendingApproval = pending.length > 0;
  const lastMsg = messages[messages.length - 1];
  const lastIsError = Boolean(lastMsg && lastMsg.senderKind === "system" && parseMessageMeta(lastMsg.metadataJson).error);

  const sanctuaryMood: SanctuaryMood = (() => {
    if (petFeedback) return "celebrating";
    if (hasPendingApproval) return "approval";
    if (liveAgentIds.length > 0) {
      const hasText = liveAgentIds.some((id) => Boolean(drafts[id]?.text));
      return hasText ? "working" : "thinking";
    }
    if (input.trim().length > 0) return "listening";
    if (lastIsError) return "alert";
    if (!hasReadyProvider) return "sleeping";
    return "idle";
  })();

  const sanctuaryDomain: SanctuaryDomain = (() => {
    if (whispers.length > 0) return whispers[0].domain;
    if (activePlan && activePlan.roomId === roomId) {
      return activePlan.plan.domain as SanctuaryDomain;
    }
    return "general";
  })();

  const sanctuaryHelpers: SanctuaryHelper[] = (() => {
    if (!activePlan || (roomId && activePlan.roomId !== roomId)) return [];
    return activePlan.plan.helpers.map((h) => {
      const desc = describeAvatar(h.species, h.accessory, "sparkle");
      return {
        id: h.id,
        name: h.name,
        species: desc.species as Species,
        accessory: desc.accessory as AccessoryKind,
        accentColor: h.accentColor,
      };
    });
  })();

  const statusCaption = (() => {
    if (petFeedback) return tr.sanctuary.petDone;
    if (hasPendingApproval) return tr.sanctuary.approvalCaption;
    if (liveAgentIds.length > 0 && activePlan && activePlan.roomId === roomId) {
      return pt ? activePlan.plan.headlinePt : activePlan.plan.headlineEn;
    }
    if (liveAgentIds.length > 0) {
      return sanctuaryMood === "working" ? tr.chat.typing : tr.chat.thinking;
    }
    if (input.trim().length > 0) return tr.sanctuary.listeningCaption;
    if (lastIsError) return tr.sanctuary.alertCaption;
    if (!hasReadyProvider) return tr.sanctuary.pendingCaption;
    return tr.sanctuary.readyCaption;
  })();

  const activeCaps = new Set<string>();
  if (activePlan && (!roomId || activePlan.roomId === roomId)) {
    activePlan.plan.capabilities.forEach((c) => activeCaps.add(c));
  }
  for (const w of whispers) {
    if (w.domain === "research") activeCaps.add("web");
    if (w.domain === "files" || w.domain === "writing") activeCaps.add("files");
    if (w.domain === "routines") activeCaps.add("routines");
    if (w.domain === "coding") activeCaps.add("code");
  }
  if ((summary?.memoryCount ?? 0) > 0) activeCaps.add("memory");
  if ((summary?.schedules?.length ?? 0) > 0) activeCaps.add("routines");
  if ((summary?.recentFiles?.length ?? 0) > 0) activeCaps.add("files");

  // Group consecutive tool messages in personal sanctuary into sleek ActivityCapsules
  type StreamEntry =
    | { kind: "message"; message: RoomMessage }
    | { kind: "capsule"; id: string; messages: RoomMessage[] };
  const streamEntries: StreamEntry[] = [];
  if (personal) {
    for (const msg of messages) {
      const meta = parseMessageMeta(msg.metadataJson);
      if (msg.senderKind === "tool" && meta.phase) {
        const last = streamEntries[streamEntries.length - 1];
        if (last && last.kind === "capsule") {
          last.messages.push(msg);
        } else {
          streamEntries.push({ kind: "capsule", id: `cap-${msg.id}`, messages: [msg] });
        }
      } else {
        streamEntries.push({ kind: "message", message: msg });
      }
    }
  } else {
    for (const msg of messages) streamEntries.push({ kind: "message", message: msg });
  }

  const tokenLabel = (m: RoomMessage) => {
    const total = m.promptTokens + m.completionTokens;
    return total > 0 ? `${total} tok` : null;
  };

  const showDock = personal && hasMessages && !isPendingSanctuary;

  return (
    <div
      className={`chat-layout ${personal ? "personal-chat personal-sanctuary no-inspector" : ""} ${showDock ? "has-dock has-messages" : ""} ${inspector ? "show-inspector" : ""}`}
    >
      <div className="chat-pane">
        {personal && hasMessages && (
          <NubiStage3D
            variant="strip"
            mood={sanctuaryMood}
            domain={sanctuaryDomain}
            accentColor={accentColor}
            dark={dark}
            helpers={sanctuaryHelpers}
            statusCaption={statusCaption}
            pt={pt}
            onPet={() => setPetFeedback(true)}
          />
        )}

        {!personal && activeRoom && <div className="chat-roombar">
          <div className="room-tabs" role="tablist" aria-label={tr.nav.rooms}>
            {rooms.map((r) => {
              const canDelete = r.id !== personalRoomId && rooms.length > 1;
              const confirming = confirmDeleteRoomId === r.id;
              return (
                <div key={r.id} className="room-tab-wrap">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={r.id === activeRoom.id}
                    className={`room-tab ${r.id === activeRoom.id ? "active" : ""}`}
                    onClick={() => onSelectRoom(r.id)}
                  >
                    {r.kind === "team" ? <Users size={13} /> : <MessageCircle size={13} />}
                    {r.title}
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      className={`room-tab-del ${confirming ? "is-confirm" : ""}`}
                      data-testid={`btn-delete-room-${r.id}`}
                      aria-label={
                        confirming
                          ? pt
                            ? `Confirmar exclusão de ${r.title}`
                            : `Confirm delete ${r.title}`
                          : pt
                            ? `Excluir ${r.title}`
                            : `Delete ${r.title}`
                      }
                      title={
                        confirming
                          ? pt
                            ? "Clique novamente para excluir"
                            : "Click again to delete"
                          : pt
                            ? "Excluir conversa"
                            : "Delete conversation"
                      }
                      onClick={() => {
                        if (confirming) {
                          void handleDeleteRoom(r.id);
                        } else {
                          setConfirmDeleteRoomId(r.id);
                        }
                      }}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <button
            className="btn btn-sm btn-primary"
            onClick={openNewRoomDialog}
            data-testid="btn-new-room"
          >
            <Plus size={14} />
            {tr.actions.newRoom}
          </button>
          <button className="btn btn-sm btn-soft inspector-toggle" type="button" onClick={()=>setInspector(true)}>{pt ? "Memória" : "Memory"}</button>
        </div>}

        {/* A focusable scroll region; only the saved messages inside are announced (the log). */}
        <div
          className="messages-stream"
          ref={streamRef}
          onScroll={handleStreamScroll}
          tabIndex={0}
          data-testid="messages-stream"
          aria-label={activeRoom?.title || "Nubi"}
        >
          {/* Only saved messages are announced; streamed text would be too chatty. */}
          <div role="log" aria-live="polite" style={{ display: "contents" }}>
          {activeRoom?.goal && (
            <div className="room-goal">
              <Brain size={15} aria-hidden="true" />
              <span>
                <strong>{tr.chat.goal}:</strong> {activeRoom.goal}
              </span>
            </div>
          )}

          {personal && (!hasMessages || isPendingSanctuary) && (
            <section className="sanctuary-welcome" data-testid="sanctuary-welcome">
              <NubiStage3D
                variant="hero"
                mood={sanctuaryMood}
                domain={sanctuaryDomain}
                accentColor={accentColor}
                dark={dark}
                helpers={sanctuaryHelpers}
                statusCaption={statusCaption}
                pt={pt}
                onPet={() => setPetFeedback(true)}
              />
              <h2>{greeting(locale)}! {pt ? "O que vamos fazer hoje?" : "What shall we make today?"}</h2>
              <p className="sanctuary-welcome-sub">{tr.sanctuary.welcomeSub}</p>
              <div className="intent-sparks" role="group" aria-label={pt ? "Sugestões rápidas" : "Quick suggestions"}>
                {tr.sanctuary.sparks.map((spark) => (
                  <button
                    type="button"
                    key={spark.label}
                    className="spark-pill"
                    onClick={() => {
                      setInput(spark.text);
                      if (personal) onSaveDraft?.(spark.text);
                      streamRef.current?.parentElement?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
                    }}
                  >
                    {spark.label}
                  </button>
                ))}
              </div>
              {!hasReadyProvider && (
                <QuickConnectCard
                  pt={pt}
                  providers={providers}
                  highlighted={highlightConnect}
                  onConnected={async () => {
                    if (onConnected) await onConnected();
                    else await onRefreshRooms();
                  }}
                  onOpenAdvancedProviders={onOpenProviders}
                />
              )}
            </section>
          )}

          {!personal && messages.length === 0 && liveAgentIds.length === 0 && (
            <div className="empty-state">
              <AgentAvatar agent={roomAgents[0] ?? placeholderAgent("Nubi")} size={104} />
              <div>
                {tr.chat.retryHint} <strong>{roomAgents.map((a) => a.name).join(", ") || "—"}</strong>.
              </div>
            </div>
          )}

          {streamEntries.map((entry) => {
            if (entry.kind === "capsule") {
              return (
                <ActivityCapsule
                  key={entry.id}
                  messages={entry.messages}
                  pt={pt}
                  toolLabels={toolLabels}
                  pendingApprovals={pending}
                  deciding={deciding}
                  routineAllowTools={ROUTINE_ALLOW_TOOLS}
                  approveLabel={tr.actions.approve}
                  denyLabel={tr.actions.deny}
                  onDecide={decide}
                  onDownloadPdf={(agentId, content) => void downloadPdf(agentId, content)}
                />
              );
            }
            const message = entry.message;
            const meta = parseMessageMeta(message.metadataJson);
            if (message.senderKind === "tool" && meta.phase) {
              const summaryText = meta.phase === "approval" ? actionSummary(meta.tool, message.content, pt)
                : meta.phase === "failed" && /^Permission denied:/i.test(message.content)
                  ? (pt ? "Ação não autorizada." : "Action not authorized.")
                  : meta.phase === "verified" && message.content === "OK"
                    ? (pt ? "Concluído." : "Completed.") : message.content;
              return <div className="goal-step" key={message.id} data-phase={meta.phase}>
                <small>{message.senderName} · <strong>{labels[meta.phase]}</strong> · {meta.tool && (toolLabels[meta.tool] || meta.tool.replaceAll("_", " "))}</small>
                <div dir="auto">{summaryText}</div>
                {meta.phase === "approval" && summaryText !== message.content &&
                  <details><summary>{pt ? "Dados da ação" : "Action details"}</summary><code>{message.content}</code></details>}
                {meta.phase==="verified" && meta.tool==="create_pdf" && <button type="button" className="btn btn-soft" onClick={() => void downloadPdf(message.senderId, message.content)}>{locale==="pt-BR"?"Baixar PDF":"Download PDF"}</button>}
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
                    {agent && !personal && <span>· {agent.role}</span>}
                    {tokens && !personal && <span className="badge">{tokens}</span>}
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
        </div>

        <form className="composer-bar" onSubmit={handleSend}>
          {failure && <div role="alert" className="chat-error">{failure} <button type="button" className="btn btn-sm" onClick={()=>setFailure("")}>{pt ? "Fechar" : "Close"}</button></div>}
          {awaitingEcho && <div role="status">{pt ? "Enviando…" : "Sending…"}</div>}
          {whispers.length > 0 && (
            <div className="intent-whisper-row" aria-live="polite" data-testid="intent-whispers">
              {whispers.map((w) => (
                <span
                  key={w.id}
                  className="intent-whisper-chip"
                  style={{ ["--whisper-accent" as string]: w.accent }}
                >
                  <span className="whisper-dot" aria-hidden="true" />
                  {pt ? w.labelPt : w.labelEn}
                </span>
              ))}
            </div>
          )}
          <div className="chat-options">
          {personal && !isPendingSanctuary && <div className="personal-tools">
            <button className="mention-chip" type="button" aria-expanded={options} onClick={()=>setOptions(!options)}>{pt ? "Opções da conversa" : "Chat options"}</button>
            {options && <button type="button" className="mention-chip" onClick={onOpenRooms}>{pt ? "Salas e memória" : "Rooms and memory"}</button>}
          </div>}
          {(!personal || options || temporary) && !isPendingSanctuary && <>
          <div className="composer-toggles">
            <label className={`toggle-pill ${temporary ? "is-on" : ""}`}>
              <input type="checkbox" checked={temporary} onChange={e=>{ephemeralId.current++;setTemporary(e.target.checked);setEphemeral("")}}/>
              <span>{locale==="pt-BR"?"Temporário · sem ferramentas":"Temporary · no tools"}</span>
            </label>
          </div>
          {temporary && <div role="status" style={{maxHeight:160,overflow:"auto",whiteSpace:"pre-wrap"}}>{ephemeral || (locale==="pt-BR"?"Uma resposta sem histórico local. O provedor recebe a pergunta.":"One response without local history. Your provider receives the question.")}</div>}
          </>}
          {roomId && <GoalControls compact={personal && !options} key={roomId} room={roomId} pt={locale==="pt-BR"} onError={onNotify}/>}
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
            <textarea rows={input.includes("\n") ? 3 : 1}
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
              placeholder={personal ? prompt : pt ? "Escreva uma mensagem…" : "Write a message…"}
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
              <Send size={17} aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>

      {/* Desktop Living 3D Companion Dock for active personal chat */}
      {showDock && (
        <aside className="sanctuary-dock" aria-label="Nubi Sanctuary" data-testid="sanctuary-dock">
          <NubiStage3D
            variant="dock"
            mood={sanctuaryMood}
            domain={sanctuaryDomain}
            accentColor={accentColor}
            dark={dark}
            helpers={sanctuaryHelpers}
            statusCaption={statusCaption}
            pt={pt}
            onPet={() => setPetFeedback(true)}
          />

          <div className="dock-section">
            <div className="dock-section-head">
              <span>{tr.sanctuary.capabilitiesTitle}</span>
              {(activePlan?.providerName || summary?.activeProviderName) && (
                <span className="dock-provider-note">
                  {activePlan && activePlan.roomId === roomId
                    ? activePlan.providerName
                    : summary?.activeProviderName}
                </span>
              )}
            </div>
            <div className="capabilities-pulse">
              {(["web", "files", "routines", "code", "memory"] as const).map((cap) => (
                <span
                  key={cap}
                  className={`cap-chip ${activeCaps.has(cap) ? "is-active" : ""}`}
                >
                  {tr.sanctuary.capabilities[cap]}
                </span>
              ))}
            </div>
          </div>

          <div className="dock-section">
            <div className="dock-section-head">
              <span>{tr.sanctuary.shelfTitle}</span>
              <button
                type="button"
                className="btn btn-sm btn-icon btn-plain"
                onClick={loadSummary}
                aria-label={tr.actions.refresh}
                title={tr.actions.refresh}
              >
                <RefreshCw size={13} className={loadingSummary ? "spin-soft" : undefined} aria-hidden="true" />
              </button>
            </div>
            {(!summary || (summary.recentFiles.length === 0 && summary.schedules.length === 0)) ? (
              <p className="shelf-empty">{tr.sanctuary.shelfEmpty}</p>
            ) : (
              <div className="shelf-list">
                {summary.schedules.slice(0, 4).map((job) => (
                  <div key={job.id} className="shelf-item">
                    <div className="shelf-item-main">
                      <Clock size={13} aria-hidden="true" />
                      <span>{job.name}</span>
                    </div>
                    <span className={`badge ${job.enabled ? "badge-mint" : "badge-lavender"}`}>
                      {job.enabled ? (pt ? "Ativa" : "On") : (pt ? "Pausa" : "Paused")}
                    </span>
                  </div>
                ))}
                {summary.recentFiles.slice(0, 5).map((file) => (
                  <div key={file.relativePath} className="shelf-item">
                    <div className="shelf-item-main">
                      <FileText size={13} aria-hidden="true" />
                      <span title={file.relativePath}>{file.name}</span>
                    </div>
                    {file.name.toLowerCase().endsWith(".pdf") && roomAgents[0] && (
                      <button
                        type="button"
                        className="btn btn-sm btn-icon btn-plain"
                        onClick={() => void downloadPdf(roomAgents[0].id, file.relativePath)}
                        aria-label={pt ? `Baixar ${file.name}` : `Download ${file.name}`}
                      >
                        <Download size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      )}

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
