import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { t } from "../i18n/translations";
import type { AgentProfile, ProviderConfig } from "../types/nubi";

const PROVIDER: ProviderConfig = {
  id: "ollama",
  displayName: "Ollama (Local)",
  category: "local_runtime",
  authMode: "local_no_auth",
  baseUrl: "http://127.0.0.1:11434",
  binaryCommand: "ollama",
  defaultModel: "llama3.2",
  enabled: true,
  hasSecret: false,
  officialDocsUrl: "https://ollama.com",
  lastStatus: "ready",
  idleTimeoutSecs: 90,
};

const CREATED: AgentProfile = {
  id: "agent-byte",
  name: "Byte",
  role: "Coding companion",
  personality: "Direct.",
  avatarVariant: "cat",
  accentColor: "#66B2FF",
  mood: "happy",
  providerId: "ollama",
  model: "llama3.2",
  workspacePath: "/workspaces/agent-byte",
  autonomyLevel: "balanced",
  allowedTools: [],
  status: "idle",
  createdAt: "",
  updatedAt: "",
};

const rpc = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
  switch (command) {
    case "list_providers":
      return [PROVIDER];
    case "scan_environment":
      return { readyProviderCount: 1 };
    case "create_first_agent":
      return CREATED;
    default:
      return null;
  }
});

vi.mock("../api/bridge", () => ({
  isTauriDesktop: () => true,
  getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1425", token: "" }),
  saveRemoteCredentials: vi.fn(),
  subscribeNubiEvents: () => () => {},
  nubiRpc: (command: string, args: Record<string, unknown>) => rpc(command, args),
}));

import { FirstRunPanel } from "../components/FirstRunPanel";
import { draftFirstAgent } from "../components/firstRunDraft";
import { LauncherPanel } from "../components/LauncherPanel";

const tr = t("en");

function renderFirstRun(onCreated = vi.fn()) {
  render(
    <FirstRunPanel
      locale="en"
      tr={tr}
      providers={[]}
      onOpenProviders={vi.fn()}
      onCreated={onCreated}
    />,
  );
  return onCreated;
}

describe("first access", () => {
  beforeEach(() => {
    rpc.mockClear();
  });

  it("drafts the first companion from what the person said", () => {
    const code = draftFirstAgent("review my code and fix the bug", "en");
    expect(code.name).toBe("Byte");
    expect(code.species).toBe("cat");
    const pt = draftFirstAgent("quero organizar minha semana", "pt-BR");
    expect(pt.name).toBe("Orbit");
    expect(pt.role).toBe("Companheiro de rotina");
    expect(draftFirstAgent("qualquer outra coisa", "en").name).toBe("Nubi");
  });

  it("introduces itself, asks the question and only then creates the agent", async () => {
    const onCreated = renderFirstRun();
    expect(screen.getByRole("heading", { name: /Hi! I'm Nubi/ })).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("first-run-nickname"), {target: {value: "Sam"}});
    fireEvent.change(screen.getByTestId("first-run-answer"), {
      target: { value: "review my code" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));

    // The provider step checks the machine before offering anything.
    await waitFor(() => expect(screen.getByTestId("first-run-providers")).toBeInTheDocument());
    expect(rpc).toHaveBeenCalledWith("scan_environment", expect.anything());

    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /Starting with Byte/ })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId("first-run-create"));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(CREATED, "review my code"));
    expect(rpc).toHaveBeenCalledWith(
      "create_first_agent",
      expect.objectContaining({ nickname: "Sam", name: "Byte", providerId: "ollama", model: "llama3.2" }),
    );
  });

  it("does not offer ready-made teams on a fresh install", () => {
    const { container } = render(
      <LauncherPanel
        locale="en"
        tr={tr}
        agents={[]}
        providers={[]}
        rooms={[]}
        tokenSummary={null}
        pendingPerms={[]}
        pulse={null}
        typing={false}
        onOpenRooms={vi.fn()}
        onOpenProviders={vi.fn()}
        onOpenTasks={vi.fn()}
        onOpenAutomations={vi.fn()}
        onPersonal={vi.fn()}
        onOpenCreatorWithPrompt={vi.fn()}
        onOpenChatWithAgent={vi.fn()}
        onEdit={vi.fn()}
        liveRooms={{}}
      />,
    );
    expect(screen.getByTestId("first-run")).toBeInTheDocument();
    expect(container.querySelectorAll(".template-card")).toHaveLength(0);
    expect(screen.queryByTestId("launcher-quick-bar")).toBeNull();
  });
});
