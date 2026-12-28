import { describe, expect, it } from "vitest";
import { actionSummary, chatError } from "../components/chatFeedback";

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
});
