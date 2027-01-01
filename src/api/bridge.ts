import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriDesktop(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export function getRemoteConfig(): { baseUrl: string; token: string } {
  localStorage.removeItem("nubi_remote_token");
  return {
    baseUrl: sessionStorage.getItem("nubi_remote_url") || "http://127.0.0.1:1425",
    token: sessionStorage.getItem("nubi_remote_token") || "",
  };
}

export function saveRemoteCredentials(baseUrl: string, token: string): void {
  const url = new URL(baseUrl);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) ||
    url.username || url.password || url.search || url.hash) {
    throw new Error("Use HTTPS or a local gateway URL.");
  }
  const normalizedUrl = url.href.replace(/\/+$/, "");
  const normalizedToken = token.trim();
  sessionStorage.setItem("nubi_remote_url", normalizedUrl);
  sessionStorage.setItem("nubi_remote_token", normalizedToken);
  if (sharedWsKey !== `${normalizedUrl}|${normalizedToken}`) {
    closeSharedWs();
  }
}

/**
 * Invokes a real Nubi Rust backend command via Tauri IPC when running as a native desktop app,
 * or via the authenticated Rust HTTP/WebSocket gateway when connected remotely.
 */
export async function nubiRpc<T>(
  command: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  if (isTauriDesktop()) {
    return await invoke<T>("nubi_rpc", { command, args });
  }

  const { baseUrl, token } = getRemoteConfig();
  const resp = await fetch(`${baseUrl}/api/rpc`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ command, args }),
  });

  if (resp.status === 401) {
    throw new Error("REMOTE_UNAUTHORIZED");
  }

  const raw = await resp.text();
  let body: { ok?: boolean; data?: T; error?: string } | null = null;
  if (raw) {
    try {
      body = JSON.parse(raw) as { ok?: boolean; data?: T; error?: string };
    } catch {
      body = null;
    }
  }
  if (!resp.ok || !body?.ok) {
    throw new Error(body?.error || `Gateway RPC error (${resp.status})`);
  }
  return body.data as T;
}

export interface NubiRealtimeEvent {
  topic: string;
  payload: unknown;
}

/** `agent.status`: an agent changed phase (`thinking` → `working` → `idle`). */
export interface AgentStatusPayload {
  agentId: string;
  roomId: string | null;
  status: "thinking" | "working" | "idle";
  mood: string;
}

/** `agent.delta`: a piece of a streamed answer, already batched by the Rust core. */
export interface AgentDeltaPayload {
  roomId?: string | null;
  taskId?: string | null;
  goalId?: string | null;
  agentId: string;
  text: string;
  chars: number;
}

/** `agent.turn`: lifecycle of one agent turn in a room. */
export interface AgentTurnPayload {
  roomId: string;
  agentId: string;
  goalId?: string | null;
  phase: "started" | "paused" | "completed" | "failed" | "stopped";
  error?: string | null;
  errorCode?: string | null;
}

/** `coordinator.plan`: live automatic intent routing & mini-helper selection. */
export type {
  BrowserActivitySnapshot as BrowserActivityPayload,
  CoordinatorPlanEvent as CoordinatorPlanPayload,
  TerminalOutputEvent as TerminalOutputPayload,
  WorkspaceStepEvent as WorkspaceStepPayload,
} from "../types/nubi";

/** Narrow helpers so panels can match on an event without casting by hand. */
export function isEvent<T>(ev: NubiRealtimeEvent, topic: string): T | null {
  return ev.topic === topic ? (ev.payload as T) : null;
}

type EventListener = (ev: NubiRealtimeEvent) => void;
const listeners = new Set<EventListener>();
let tauriUnlisten: (() => void) | null = null;
let tauriStarting = false;
let sharedWs: WebSocket | null = null;
let sharedWsKey = "";
let reconnectTimer: number | null = null;

function dispatchEvent(ev: NubiRealtimeEvent) {
  for (const listener of listeners) {
    try {
      listener(ev);
    } catch {
      // One subscriber error must never break other listeners.
    }
  }
}

function closeSharedWs() {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (sharedWs) {
    const ws = sharedWs;
    sharedWs = null;
    sharedWsKey = "";
    ws.onclose = null;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  }
}

function ensureTransport() {
  if (isTauriDesktop()) {
    if (tauriUnlisten || tauriStarting) return;
    tauriStarting = true;
    listen<NubiRealtimeEvent>("nubi-event", (event) => {
      dispatchEvent(event.payload);
    })
      .then((fn) => {
        tauriStarting = false;
        if (listeners.size === 0) fn();
        else tauriUnlisten = fn;
      })
      .catch(() => {
        tauriStarting = false;
      });
    return;
  }

  const { baseUrl, token } = getRemoteConfig();
  if (!token) return;
  const key = `${baseUrl}|${token}`;
  if (
    sharedWs &&
    sharedWsKey === key &&
    (sharedWs.readyState === WebSocket.OPEN || sharedWs.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }
  closeSharedWs();
  sharedWsKey = key;
  const wsBase = baseUrl.replace(/^http/, "ws");
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(token)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  const ws = new WebSocket(`${wsBase}/ws`, ["nubi", "auth." + encoded]);
  sharedWs = ws;
  ws.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data) as NubiRealtimeEvent;
      if (parsed && parsed.topic) {
        dispatchEvent(parsed);
      }
    } catch {
      // ignore malformed frames
    }
  };
  ws.onclose = () => {
    if (sharedWs === ws) {
      sharedWs = null;
      if (listeners.size > 0 && reconnectTimer === null) {
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          ensureTransport();
        }, 1200);
      }
    }
  };
}

/**
 * Subscribes to live backend events via one shared Tauri event listener or one shared
 * authenticated WebSocket, so switching panels never drops events during a handshake.
 */
export function subscribeNubiEvents(onEvent: EventListener): () => void {
  listeners.add(onEvent);
  ensureTransport();
  return () => {
    listeners.delete(onEvent);
    if (listeners.size === 0) {
      if (tauriUnlisten) {
        tauriUnlisten();
        tauriUnlisten = null;
      }
      closeSharedWs();
    }
  };
}
