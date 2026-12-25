import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { deriveRoomMoods, type RoomSignal } from "../hooks/useRoomLife";
import { CompanionRoom } from "../components/CompanionRoom";
import { t } from "../i18n/translations";
import type { AgentProfile } from "../types/nubi";

const NOW = 1_700_000_000_000;

const agent = (id: string, name: string, over: Partial<AgentProfile> = {}): AgentProfile => ({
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
  ...over,
});

const ZEPHYR = agent("a", "Zephyr");
const PIP = agent("b", "Pip");
const TEAM = [ZEPHYR, PIP];

const signal = (over: Partial<RoomSignal>): RoomSignal => ({
  seq: 1,
  kind: "turn",
  agentId: "a",
  at: NOW,
  ...over,
});

describe("the living house", () => {
  it("does nothing without an event from the core", () => {
    const moods = deriveRoomMoods(TEAM, [], NOW, NOW - 1_000);
    expect(moods.a.mood).toBe("idle");
    expect(moods.b.mood).toBe("idle");
  });

  it("sends a companion to its desk while its agent is working", () => {
    const moods = deriveRoomMoods(
      [agent("a", "Zephyr", { status: "working" }), PIP],
      [],
      NOW,
      NOW,
    );
    expect(moods.a.mood).toBe("working");
    expect(moods.b.mood).toBe("idle");
  });

  it("celebrates the companion whose task really finished", () => {
    const moods = deriveRoomMoods(TEAM, [signal({ status: "completed" })], NOW, NOW - 500);
    expect(moods.a.mood).toBe("celebrating");
    expect(moods.b.mood).toBe("idle");
    const later = deriveRoomMoods(TEAM, [signal({ status: "completed" })], NOW + 8_000, NOW - 500);
    expect(later.a.mood).toBe("idle");
  });

  it("shows alert when the turn failed or was stopped", () => {
    expect(deriveRoomMoods(TEAM, [signal({ status: "failed" })], NOW, NOW).a.mood).toBe("alert");
    expect(deriveRoomMoods(TEAM, [signal({ status: "stopped" })], NOW, NOW).a.mood).toBe("alert");
    expect(
      deriveRoomMoods(
        TEAM,
        [signal({ kind: "message", phase: "failed", at: NOW })],
        NOW,
        NOW,
      ).a.mood,
    ).toBe("alert");
  });

  it("makes everyone look at whoever is speaking, from a real room message", () => {
    const moods = deriveRoomMoods(
      TEAM,
      [signal({ kind: "message", agentId: "b", at: NOW })],
      NOW,
      NOW,
    );
    expect(moods.b.mood).toBe("talking");
    expect(moods.a.mood).toBe("listening");
    expect(moods.a.targetId).toBe("b");
  });

  it("has one companion offer something to a teammate its message names", () => {
    const moods = deriveRoomMoods(
      TEAM,
      [signal({ kind: "message", agentId: "a", text: "Pip, take the summary please.", at: NOW })],
      NOW,
      NOW,
    );
    expect(moods.a.mood).toBe("offering");
    expect(moods.a.targetId).toBe("b");
    expect(moods.b.mood).toBe("receiving");
  });

  it("only sleeps after a long silence, and wakes on the next event", () => {
    const asleep = deriveRoomMoods(TEAM, [], NOW, NOW - 121_000);
    expect(asleep.a.mood).toBe("sleeping");
    const awake = deriveRoomMoods(TEAM, [signal({ status: "completed" })], NOW, NOW);
    expect(awake.a.mood).toBe("celebrating");
  });

  it("marks each seat with the mood the event produced", () => {
    const { container } = render(
      <CompanionRoom
        agents={[agent("a", "Zephyr", { status: "working" }), PIP]}
        liveRooms={{}}
        locale="en"
        tr={t("en")}
        pulse={null}
        onChat={() => undefined}
        onEdit={() => undefined}
      />,
    );
    expect(container.querySelector('[data-mood="working"]')).not.toBeNull();
    expect(container.querySelector('[data-mood="idle"]')).not.toBeNull();
    // Without a 3D context (jsdom) the house still says what is going on.
    expect(container.querySelector('[data-testid="room-live"]')?.textContent).toContain("Zephyr");
  });
});
