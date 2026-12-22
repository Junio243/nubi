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
  sessionStorage.setItem("nubi_remote_url", url.href.replace(/\/+$/, ""));
  sessionStorage.setItem("nubi_remote_token", token.trim());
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

  const body = await resp.json();
  if (!resp.ok || !body.ok) {
    throw new Error(body.error || `Gateway RPC error (${resp.status})`);
  }
  return body.data as T;
}

export async function dockNativeBrowser(
  url: string,
  rect: { x: number; y: number; width: number; height: number }
): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  await invoke("nubi_browser_dock", {
    url,
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
  return true;
}

export async function closeNativeBrowser(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke("nubi_browser_close");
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
  agentId: string;
  text: string;
  chars: number;
}

/** `agent.turn`: lifecycle of one agent turn in a room. */
export interface AgentTurnPayload {
  roomId: string;
  agentId: string;
  phase: "started" | "completed" | "failed" | "stopped";
}

/** Narrow helpers so panels can match on an event without casting by hand. */
export function isEvent<T>(ev: NubiRealtimeEvent, topic: string): T | null {
  return ev.topic === topic ? (ev.payload as T) : null;
}

/**
 * Subscribes to live backend events via Tauri native event bus or authenticated WebSocket.
 */
export function subscribeNubiEvents(
  onEvent: (ev: NubiRealtimeEvent) => void
): () => void {
  if (isTauriDesktop()) {
    let unlistenFn: (() => void) | null = null;
    let disposed = false;
    listen<NubiRealtimeEvent>("nubi-event", (event) => {
      onEvent(event.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenFn = fn;
    });
    return () => {
      disposed = true;
      if (unlistenFn) unlistenFn();
    };
  }

  const { baseUrl, token } = getRemoteConfig();
  if (!token) return () => {};

  const wsBase = baseUrl.replace(/^http/, "ws");
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(token)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const ws = new WebSocket(`${wsBase}/ws`, ["nubi", "auth." + encoded]);
  ws.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data) as NubiRealtimeEvent;
      if (parsed && parsed.topic) {
        onEvent(parsed);
      }
    } catch {
      // ignore malformed frames
    }
  };
  return () => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  };
}
