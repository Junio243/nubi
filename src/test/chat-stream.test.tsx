import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ChatRoomsPanel } from "../components/ChatRoomsPanel";
import type { NubiRealtimeEvent } from "../api/bridge";
import type { AgentProfile, ChatRoom, RoomMessage } from "../types/nubi";

// The backend is replaced by a hand-cranked event bus: the test plays the gateway and emits
// the same `nubi-event` frames the Rust core would send over the WebSocket.
const backend = vi.hoisted(() => ({
  listeners: new Set<(ev: NubiRealtimeEvent) => void>(),
  history: [] as unknown[],
  rpc: vi.fn(),
  finishSend: null as ((value: unknown) => void) | null,
}));

vi.mock("../api/bridge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/bridge")>();
  return {
    ...actual,
    isTauriDesktop: () => false,
    getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1", token: "test-token" }),
    saveRemoteCredentials: () => {},
    subscribeNubiEvents: (onEvent: (ev: NubiRealtimeEvent) => void) => {
      backend.listeners.add(onEvent);
      return () => {
        backend.listeners.delete(onEvent);
      };
    },
    nubiRpc: backend.rpc,
    dockNativeBrowser: async () => true,
    closeNativeBrowser: async () => {},
  };
});

const ROOM: ChatRoom = {
  id: "room-1",
  title: "Sala da equipe",
  kind: "direct",
  goal: "",
  agentIds: ["agent-zephyr"],
  createdAt: "",
  updatedAt: "",
};

const ZEPHYR: AgentProfile = {
  id: "agent-zephyr",
  name: "Zephyr",
  role: "Cloud Bot",
  personality: "Gentle.",
  avatarVariant: "cat",
  avatarAccessory: "glasses",
  avatarEyes: "round",
  accentColor: "#66B2FF",
  mood: "happy",
  providerId: "openai-compatible",
  model: "nubi-mini",
  workspacePath: "/workspaces/zephyr",
  autonomyLevel: "balanced",
  allowedTools: ["remember_fact"],
  status: "idle",
  createdAt: "",
  updatedAt: "",
};

const message = (fields: Partial<RoomMessage> & Pick<RoomMessage, "id" | "senderKind" | "senderName" | "content">): RoomMessage => ({
  roomId: ROOM.id,
  senderId: null,
  metadataJson: "{}",
  promptTokens: 0,
  completionTokens: 0,
  createdAt: "2026-12-19T00:00:00Z",
  ...fields,
});

const emit = (ev: NubiRealtimeEvent) =>
  act(() => {
    backend.listeners.forEach((listen) => listen(ev));
  });

function mount() {
  const props = {
    onSelectRoom: vi.fn(),
    onRefreshRooms: vi.fn(async () => {}),
    onNotify: vi.fn(),
    onOpenProviders: vi.fn(),
    onTypingChange: vi.fn(),
  };
  render(
    <ChatRoomsPanel
      locale="pt-BR"
      rooms={[ROOM]}
      activeRoomId={ROOM.id}
      agents={[ZEPHYR]}
      {...props}
    />
  );
  return props;
}

describe("ChatRoomsPanel live replies", () => {
  beforeEach(() => {
    backend.listeners.clear();
    backend.history = [
      message({ id: "m1", senderKind: "user", senderName: "You", content: "oi" }),
      message({
        id: "m2",
        senderKind: "system",
        senderId: ZEPHYR.id,
        senderName: ZEPHYR.name,
        content: "Zephyr could not answer just now.",
        metadataJson: JSON.stringify({
          error: true,
          providerId: "openai-compatible",
          reason: "Provider error: api.example.com accepted the request but sent nothing back for 120s",
          model: "nubi-mini",
        }),
      }),
    ];
    backend.finishSend = null;
    backend.rpc.mockReset();
    backend.rpc.mockImplementation(async (command: string) => {
      switch (command) {
        case "list_messages":
          return [...backend.history];
        case "send_room_message":
          return new Promise((resolve) => {
            backend.finishSend = resolve;
          });
        case "cancel_turns":
          return { cancelled: 1 };
        default:
          return [];
      }
    });
  });

  it("explains a failed reply and offers a way out", async () => {
    const props = mount();

    expect(await screen.findByTestId("chat-message-user")).toHaveTextContent("oi");
    const failure = screen.getByTestId("chat-message-error");
    expect(failure).toHaveTextContent(/Zephyr não consegui responder agora/);
    expect(failure).toHaveTextContent("sent nothing back for 120s");
    // The backend's error-type label and the model stay out of the sentence people read.
    expect(failure.textContent).not.toContain("Provider error");

    fireEvent.click(screen.getByTestId("btn-open-providers"));
    expect(props.onOpenProviders).toHaveBeenCalledTimes(1);
  });

  it("shows an agent thinking, streams its words live, and can stop it", async () => {
    const props = mount();
    await screen.findByTestId("chat-message-user");

    fireEvent.change(screen.getByTestId("chat-composer-input"), {
      target: { value: "Qual é o plano?" },
    });
    expect(props.onTypingChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByTestId("chat-send-btn"));
    expect(backend.rpc).toHaveBeenCalledWith("send_room_message", {
      roomId: ROOM.id,
      content: "Qual é o plano?",
    });

    // The turn starts: a typing bubble with a thinking mascot.
    emit({ topic: "agent.turn", payload: { roomId: ROOM.id, agentId: ZEPHYR.id, phase: "started" } });
    expect(screen.getByTestId("typing-Zephyr")).toHaveTextContent("pensando");

    // Words arrive piece by piece.
    emit({ topic: "agent.delta", payload: { roomId: ROOM.id, agentId: ZEPHYR.id, text: "Olá! ", chars: 5 } });
    emit({ topic: "agent.delta", payload: { roomId: ROOM.id, agentId: ZEPHYR.id, text: "Posso ajudar.", chars: 18 } });
    expect(screen.getByTestId("stream-Zephyr")).toHaveTextContent("Olá! Posso ajudar.");
    expect(screen.getByTestId("typing-Zephyr")).toHaveTextContent("escrevendo");
    // A draft is on screen, but it is not announced as a saved message yet.
    expect(screen.getByRole("log").textContent).not.toContain("Posso ajudar");

    // Stop reaches the backend for this room.
    fireEvent.click(screen.getByTestId("btn-stop-replies"));
    expect(backend.rpc).toHaveBeenCalledWith("cancel_turns", { roomId: ROOM.id });

    // Whatever was written is kept as a message, flagged as stopped.
    const saved = message({
      id: "m3",
      senderKind: "agent",
      senderId: ZEPHYR.id,
      senderName: ZEPHYR.name,
      content: "Olá! Posso ajudar.",
      metadataJson: JSON.stringify({ stopped: true }),
      promptTokens: 10,
      completionTokens: 4,
    });
    backend.history.push(saved);
    emit({ topic: "room.message", payload: saved });
    emit({ topic: "agent.turn", payload: { roomId: ROOM.id, agentId: ZEPHYR.id, phase: "stopped" } });
    expect(screen.queryByTestId("typing-Zephyr")).toBeNull();
    expect(screen.getByRole("log").textContent).toContain("Olá! Posso ajudar.");
    expect(screen.getByText("Resposta interrompida.")).toBeInTheDocument();

    await act(async () => {
      backend.finishSend?.([]);
    });
    expect(props.onNotify).not.toHaveBeenCalled();
  });

  it("ignores the traffic of other rooms", async () => {
    mount();
    await screen.findByTestId("chat-message-user");

    emit({ topic: "agent.turn", payload: { roomId: "room-elsewhere", agentId: ZEPHYR.id, phase: "started" } });
    emit({ topic: "agent.delta", payload: { roomId: "room-elsewhere", agentId: ZEPHYR.id, text: "segredo", chars: 6 } });

    expect(screen.queryByTestId("typing-Zephyr")).toBeNull();
    expect(screen.queryByText(/segredo/)).toBeNull();
  });

  it("re-asks the question that came before a failed reply", async () => {
    mount();
    await screen.findByTestId("chat-message-user");

    fireEvent.click(screen.getByTestId("btn-retry-reply"));

    expect(backend.rpc).toHaveBeenCalledWith("send_room_message", { roomId: ROOM.id, content: "oi" });
  });
});
