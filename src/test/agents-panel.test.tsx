import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AgentsPanel } from "../components/AgentsPanel";
import type { AgentProfile, CreateAgentInput, ProviderConfig } from "../types/nubi";

// The customizer must write the look into the profile's own fields; a picker that only
// changed its own state would look right on screen and save nothing.
const agent = (patch: Partial<AgentProfile> = {}): AgentProfile => ({
  id: "agent-zephyr",
  name: "Zephyr",
  role: "Assistente de demonstração",
  personality: "Colaborativo.",
  avatarVariant: "cloud",
  avatarAccessory: "headphones",
  avatarEyes: "round",
  accentColor: "#8B76F6",
  mood: "happy",
  providerId: "openai-compatible",
  model: "nubi-mini",
  workspacePath: "/workspaces/zephyr",
  autonomyLevel: "balanced",
  allowedTools: ["remember_fact"],
  status: "idle",
  createdAt: "",
  updatedAt: "",
  ...patch,
});

const providers: ProviderConfig[] = [
  {
    id: "openai-compatible",
    displayName: "OpenAI-Compatible API",
    category: "cloud_api",
    authMode: "api_key",
    baseUrl: "https://api.example.com/v1",
    binaryCommand: "",
    defaultModel: "nubi-mini",
    enabled: true,
    hasSecret: true,
    officialDocsUrl: "https://example.com",
    lastStatus: "ready",
    idleTimeoutSecs: 120,
  } as ProviderConfig,
];

function mount(agents: AgentProfile[]) {
  const calls = {
    create: vi.fn(async (_input: CreateAgentInput) => {}),
    update: vi.fn(async (_id: string, _input: CreateAgentInput) => {}),
    remove: vi.fn(async (_id: string) => {}),
    chat: vi.fn(async (_agent: AgentProfile) => {}),
    notify: vi.fn(),
  };
  render(
    <AgentsPanel
      locale="pt-BR"
      agents={agents}
      providers={providers}
      onCreateAgent={calls.create}
      onUpdateAgent={calls.update}
      onDeleteAgent={calls.remove}
      onStartDirectChat={calls.chat}
      onNotify={calls.notify}
    />
  );
  return calls;
}

const previewMarkup = () => document.querySelector(".avatar-preview svg")?.innerHTML ?? "";

describe("AgentsPanel avatar customizer", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  // Each pick rebuilds the companion preview, which is a real 3D scene; under a full
  // parallel run jsdom needs more than the 5s default.
  it("saves the look that was picked, in the profile's own fields", async () => {
    const calls = mount([]);
    fireEvent.click(screen.getByTestId("btn-new-agent"));

    const before = previewMarkup();
    fireEvent.click(screen.getByRole("button", { name: "Coelhinho" }));
    fireEvent.click(screen.getByRole("button", { name: "Coroa" }));
    fireEvent.click(screen.getByRole("button", { name: "Brilhantes" }));
    fireEvent.click(screen.getByRole("button", { name: "Menta" }));
    expect(previewMarkup()).not.toBe(before);

    // The pressed state follows the selection.
    expect(screen.getByRole("button", { name: "Coelhinho" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Nuvem" })).toHaveAttribute("aria-pressed", "false");

    fireEvent.change(screen.getByTestId("input-agent-name"), { target: { value: "Pipoca" } });
    fireEvent.change(screen.getByTestId("input-agent-role"), { target: { value: "Ajudante" } });
    fireEvent.click(screen.getByTestId("btn-save-agent"));

    await waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    const saved = calls.create.mock.calls[0][0];
    expect(saved).toMatchObject({
      name: "Pipoca",
      role: "Ajudante",
      avatarVariant: "bunny",
      avatarAccessory: "crown",
      avatarEyes: "sparkle",
      accentColor: "#4BC29F",
    });
    // Nothing stray from the picker travels with it.
    expect(saved).not.toHaveProperty("species");
    expect(saved).not.toHaveProperty("color");
  }, 30000);

  it("opens an existing agent with the look it already has, and reports a failed save", async () => {
    const calls = mount([agent({ avatarVariant: "cat", avatarAccessory: "glasses", avatarEyes: "happy" })]);
    expect(await screen.findByTestId("agent-card-Zephyr")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Editar personalidade e modelo" }));
    expect(screen.getByRole("button", { name: "Gatinho" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Óculos" })).toHaveAttribute("aria-pressed", "true");

    calls.update.mockRejectedValueOnce(new Error("boom"));
    fireEvent.click(screen.getByTestId("btn-save-agent"));
    await waitFor(() => expect(calls.notify).toHaveBeenCalledWith("Error: boom", "error"));
    // The form stays open so nothing that was typed is lost.
    expect(screen.getByTestId("btn-save-agent")).toBeInTheDocument();
    expect(calls.update).toHaveBeenCalledWith(
      "agent-zephyr",
      expect.objectContaining({ avatarVariant: "cat", avatarAccessory: "glasses", avatarEyes: "happy" })
    );
  });

  it("asks before deleting an agent", async () => {
    const calls = mount([agent(), agent({ id: "agent-2", name: "Aurora" })]);
    await screen.findByTestId("agent-card-Zephyr");

    fireEvent.click(screen.getByRole("button", { name: "Excluir Zephyr?" }));
    expect(calls.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("confirm-delete-Zephyr").querySelector(".btn-danger")!);

    await waitFor(() => expect(calls.remove).toHaveBeenCalledWith("agent-zephyr"));
  });
});
