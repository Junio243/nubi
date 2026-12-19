import React, { useEffect, useRef, useState } from "react";
import {
  AgentProfile,
  ChatRoom,
  MemoryEntry,
  RoomMessage,
} from "../types/nubi";
import { NubiMascot } from "./NubiMascot";
import { Locale, t } from "../i18n/translations";
import { nubiRpc } from "../api/bridge";
import {
  Send,
  Plus,
  Users,
  Brain,
  Trash2,
  Sparkles,
} from "lucide-react";

interface ChatRoomsPanelProps {
  locale: Locale;
  rooms: ChatRoom[];
  activeRoomId: string;
  agents: AgentProfile[];
  onSelectRoom: (roomId: string) => void;
  onRefreshRooms: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ChatRoomsPanel: React.FC<ChatRoomsPanelProps> = ({
  locale,
  rooms,
  activeRoomId,
  agents,
  onSelectRoom,
  onRefreshRooms,
  onNotify,
}) => {
  const tr = t(locale);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [memorySearch, setMemorySearch] = useState("");
  const [newMemoryText, setNewMemoryText] = useState("");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [newRoomModal, setNewRoomModal] = useState(false);
  const [roomTitle, setRoomTitle] = useState("");
  const [roomKind, setRoomKind] = useState<"team" | "direct">("team");
  const [roomGoal, setRoomGoal] = useState("");
  const [selectedAgents, setSelectedAgents] = useState<string[]>(
    agents.map((a) => a.id)
  );
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const activeRoom = rooms.find((r) => r.id === activeRoomId) || rooms[0];

  const loadMessagesAndMemories = async () => {
    if (!activeRoom) return;
    const [msgs, mems] = await Promise.all([
      nubiRpc<RoomMessage[]>("list_messages", { roomId: activeRoom.id }),
      nubiRpc<MemoryEntry[]>("list_memories", {
        query: memorySearch.trim() || null,
      }),
    ]);
    setMessages(msgs);
    setMemories(mems);
  };

  useEffect(() => {
    loadMessagesAndMemories();
  }, [activeRoom?.id, memorySearch]);

  useEffect(() => {
    if (typeof streamEndRef.current?.scrollIntoView === "function") {
      streamEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoom || !input.trim() || sending) return;
    const text = input.trim();
    setInput("");
    setSending(true);
    try {
      await nubiRpc<RoomMessage[]>("send_room_message", {
        roomId: activeRoom.id,
        content: text,
      });
      await loadMessagesAndMemories();
    } catch (err) {
      onNotify(String(err));
    } finally {
      setSending(false);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomTitle.trim() || selectedAgents.length === 0) return;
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
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemoryText.trim()) return;
    await nubiRpc("store_memory", {
      category: "fact",
      content: newMemoryText.trim(),
      tags: ["team-context"],
      importance: 4,
    });
    setNewMemoryText("");
    await loadMessagesAndMemories();
  };

  const handleDeleteMemory = async (id: string) => {
    await nubiRpc("delete_memory", { id });
    await loadMessagesAndMemories();
  };

  const insertMention = (name: string) => {
    setInput((prev) => `${prev}${prev.endsWith(" ") || !prev ? "" : " "}@${name} `);
  };

  const roomAgents = agents.filter((a) => activeRoom?.agentIds.includes(a.id));

  return (
    <div className="chat-layout">
      <div className="chat-pane">
        {/* Room Selector Strip */}
        <div
          style={{
            padding: "10px 22px",
            borderBottom: "1px solid var(--border-subtle)",
            background: "var(--bg-surface)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {rooms.map((r) => (
              <button
                key={r.id}
                className={`btn btn-sm ${r.id === activeRoom?.id ? "btn-soft" : ""}`}
                onClick={() => onSelectRoom(r.id)}
              >
                <Users size={13} />
                {r.title}
                <span className="badge" style={{ marginLeft: 2 }}>
                  {r.kind === "team" ? tr.labels.groupChat : tr.labels.directChat}
                </span>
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
        </div>

        {/* Messages Stream */}
        <div className="messages-stream">
          {activeRoom?.goal && (
            <div
              style={{
                padding: "10px 14px",
                borderRadius: "var(--radius-sm)",
                background: "var(--accent-lavender-soft)",
                color: "var(--text-secondary)",
                fontSize: "0.81rem",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Sparkles size={15} color="var(--accent-lavender)" />
              <span>
                <strong>{locale === "pt-BR" ? "Objetivo da Sala:" : "Room Goal:"}</strong>{" "}
                {activeRoom.goal}
              </span>
            </div>
          )}

          {messages.map((m) => {
            const ag = agents.find((a) => a.id === m.senderId);
            return (
              <div
                key={m.id}
                className={`msg-row ${m.senderKind === "user" ? "user" : "agent"}`}
              >
                {m.senderKind !== "user" && (
                  <NubiMascot
                    size={38}
                    variant={ag?.avatarVariant || "nubi-core"}
                    accentColor={ag?.accentColor || "#8B76F6"}
                    mood={m.senderKind === "system" ? "alert" : "happy"}
                    animated={false}
                  />
                )}
                <div>
                  <div className="msg-meta">
                    <strong>{m.senderName}</strong>
                    {ag && <span>· {ag.role}</span>}
                    {(m.promptTokens > 0 || m.completionTokens > 0) && (
                      <span className="badge">
                        {m.promptTokens + m.completionTokens} tok
                      </span>
                    )}
                  </div>
                  <div className="msg-bubble">{m.content}</div>
                </div>
              </div>
            );
          })}
          <div ref={streamEndRef} />
        </div>

        {/* Composer with Quick @Mentions */}
        <form className="composer-bar" onSubmit={handleSend}>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
              {locale === "pt-BR" ? "Mencionar / Delegar:" : "Mention / Delegate:"}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => insertMention("team")}
            >
              @team ({locale === "pt-BR" ? "Todos em paralelo" : "All in parallel"})
            </button>
            {roomAgents.map((ag) => (
              <button
                type="button"
                key={ag.id}
                className="btn btn-sm"
                onClick={() => insertMention(ag.name)}
              >
                @{ag.name}
              </button>
            ))}
          </div>
          <div className="composer-row">
            <input
              className="input"
              data-testid="chat-composer-input"
              value={input}
              disabled={sending}
              onChange={(e) => setInput(e.target.value)}
              placeholder={tr.labels.messagePlaceholder}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={sending || !input.trim()}
              data-testid="chat-send-btn"
            >
              <Send size={15} />
              {sending ? "..." : tr.actions.send}
            </button>
          </div>
        </form>
      </div>

      {/* Right Inspector: Room Roster + Persistent FTS5 Contextual Memory */}
      <aside className="inspector-pane">
        <div>
          <h4 style={{ margin: "0 0 8px", fontSize: "0.85rem" }}>
            {locale === "pt-BR" ? "Agentes na Conversa" : "Agents in Room"} ({roomAgents.length})
          </h4>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {roomAgents.map((ag) => (
              <div
                key={ag.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  padding: "7px 9px",
                  borderRadius: "var(--radius-xs)",
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <NubiMascot
                  size={30}
                  variant={ag.avatarVariant}
                  accentColor={ag.accentColor}
                  mood={ag.mood}
                  animated={ag.status !== "idle"}
                />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: "0.82rem", fontWeight: 650 }}>{ag.name}</div>
                  <div style={{ fontSize: "0.71rem", color: "var(--text-muted)" }}>
                    {ag.providerId}
                  </div>
                </div>
                <span className="badge">{ag.status}</span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 14 }}>
          <h4 style={{ margin: "0 0 8px", fontSize: "0.85rem", display: "flex", alignItems: "center", gap: 6 }}>
            <Brain size={15} color="var(--accent-lavender)" />
            {locale === "pt-BR" ? "Memória Persistente (FTS5)" : "Persistent Memory (FTS5)"}
          </h4>

          <input
            className="input"
            style={{ marginBottom: 8, fontSize: "0.8rem", padding: "6px 10px" }}
            value={memorySearch}
            onChange={(e) => setMemorySearch(e.target.value)}
            placeholder={tr.labels.searchMemories}
          />

          <form onSubmit={handleAddMemory} style={{ display: "flex", gap: 6, marginBottom: 10 }}>
            <input
              className="input"
              data-testid="input-new-memory"
              style={{ fontSize: "0.8rem", padding: "6px 10px" }}
              value={newMemoryText}
              onChange={(e) => setNewMemoryText(e.target.value)}
              placeholder={
                locale === "pt-BR" ? "Salvar fato ou decisão..." : "Add team fact or decision..."
              }
            />
            <button type="submit" className="btn btn-sm btn-soft" data-testid="btn-add-memory">
              <Plus size={14} />
            </button>
          </form>

          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {memories.slice(0, 12).map((mem) => (
              <div
                key={mem.id}
                style={{
                  padding: "8px 10px",
                  borderRadius: "var(--radius-xs)",
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  fontSize: "0.78rem",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                  <span className="badge badge-lavender">{mem.category}</span>
                  <button
                    className="btn btn-sm btn-icon"
                    style={{ padding: 2, border: "none" }}
                    onClick={() => handleDeleteMemory(mem.id)}
                    title={tr.actions.delete}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div style={{ color: "var(--text-primary)", lineHeight: 1.4 }}>{mem.content}</div>
              </div>
            ))}
          </div>
        </div>
      </aside>

      {newRoomModal && (
        <div className="modal-backdrop" onClick={() => setNewRoomModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{tr.actions.newRoom}</h3>
            <form onSubmit={handleCreateRoom}>
              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Título da Sala" : "Conversation Title"}
                </label>
                <input
                  className="input"
                  required
                  value={roomTitle}
                  onChange={(e) => setRoomTitle(e.target.value)}
                  placeholder="e.g. Release Sprint v1.0"
                />
              </div>

              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Modalidade" : "Room Mode"}
                </label>
                <select
                  className="select"
                  value={roomKind}
                  onChange={(e) => setRoomKind(e.target.value as "team" | "direct")}
                >
                  <option value="team">{tr.labels.groupChat}</option>
                  <option value="direct">{tr.labels.directChat}</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Objetivo Compartilhado" : "Shared Team Goal"}
                </label>
                <input
                  className="input"
                  value={roomGoal}
                  onChange={(e) => setRoomGoal(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">
                  {locale === "pt-BR" ? "Agentes Participantes" : "Participating Agents"}
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {agents.map((ag) => {
                    const checked = selectedAgents.includes(ag.id);
                    return (
                      <button
                        type="button"
                        key={ag.id}
                        className={`btn btn-sm ${checked ? "btn-soft" : ""}`}
                        onClick={() =>
                          setSelectedAgents((prev) =>
                            checked ? prev.filter((x) => x !== ag.id) : [...prev, ag.id]
                          )
                        }
                      >
                        {ag.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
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
      )}
    </div>
  );
};
