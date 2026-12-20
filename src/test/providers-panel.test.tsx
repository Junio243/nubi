import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProvidersPanel } from "../components/ProvidersPanel";
import type { ProviderConfig, ProviderTurnTest } from "../types/nubi";

// The RPC bridge is replaced by hand-controlled promises: a provider test can end three
// ways (answered, failed, stopped) and each must be reported differently.
const backend = vi.hoisted(() => ({
  rpc: vi.fn(),
  finishTest: null as ((value: ProviderTurnTest) => void) | null,
}));

vi.mock("../api/bridge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/bridge")>();
  return {
    ...actual,
    isTauriDesktop: () => false,
    getRemoteConfig: () => ({ baseUrl: "http://127.0.0.1:1", token: "test-token" }),
    subscribeNubiEvents: () => () => {},
    nubiRpc: backend.rpc,
  };
});

const provider = (patch: Partial<ProviderConfig> = {}): ProviderConfig =>
  ({
    id: "nvidia",
    displayName: "OpenAI-Compatible API",
    category: "cloud_api",
    authMode: "api_key",
    baseUrl: "https://api.example.com/v1",
    binaryCommand: "",
    defaultModel: "queued-model",
    enabled: true,
    hasSecret: true,
    officialDocsUrl: "https://example.com",
    lastStatus: "ready",
    idleTimeoutSecs: 120,
    ...patch,
  }) as ProviderConfig;

const result = (patch: Partial<ProviderTurnTest>): ProviderTurnTest => ({
  ok: false,
  model: "queued-model",
  error: "",
  latencyMs: 0,
  ...patch,
});

describe("ProvidersPanel conversation test", () => {
  beforeEach(() => {
    backend.finishTest = null;
    backend.rpc.mockReset();
    backend.rpc.mockImplementation(async (command: string) => {
      if (command === "test_provider_turn") {
        return new Promise<ProviderTurnTest>((resolve) => {
          backend.finishTest = resolve;
        });
      }
      if (command === "cancel_turns") return { cancelled: 1 };
      if (command === "probe_provider") {
        return {
          providerId: "nvidia",
          reachable: true,
          authReady: true,
          binaryFound: null,
          protocol: "openai-compatible-http",
          availableModels: ["queued-model", "fast-model"],
          summary: "Key accepted.",
          checkedAt: "",
        };
      }
      return [];
    });
  });

  const startTest = async () => {
    render(
      <ProvidersPanel
        locale="pt-BR"
        providers={[provider()]}
        onRefresh={async () => {}}
        onNotify={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTestId("btn-test-turn-nvidia"));
    await waitFor(() => expect(backend.rpc).toHaveBeenCalledWith("test_provider_turn", { id: "nvidia" }));
  };

  it("shows the wait, and reaching Stop cancels the test", async () => {
    await startTest();
    expect(screen.getByTestId("provider-test-running-nvidia")).toHaveTextContent("Conversando…");

    fireEvent.click(screen.getByTestId("btn-stop-test-nvidia"));
    await waitFor(() => expect(backend.rpc).toHaveBeenCalledWith("cancel_turns", { roomId: "provider-test" }));

    await act(async () => {
      backend.finishTest?.(result({ stopped: true, error: "The reply was stopped before it finished.", latencyMs: 20_700 }));
    });
    const bubble = screen.getByTestId("provider-test-result-nvidia");
    expect(bubble).toHaveTextContent("Conversa interrompida");
    expect(bubble).toHaveClass("provider-test");
    expect(bubble).not.toHaveClass("is-fail");
  });

  it("reports a model that never answered as a failure, with the provider's own words", async () => {
    await startTest();
    const reason =
      "Provider error: api.example.com accepted the request but sent nothing back for 120s, so Nubi " +
      "stopped waiting. The model may be queued, overloaded or still warming up on the provider's " +
      "side. Try another model from this provider, or raise its idle timeout if you know it is just slow to start.";

    await act(async () => {
      backend.finishTest?.(result({ error: reason, latencyMs: 130_006 }));
    });

    const bubble = screen.getByTestId("provider-test-result-nvidia");
    expect(bubble).toHaveTextContent("A conversa falhou");
    expect(bubble).toHaveClass("is-fail");
    expect(bubble).toHaveTextContent("accepted the request but sent nothing back for 120s");
    expect(bubble).not.toHaveTextContent("Provider error");
  });

  it("celebrates a real answer", async () => {
    await startTest();
    await act(async () => {
      backend.finishTest?.(
        result({ ok: true, reply: "pong", transport: "openai-compatible-http", latencyMs: 1_808, promptTokens: 42, completionTokens: 162 })
      );
    });
    const bubble = screen.getByTestId("provider-test-result-nvidia");
    expect(bubble).toHaveTextContent("Conversa real confirmada");
    expect(bubble).toHaveTextContent("“pong”");
    expect(bubble).toHaveClass("is-ok");
  });
});
