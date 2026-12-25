import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { AgentProfile } from "../types/nubi";

type Handler = (event: { topic: string; payload: unknown }) => void;
let handler: Handler | null = null;

vi.mock("../api/bridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/bridge")>()),
  subscribeNubiEvents: (callback: Handler) => {
    handler = callback;
    return () => {
      handler = null;
    };
  },
}));

import { useRoomLife } from "../hooks/useRoomLife";

const agent = (id: string, name: string): AgentProfile => ({
  id,
  name,
  role: "Companion",
  personality: "Gentle.",
  avatarVariant: "bunny",
  avatarAccessory: "scarf",
  avatarEyes: "sparkle",
  accentColor: "#F59376",
  mood: "happy",
  providerId: "ollama",
  model: "llama3.2",
  workspacePath: `/workspaces/${id}`,
  autonomyLevel: "balanced",
  allowedTools: [],
  status: "idle",
  createdAt: "",
  updatedAt: "",
});

const TEAM = [agent("a", "Zephyr"), agent("b", "Pip")];

const emit = (topic: string, payload: unknown) =>
  act(() => {
    handler?.({ topic, payload });
  });

describe("the house listens to the core", () => {
  beforeEach(() => {
    handler = null;
  });

  it("celebrates the moment the turn really completes", () => {
    const { result } = renderHook(() => useRoomLife(TEAM));
    expect(result.current.moods.a.mood).toBe("idle");
    emit("agent.turn", { roomId: "room-1", agentId: "a", phase: "completed" });
    expect(result.current.moods.a.mood).toBe("celebrating");
    expect(result.current.moods.b.mood).toBe("idle");
  });

  it("turns the house towards whoever just spoke, and shows an offer", () => {
    const { result } = renderHook(() => useRoomLife(TEAM));
    emit("room.message", {
      id: "m1",
      roomId: "room-1",
      senderKind: "agent",
      senderId: "a",
      senderName: "Zephyr",
      content: "Pip, can you take the summary?",
      metadataJson: "{}",
      promptTokens: 0,
      completionTokens: 0,
      createdAt: "",
    });
    expect(result.current.moods.a.mood).toBe("offering");
    expect(result.current.moods.a.targetId).toBe("b");
    expect(result.current.moods.b.mood).toBe("receiving");
  });

  it("goes alert on a tool step the core reported as failed", () => {
    const { result } = renderHook(() => useRoomLife(TEAM));
    emit("room.message", {
      id: "m2",
      roomId: "room-1",
      senderKind: "tool",
      senderId: "b",
      senderName: "Pip",
      content: "write_file failed",
      metadataJson: JSON.stringify({ phase: "failed", tool: "write_file" }),
      promptTokens: 0,
      completionTokens: 0,
      createdAt: "",
    });
    expect(result.current.moods.b.mood).toBe("alert");
  });

  it("celebrates a finished parallel task for the agent that owned it", () => {
    const { result } = renderHook(() => useRoomLife(TEAM));
    emit("task.updated", { taskId: "task-1", agentId: "b", status: "running" });
    expect(result.current.moods.b.mood).toBe("idle");
    emit("task.updated", { taskId: "task-1", agentId: "b", status: "completed" });
    expect(result.current.moods.b.mood).toBe("celebrating");
  });
});
