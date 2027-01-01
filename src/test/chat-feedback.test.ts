import { describe, expect, it } from "vitest";
import { actionSummary, chatError, formatUserError, isProviderIssue } from "../components/chatFeedback";

describe("chat approval summaries", () => {
  it("keeps the time, title and instructions visible in both languages", () => {
    const target = JSON.stringify(["Relatório", "Contar pedidos", {interval_seconds:86400,local_time:"08:00"}]);
    expect(actionSummary("create_schedule", target, true)).toBe("Todos os dias às 08:00\nRelatório\nContar pedidos");
    expect(actionSummary("create_schedule", target, false)).toContain("Every day at 08:00");
    expect(actionSummary("manage_schedule", '["Relatório",null,{"op":"delete"}]', true)).toBe("Excluir · Relatório");
  });
  it("does not hide unfamiliar fields or change the command to be approved", () => {
    const target = '["x","x",{"interval_seconds":86400,"local_time":"08:00","destination":"other"}]';
    expect(actionSummary("create_schedule", target, true)).toBe(target);
    expect(actionSummary("run_command", "[ -d local ]", true)).toBe("[ -d local ]");
    expect(actionSummary("write_file", '["a.txt","olá"]',true)).toContain("olá");
  });
  it("distinguishes denial from provider errors", () => {
    expect(chatError("Permission denied: create_schedule", true)).toContain("não foi autorizada");
    expect(chatError("Provider error: disconnected", false)).toContain("connection");
  });
  it("formats HTTP 402, 403, 401, 404, offline, and secret errors cleanly in PT and EN", () => {
    expect(formatUserError("HTTP 402 Payment Required", true, "billing_required")).toMatch(/HTTP 402/);
    expect(formatUserError("HTTP 402 Payment Required", true, "billing_required")).toMatch(/sem novas tentativas/i);
    expect(formatUserError("credits exhausted", false, "billing_required")).toMatch(/no automatic retries/i);
    expect(formatUserError("HTTP 403 blocked", true, "model_blocked")).toMatch(/HTTP 403/);
    expect(formatUserError("HTTP 403 model not allowed", false, "model_blocked")).toMatch(/no retries/i);
    expect(formatUserError("HTTP 401 Unauthorized", true, "auth_invalid")).toMatch(/HTTP 401/);
    expect(formatUserError("model_not_found", false, "model_unavailable")).toMatch(/HTTP 404/);
    expect(formatUserError("LM Studio is offline", true, "provider_unavailable")).toMatch(/não trocou/i);
    expect(formatUserError("Secret detected in payload", true)).toMatch(/credencial|chave secreta/i);
    expect(isProviderIssue("billing_required", "")).toBe(true);
    expect(isProviderIssue("model_blocked", "")).toBe(true);
    expect(isProviderIssue(null, "Random syntax error")).toBe(false);
  });
});
