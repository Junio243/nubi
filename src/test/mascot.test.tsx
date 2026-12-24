import { describe, it, expect, afterEach, vi } from "vitest";
import { act, render, renderHook, screen } from "@testing-library/react";
import {
  ACCESSORY_OPTIONS, CHARACTER_PRESETS, describeAvatar, faceParts, faceStyle,
  EYE_OPTIONS,
  NubiMascot,
  SPECIES_OPTIONS,
} from "../components/NubiMascot";
import { CompanionRoom } from "../components/CompanionRoom";
import { AgentAvatar } from "../components/MascotWidgets";
import { TurnPulse, useAppMood } from "../hooks/useAppMood";
import { t } from "../i18n/translations";
import type { AgentProfile } from "../types/nubi";

const ZEPHYR: AgentProfile = {
  id: "agent-zephyr",
  name: "Zephyr",
  role: "Cloud Bot",
  personality: "Gentle.",
  avatarVariant: "bunny",
  avatarAccessory: "scarf",
  avatarEyes: "sparkle",
  accentColor: "#F59376",
  mood: "happy",
  providerId: "ollama",
  model: "llama3.2",
  workspacePath: "/workspaces/zephyr",
  autonomyLevel: "balanced",
  allowedTools: ["remember_fact"],
  status: "idle",
  createdAt: "",
  updatedAt: "",
};

const svgMarkup = (container: HTMLElement) => container.querySelector("svg")?.innerHTML ?? "";

describe("CompanionRoom", () => {
  it("only signals collaboration for active agents in the same room", () => {
    const agents: AgentProfile[] = [
      {...ZEPHYR, id:"a", status:"working"},
      {...ZEPHYR, id:"b", status:"thinking"},
      {...ZEPHYR, id:"c"},
    ];
    const room = (b:string) => <CompanionRoom agents={agents} liveRooms={{a:"same",b}} locale="en" tr={t("en")} pulse={null} onChat={vi.fn()} onEdit={vi.fn()}/>;
    const {container, rerender} = render(room("other"));
    expect(container.querySelectorAll('[data-activity="collaborating"]')).toHaveLength(0);
    rerender(room("same"));
    expect(container.querySelectorAll('[data-activity="collaborating"]')).toHaveLength(2);
  });
});

describe("NubiMascot", () => {
  it("has a preset per species and preserves independent expressions and accessories", () => {
    expect(new Set(CHARACTER_PRESETS.map(p => p.species))).toEqual(new Set(SPECIES_OPTIONS.map(s => s.id)));
    for (const {id} of EYE_OPTIONS) {
      for (const mouth of ["smile", "joy", "wonder", "pout"] as const) {
        const saved = describeAvatar("pebble", "none", faceStyle(id, mouth));
        expect(saved.accessory).toBe("none");
        expect(faceParts(saved.eyes)).toEqual([id, mouth]);
      }
    }
  });

  it("shows the selected face again when the activity ends", () => {
    const {container, rerender} = render(<AgentAvatar agent={{...ZEPHYR, avatarEyes:"wink-joy"}} activity="resting"/>);
    expect(container.querySelector("svg")).toHaveAttribute("data-mood","sleepy");
    rerender(<AgentAvatar agent={{...ZEPHYR, avatarEyes:"wink-joy"}} />);
    expect(container.querySelector("svg")).toHaveAttribute("data-expression","joy");
    expect(container.querySelector("svg")).toHaveAttribute("data-activity","idle");
  });
  it("is a named image when labelled, and purely decorative without a label", () => {
    const { unmount } = render(<NubiMascot size={48} mood="happy" label="Nubi, the cloud" />);
    expect(screen.getByRole("img", { name: "Nubi, the cloud" })).toBeInTheDocument();
    unmount();

    const bare = render(<NubiMascot size={48} mood="happy" label="" />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(bare.container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("shows its state to assistive technology and can be kept still", () => {
    const { container, rerender } = render(<NubiMascot size={48} activity="thinking" mood="thinking" />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveAttribute("data-activity", "thinking");
    expect(svg).toHaveAttribute("data-mood", "thinking");

    rerender(<NubiMascot size={48} activity="working" animated />);
    expect(container.querySelectorAll(".nubi-eye-look").length).toBeGreaterThan(0);

    rerender(<NubiMascot size={48} activity="working" animated={false} />);
    expect(container.querySelectorAll(".nubi-eye-look, .nubi-shadow, .nubi-antenna-orb")).toHaveLength(0);
  });

  it("draws every species, accessory and eye style, and each species has its own shape", () => {
    expect(SPECIES_OPTIONS.length).toBeGreaterThanOrEqual(10);
    const shapes = new Set<string>();
    for (const species of SPECIES_OPTIONS) {
      const { container, unmount } = render(
        <NubiMascot size={40} variant={species.id} accessory="none" animated={false} label="" />
      );
      shapes.add(svgMarkup(container));
      unmount();
    }
    expect(shapes.size).toBe(SPECIES_OPTIONS.length);

    for (const accessory of ACCESSORY_OPTIONS) {
      const { container, unmount } = render(
        <NubiMascot size={40} accessory={accessory.id} animated={false} label="" />
      );
      expect(svgMarkup(container)).not.toBe("");
      unmount();
    }
    for (const eyes of EYE_OPTIONS) {
      const { container, unmount } = render(
        <NubiMascot size={40} eyes={eyes.id} animated={false} label="" />
      );
      expect(svgMarkup(container)).not.toBe("");
      unmount();
    }
  });

  it("supports birth and collaborating activities", () => {
    const { container, rerender } = render(<NubiMascot size={48} activity="birth" animated label="Born" />);
    expect(container.querySelector("svg")).toHaveAttribute("data-activity", "birth");
    expect(container.querySelectorAll(".nubi-birth, .nubi-birth-ring").length).toBeGreaterThan(0);

    rerender(<NubiMascot size={48} activity="collaborating" animated label="Collaborating" />);
    expect(container.querySelector("svg")).toHaveAttribute("data-activity", "collaborating");
    expect(container.querySelectorAll(".nubi-collab, .nubi-collab-link").length).toBeGreaterThan(0);
  });

  it("changes with the activity the agent is doing", () => {
    const { container, rerender } = render(<AgentAvatar agent={ZEPHYR} />);
    expect(screen.getByRole("img", { name: "Zephyr avatar" })).toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveAttribute("data-activity", "idle");
    rerender(<AgentAvatar agent={{ ...ZEPHYR, status: "thinking" }} />);
    expect(container.querySelector("svg")).toHaveAttribute("data-activity", "thinking");
    expect(container.querySelector("svg")).toHaveAttribute("data-mood", "thinking");

    rerender(<AgentAvatar agent={{ ...ZEPHYR, status: "working" }} />);
    expect(container.querySelector("svg")).toHaveAttribute("data-activity", "working");
  });
});

describe("useAppMood", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  type MoodProps = { busy: "none" | "thinking" | "working"; typing: boolean; pulse: TurnPulse | null };
  const initial: MoodProps = { busy: "none", typing: false, pulse: null };
  const mount = () =>
    renderHook((props: MoodProps) => useAppMood(props.busy, props.typing, props.pulse), {
      initialProps: initial,
    });

  it("thinks and works with the team, celebrates briefly, and flags a failure", () => {
    vi.useFakeTimers();
    const { result, rerender } = mount();
    expect(result.current).toMatchObject({ statusKey: "idle", mood: "happy" });

    rerender({ ...initial, busy: "thinking" });
    expect(result.current).toMatchObject({ statusKey: "thinking", activity: "thinking" });
    rerender({ ...initial, busy: "working" });
    expect(result.current).toMatchObject({ statusKey: "working", activity: "working" });

    const finished: TurnPulse = { phase: "completed", at: Date.now() };
    rerender({ ...initial, pulse: finished });
    expect(result.current).toMatchObject({ statusKey: "done", mood: "excited" });
    act(() => vi.advanceTimersByTime(3_400));
    expect(result.current.statusKey).toBe("idle");

    const failed: TurnPulse = { phase: "failed", at: Date.now() };
    rerender({ ...initial, pulse: failed });
    expect(result.current).toMatchObject({ statusKey: "alert", mood: "alert" });
    act(() => vi.advanceTimersByTime(9_100));
    expect(result.current.statusKey).toBe("idle");
  });

  it("listens while the user writes and dozes off after two quiet minutes", () => {
    vi.useFakeTimers();
    const { result, rerender } = mount();

    rerender({ ...initial, typing: true });
    expect(result.current).toMatchObject({ statusKey: "listening", mood: "listening" });
    rerender(initial);
    expect(result.current.statusKey).toBe("idle");

    act(() => vi.advanceTimersByTime(119_000));
    expect(result.current.statusKey).toBe("idle");
    act(() => vi.advanceTimersByTime(4_000));
    expect(result.current).toMatchObject({ statusKey: "resting", mood: "sleepy" });

    // Any activity wakes it up again.
    rerender({ ...initial, pulse: { phase: "started", at: Date.now() } });
    expect(result.current.statusKey).toBe("idle");
  });

  it("only names states that both languages can caption", () => {
    for (const key of ["listening", "thinking", "working", "alert", "done", "resting", "idle"] as const) {
      expect(t("pt-BR").mascot[key]).not.toBe("");
      expect(t("en").mascot[key]).not.toBe("");
    }
  });
});
