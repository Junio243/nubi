import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  AgentProfile,
  BrowserSessionSnapshot,
  GitHubIssueOrPr,
  TerminalExecResult,
  WorkspaceFileEntry,
} from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import {
  subscribeNubiEvents,
  isTauriDesktop,
  nubiRpc,
} from "../api/bridge";
import {
  Folder,
  FileText,
  Save,
  Plus,
  Trash2,
  GitBranch,
  Terminal as TerminalIcon,
  Globe,
  Search,
} from "lucide-react";

interface WorkspaceAndGitHubPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  onNotify: (msg: string) => void;
  /** Agent the workbench was looking at when the user opened this panel. */
  preferredId?: string;
}

export const WorkspaceAndGitHubPanel: React.FC<WorkspaceAndGitHubPanelProps> = ({
  locale,
  agents,
  onNotify,
  preferredId,
}) => {
  const tr = t(locale);
  const [agentId, setAgentId] = useState(
    () => preferredId || agents[0]?.id || "",
  );
  const [relDir, setRelDir] = useState("");
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>("WORKSPACE.md");
  const [editorText, setEditorText] = useState("");
  const [newFileName, setNewFileName] = useState("");

  // GitHub integration state
  const [hasGhToken, setHasGhToken] = useState(false);
  const [ghTokenInput, setGhTokenInput] = useState("");
  const [repoName, setRepoName] = useState("tauri-apps/tauri");
  const [ghItems, setGhItems] = useState<GitHubIssueOrPr[]>([]);
  const [issueTitle, setIssueTitle] = useState("");
  const [issueBody, setIssueBody] = useState("");

  const loadFiles = async (aid: string, dir: string) => {
    if (!aid) return;
    try {
      const list = await nubiRpc<WorkspaceFileEntry[]>("list_workspace_files", {
        agentId: aid,
        relativeDir: dir,
      });
      setFiles(list);
    } catch (err) {
      onNotify(String(err));
    }
  };

  const openFile = async (aid: string, path: string) => {
    try {
      const res = await nubiRpc<{ content: string }>("read_workspace_file", {
        agentId: aid,
        relativePath: path,
      });
      setSelectedFile(path);
      setEditorText(res.content);
    } catch {
      setEditorText("");
    }
  };

  useEffect(() => {
    if (agentId) {
      loadFiles(agentId, relDir);
      openFile(agentId, "WORKSPACE.md");
    }
    nubiRpc<{ hasToken: boolean }>("github_status")
      .then((s) => setHasGhToken(s.hasToken))
      .catch(() => {});
  }, [agentId]);

  const handleSaveFile = async () => {
    if (!selectedFile.trim()) return;
    await nubiRpc("write_workspace_file", {
      agentId,
      relativePath: selectedFile,
      content: editorText,
    });
    await loadFiles(agentId, relDir);
    onNotify(
      locale === "pt-BR"
        ? `Arquivo ${selectedFile} salvo no workspace isolado.`
        : `Saved ${selectedFile} inside isolated workspace.`
    );
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    const target = relDir ? `${relDir}/${newFileName.trim()}` : newFileName.trim();
    await nubiRpc("write_workspace_file", {
      agentId,
      relativePath: target,
      content: `# ${newFileName.trim()}\n`,
    });
    setNewFileName("");
    await loadFiles(agentId, relDir);
    await openFile(agentId, target);
  };

  const handleFetchGitHub = async () => {
    try {
      const list = await nubiRpc<GitHubIssueOrPr[]>("github_list_items", {
        repo: repoName,
      });
      setGhItems(list);
    } catch (err) {
      onNotify(String(err));
    }
  };

  const handleSaveGhToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghTokenInput.trim()) return;
    await nubiRpc("save_github_token", { token: ghTokenInput.trim() });
    setGhTokenInput("");
    setHasGhToken(true);
    onNotify("GitHub PAT stored in encrypted vault.");
  };

  const handleCreateIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueTitle.trim()) return;
    try {
      const created = await nubiRpc<GitHubIssueOrPr>("github_create_issue", {
        repo: repoName,
        title: issueTitle.trim(),
        body: issueBody.trim(),
      });
      setIssueTitle("");
      setIssueBody("");
      setGhItems((prev) => [created, ...prev]);
      onNotify(`Created GitHub Issue #${created.number}`);
    } catch (err) {
      onNotify(String(err));
    }
  };

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Isolated Workspace File Manager */}
      <section className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0 }}>
              {locale === "pt-BR"
                ? "Gerenciador de Arquivos Isolados por Agente"
                : "Isolated Agent Workspace File Manager"}
            </h3>
            <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
              {locale === "pt-BR"
                ? "Confinamento canônico contra path traversal fora do diretório do agente."
                : "Canonical path confinement blocks traversal outside each agent's sandbox."}
            </span>
          </div>
          <select
            className="select"
            style={{ width: 240 }}
            value={agentId}
            onChange={(e) => {
              setAgentId(e.target.value);
              setRelDir("");
            }}
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} Workspace
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "270px 1fr", gap: 16 }}>
          <div>
            <form onSubmit={handleCreateFile} style={{ display: "flex", gap: 6, marginBottom: 10 }}>
              <input
                className="input"
                data-testid="input-new-file"
                placeholder="new-file.md"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
              />
              <button type="submit" className="btn btn-sm btn-soft" data-testid="btn-create-file">
                <Plus size={14} />
              </button>
            </form>

            {relDir && (
              <button
                className="btn btn-sm"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={() => {
                  setRelDir("");
                  loadFiles(agentId, "");
                }}
              >
                ← Root
              </button>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {files.map((f) => (
                <div
                  key={f.relativePath}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "7px 9px",
                    borderRadius: "var(--radius-xs)",
                    background:
                      selectedFile === f.relativePath
                        ? "var(--accent-lavender-soft)"
                        : "var(--bg-surface-subtle)",
                    cursor: "pointer",
                    fontSize: "0.81rem",
                  }}
                  onClick={() => {
                    if (f.isDir) {
                      setRelDir(f.relativePath);
                      loadFiles(agentId, f.relativePath);
                    } else {
                      openFile(agentId, f.relativePath);
                    }
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    {f.isDir ? <Folder size={14} /> : <FileText size={14} />}
                    {f.name}
                  </span>
                  {f.relativePath !== "WORKSPACE.md" && (
                    <button
                      className="btn btn-sm btn-icon"
                      style={{ padding: 2, border: "none" }}
                      onClick={async (e) => {
                        e.stopPropagation();
                        await nubiRpc("delete_workspace_entry", {
                          agentId,
                          relativePath: f.relativePath,
                        });
                        await loadFiles(agentId, relDir);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <code style={{ fontSize: "0.82rem" }}>{selectedFile}</code>
              <button className="btn btn-sm btn-primary" onClick={handleSaveFile} data-testid="btn-save-file">
                <Save size={14} />
                {tr.actions.save}
              </button>
            </div>
            <textarea
              className="textarea"
              data-testid="workspace-file-editor"
              style={{ minHeight: 220, fontFamily: "var(--font-mono)", fontSize: "0.82rem" }}
              value={editorText}
              onChange={(e) => setEditorText(e.target.value)}
            />
          </div>
        </div>
      </section>

      <ConnectorSettings locale={locale} onNotify={onNotify} />
      {/* Official GitHub REST API Integration */}
      <section className="card">
        <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <GitBranch size={18} color="var(--accent-lavender)" />
          {locale === "pt-BR" ? "Integração Oficial com GitHub" : "Official GitHub Integration"}
          {hasGhToken && <span className="badge badge-mint">PAT Stored in Vault</span>}
        </h3>

        <form onSubmit={handleSaveGhToken} style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <input
            type="password"
            className="input"
            placeholder="GitHub Personal Access Token (ghp_...) — encrypted in vault"
            value={ghTokenInput}
            onChange={(e) => setGhTokenInput(e.target.value)}
          />
          <button type="submit" className="btn btn-soft">
            {tr.actions.save}
          </button>
        </form>

        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <input
            className="input"
            value={repoName}
            onChange={(e) => setRepoName(e.target.value)}
            placeholder="owner/repo"
          />
          <button className="btn btn-primary" onClick={handleFetchGitHub}>
            <Search size={14} />
            {locale === "pt-BR" ? "Listar Issues & PRs" : "Fetch Issues & PRs"}
          </button>
        </div>

        {hasGhToken && (
          <form onSubmit={handleCreateIssue} style={{ display: "grid", gridTemplateColumns: "220px 1fr auto", gap: 8, marginBottom: 14 }}>
            <input
              className="input"
              placeholder="New issue title"
              value={issueTitle}
              onChange={(e) => setIssueTitle(e.target.value)}
            />
            <input
              className="input"
              placeholder="Issue description..."
              value={issueBody}
              onChange={(e) => setIssueBody(e.target.value)}
            />
            <button type="submit" className="btn btn-soft">
              <Plus size={14} />
              Create Issue
            </button>
          </form>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {ghItems.slice(0, 8).map((it) => (
            <a
              key={it.number}
              href={it.htmlUrl}
              target="_blank"
              rel="noreferrer"
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "8px 12px",
                borderRadius: "var(--radius-xs)",
                background: "var(--bg-surface-subtle)",
                color: "var(--text-primary)",
                textDecoration: "none",
                fontSize: "0.83rem",
              }}
            >
              <span>
                <strong>#{it.number}</strong> {it.title}
              </span>
              <span className="badge">
                {it.isPullRequest ? "PR" : "Issue"} · @{it.user}
              </span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
};

interface IntegratedTerminalPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  /** Agent the workbench was looking at when the user opened this panel. */
  preferredId?: string;
}

export const IntegratedTerminalPanel: React.FC<IntegratedTerminalPanelProps> = ({
  locale,
  agents,
  preferredId,
}) => {
  const tr = t(locale);
  const preferredAgent =
    agents.find((agent) => agent.id === preferredId) ||
    agents.find((agent) => agent.allowedTools.includes("terminal_exec")) ||
    agents[0];
  const [agentId, setAgentId] = useState(preferredAgent?.id || "");
  const [cmd, setCmd] = useState("");
  const [busy, setBusy] = useState(false);
  const [cwd, setCwd] = useState("");
  const [terminalError, setTerminalError] = useState("");
  const [ptyState, setPtyState] = useState<"opening" | "ready" | "fallback">("opening");
  // A rapid switch (including a StrictMode remount) must close the previous
  // session before opening a new PTY with the same agent id.
  const lifecycle = useRef(Promise.resolve());
  const hostRef = useRef<HTMLDivElement | null>(null);
  const transcriptRef = useRef<HTMLPreElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  useEffect(() => {
    if (!agentId) return;
    nubiRpc<{ cwd: string }>("terminal_cwd", { agentId })
      .then((result) => setCwd(result.cwd))
      .catch(() => setCwd(""));
  }, [agentId]);

  useEffect(() => {
    if (!hostRef.current || !agentId) return;
    let active = true;
    let opened = false;
    setPtyState("opening");
    setTerminalError("");
    if (transcriptRef.current) transcriptRef.current.textContent = "";
    const term = new Terminal({
      convertEol: true,
      cursorBlink: true,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 13,
      theme: { background: "#1b1428", foreground: "#f4ecff", cursor: "#c9b6ff" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;
    const write = term.onData((data) => {
      if (!opened || !active) return;
      void nubiRpc("pty_write", { agentId, data }).catch((error) =>
        setTerminalError(error instanceof Error ? error.message : String(error))
      );
    });
    const resize = () => {
      fit.fit();
      void nubiRpc("pty_resize", { agentId, cols: term.cols, rows: term.rows }).catch(() => undefined);
    };
    window.addEventListener("resize", resize);
    lifecycle.current = lifecycle.current.then(async () => {
      if (!active) return;
      try {
        await nubiRpc("pty_open", { agentId, cols: term.cols, rows: term.rows });
        opened = true;
        if (!active) return;
        setPtyState("ready");
        term.writeln(locale === "pt-BR" ? "PTY interativo pronto." : "Interactive PTY ready.");
      } catch (error) {
        if (!active) return;
        setPtyState("fallback");
        setTerminalError(error instanceof Error ? error.message : String(error));
      }
    });
    return () => {
      active = false;
      write.dispose();
      window.removeEventListener("resize", resize);
      term.dispose();
      termRef.current = null;
      lifecycle.current = lifecycle.current.then(async () => {
        if (opened) await nubiRpc("pty_close", { agentId }).catch(() => undefined);
      });
    };
  }, [agentId, locale]);

  useEffect(
    () =>
      subscribeNubiEvents((event) => {
        if (event.topic === "terminal.pty") {
          const payload = event.payload as { agentId?: string; chunk?: string };
          if (payload.agentId === agentId && payload.chunk) {
            termRef.current?.write(payload.chunk);
            if (transcriptRef.current) transcriptRef.current.textContent += payload.chunk;
          }
        }
        if (event.topic === "terminal.output") {
          const payload = event.payload as { agentId?: string; chunk?: string };
          if (payload.agentId === agentId && payload.chunk) {
            termRef.current?.write(payload.chunk);
            if (transcriptRef.current) transcriptRef.current.textContent += payload.chunk;
          }
        }
      }),
    [agentId]
  );

  const handleExec = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmd.trim() || !agentId || ptyState === "opening" || busy) return;
    setTerminalError("");
    setBusy(true);
    try {
      if (ptyState === "ready") {
        // Match xterm's Enter key. A bare LF doesn't submit a line in ConPTY.
        await nubiRpc("pty_write", { agentId, data: `${cmd.trim()}\r` });
      } else {
        const res = await nubiRpc<TerminalExecResult>("exec_workspace_terminal", {
          agentId,
          command: cmd.trim(),
        });
        termRef.current?.writeln(res.stdout || res.stderr);
        if (transcriptRef.current) transcriptRef.current.textContent += res.stdout || res.stderr;
        setCwd(res.cwd);
      }
      setCmd("");
    } catch (error) {
      setTerminalError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!agentId) return;
    try {
      await nubiRpc("pty_interrupt", { agentId });
    } catch (error) {
      setTerminalError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 14, height: "calc(100vh - 110px)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.15rem", display: "flex", alignItems: "center", gap: 8 }}>
            <TerminalIcon size={18} color="var(--accent-lavender)" />
            {tr.nav.terminal}
          </h2>
          <span style={{ fontSize: "0.79rem", color: "var(--text-muted)" }}>
            {locale === "pt-BR"
              ? `PTY/ConPTY no workspace isolado. Diretório atual: ${cwd || "workspace"}`
              : `Interactive PTY/ConPTY in the isolated workspace. Current directory: ${cwd || "workspace"}`}
          </span>
        </div>
        <select
          className="select"
          style={{ width: 250 }}
          value={agentId}
          onChange={(e) => setAgentId(e.target.value)}
        >
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.workspacePath.split(/[\\/]/).pop()})
            </option>
          ))}
        </select>
      </div>

      <div className="terminal-box" style={{ flex: 1, padding: 0, overflow: "hidden", position: "relative" }}>
        <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />
        <pre ref={transcriptRef} data-testid="terminal-output" style={{ position: "absolute", opacity: 0, pointerEvents: "none", margin: 0 }} />
      </div>

      <form onSubmit={handleExec} style={{ display: "flex", gap: 8 }}>
        <input
          className="input"
          data-testid="terminal-command-input"
          style={{ fontFamily: "var(--font-mono)" }}
          value={cmd}
          disabled={busy}
          onChange={(e) => setCmd(e.target.value)}
          placeholder="echo 'Hello from Nubi workspace'"
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !agentId || ptyState === "opening"} data-testid="terminal-run-btn" data-pty={ptyState}>
          {busy ? "..." : tr.actions.execute}
        </button>
        <button type="button" className="btn" onClick={handleCancel}>
          {locale === "pt-BR" ? "Interromper" : "Interrupt"}
        </button>
      </form>
      {terminalError && (
        <div role="alert" style={{ color: "var(--accent-coral)", fontSize: "0.85rem" }}>
          {terminalError}
        </div>
      )}
    </div>
  );
};

interface IntegratedBrowserPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  onNotify: (msg: string) => void;
  /** Agent the workbench was looking at when the user opened this panel. */
  preferredId?: string;
}

export const IntegratedBrowserPanel: React.FC<IntegratedBrowserPanelProps> = ({
  locale,
  agents,
  onNotify,
  preferredId,
}) => {
  const preferredAgent =
    agents.find((agent) => agent.id === preferredId) ||
    agents.find((agent) => agent.name === "Nubi") ||
    agents.find((agent) => agent.allowedTools.includes("browser_inspect")) ||
    agents[0];
  const [agentId, setAgentId] = useState(preferredAgent?.id || "");
  const [urlInput, setUrlInput] = useState("https://tauri.app");
  const [session, setSession] = useState<BrowserSessionSnapshot | null>(null);
  const [liveFrame, setLiveFrame] = useState("");
  const [busy, setBusy] = useState(false);
  const [browserError, setBrowserError] = useState("");
  const [selector, setSelector] = useState("");
  const [typed, setTyped] = useState("");

  const formatUrl = (value: string) => {
    const trimmed = value.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed)) {
      return `http://${trimmed}`;
    }
    return `https://${trimmed}`;
  };

  const handleNavigate = async (e: React.FormEvent) => {
    e.preventDefault();
    const formatted = formatUrl(urlInput);
    setUrlInput(formatted);
    if (!agentId) return;
    setBusy(true);
    setBrowserError("");
    try {
      const page = await nubiRpc<BrowserSessionSnapshot>("browser_session", {
        agentId,
        op: "navigate",
        url: formatted,
      });
      setSession(page);
      await nubiRpc("browser_session", { agentId, op: "live_start" }).catch(() => undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setBrowserError(message);
      onNotify(message);
    } finally {
      setBusy(false);
    }
  };

  const sessionAction = async (
    op: "snapshot" | "manual" | "close" | "switch_tab" | "close_tab" | "back" | "reload" | "scroll" | "click" | "fill",
    index?: number
  ) => {
    if (!agentId) return;
    setBusy(true);
    setBrowserError("");
    try {
      const args: Record<string, unknown> = { agentId, op };
      if (index !== undefined) args.index = index;
      if (op === "click" || op === "fill") {
        args.selector = selector;
        args.value = typed;
      }
      const result = await nubiRpc<BrowserSessionSnapshot | { closed: boolean }>("browser_session", args);
      setSession("closed" in result ? null : result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setBrowserError(message);
      onNotify(message);
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewClick = async (event: React.MouseEvent<HTMLImageElement>) => {
    if (!agentId || !session || busy) return;
    const image = event.currentTarget;
    const bounds = image.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * image.naturalWidth;
    const y = ((event.clientY - bounds.top) / bounds.height) * image.naturalHeight;
    setBusy(true);
    setBrowserError("");
    try {
      const page = await nubiRpc<BrowserSessionSnapshot>("browser_session", {
        agentId,
        op: "click_at",
        x,
        y,
      });
      setSession(page);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setBrowserError(message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setSession(null);
  }, [agentId]);

  useEffect(
    () =>
      subscribeNubiEvents((event) => {
        if (event.topic === "browser.frame") {
          const payload = event.payload as { data?: string; mimeType?: string };
          if (payload.data) setLiveFrame(`data:${payload.mimeType || "image/jpeg"};base64,${payload.data}`);
        }
        if (
          event.topic === "browser.session.updated" &&
          (event.payload as { agentId?: string }).agentId === agentId
        ) {
          nubiRpc<BrowserSessionSnapshot>("browser_session", {
            agentId,
            op: "snapshot",
          })
            .then(setSession)
            .catch((err) => onNotify(String(err)));
        }
      }),
    [agentId]
  );

  return (
    <div className="animate-in browser-panel">
      <form onSubmit={handleNavigate} style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <Globe size={18} color="var(--accent-lavender)" />
        <select
          className="select"
          aria-label={locale === "pt-BR" ? "Agente do navegador" : "Browser agent"}
          value={agentId}
          onChange={(e) => setAgentId(e.target.value)}
          disabled={busy || agents.length === 0}
        >
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>{agent.name}</option>
          ))}
        </select>
        <input
          className="input"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="https://… or http://localhost:3000"
          disabled={busy || !agentId}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !agentId}>
          {locale === "pt-BR" ? "Abrir" : "Open"}
        </button>
        <button type="button" className="btn btn-soft" onClick={() => sessionAction("back")} disabled={busy || !session}>
          {locale === "pt-BR" ? "Voltar" : "Back"}
        </button>
        <button type="button" className="btn btn-soft" onClick={() => sessionAction("reload")} disabled={busy || !session}>
          {locale === "pt-BR" ? "Recarregar" : "Reload"}
        </button>
        <button type="button" className="btn btn-soft" onClick={() => sessionAction("snapshot")} disabled={busy || !session}>
          {locale === "pt-BR" ? "Atualizar" : "Refresh"}
        </button>
        <button type="button" className="btn btn-soft" onClick={() => sessionAction("manual")} disabled={busy || !session}>
          {locale === "pt-BR" ? "Assumir controle" : "Take control"}
        </button>
        <button type="button" className="btn btn-icon" onClick={() => sessionAction("close")} disabled={busy || !session}>
          ×
        </button>
      </form>

      <div style={{ color: "var(--text-muted)", fontSize: "0.78rem" }}>
        {locale === "pt-BR"
          ? "Sessão Playwright ao vivo: você e o agente veem e controlam a mesma página. HTTP vale para localhost."
          : "Live Playwright session: you and the agent see and drive the same page. HTTP is allowed for localhost."}
      </div>

      {session && (
        <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, fontSize: "0.8rem" }}>
          <span><strong>{session.title}</strong> · {session.source}</span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <select
              className="select"
              aria-label={locale === "pt-BR" ? "Aba ativa" : "Active tab"}
              value={session.activeTab}
              onChange={(event) => sessionAction("switch_tab", Number(event.target.value))}
              disabled={busy || session.tabs.length === 0}
            >
              {session.tabs.map((url, index) => (
                <option key={`${index}:${url}`} value={index}>
                  {locale === "pt-BR" ? "Aba" : "Tab"} {index + 1} · {url}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => sessionAction("close_tab", session.activeTab)}
              disabled={busy || session.tabs.length === 0}
            >
              {locale === "pt-BR" ? "Fechar aba" : "Close tab"}
            </button>
          </div>
        </div>
      )}
      <div className="browser-stage">
        {session ? (
          <img
            className="browser-live"
            src={liveFrame || `data:${session.screenshotMimeType};base64,${session.screenshotBase64}`}
            alt={`${session.title} · ${session.source}`}
            tabIndex={0}
            onClick={handlePreviewClick}
            onMouseMove={(event) => {
              if (!agentId || !session) return;
              const image = event.currentTarget;
              const bounds = image.getBoundingClientRect();
              const x = ((event.clientX - bounds.left) / bounds.width) * image.naturalWidth;
              const y = ((event.clientY - bounds.top) / bounds.height) * image.naturalHeight;
              void nubiRpc("browser_session", { agentId, op: "pointer", kind: "move", x, y }).catch(() => undefined);
            }}
            onWheel={(event) => {
              if (!agentId) return;
              void nubiRpc("browser_session", { agentId, op: "pointer", kind: "wheel", x: 0, y: 0, deltaY: event.deltaY }).catch(() => undefined);
            }}
            onKeyDown={(event) => {
              if (!agentId) return;
              event.preventDefault();
              void nubiRpc("browser_session", { agentId, op: "keydown", key: event.key }).catch(() => undefined);
            }}
          />
        ) : (
          <span style={{ color: "var(--text-muted)" }}>
            {busy
              ? "..."
              : locale === "pt-BR"
              ? "Abra uma página HTTPS, ou HTTP em localhost, para iniciar a sessão."
              : "Open an HTTPS page, or HTTP on localhost, to start the session."}
          </span>
        )}
      </div>
      {session && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void sessionAction(typed ? "fill" : "click");
          }}
          style={{ display: "flex", gap: 8 }}
        >
          <input className="input" value={selector} onChange={(e) => setSelector(e.target.value)} placeholder={locale === "pt-BR" ? "Seletor CSS" : "CSS selector"} />
          <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={locale === "pt-BR" ? "Texto para preencher" : "Text to fill"} />
          <button type="submit" className="btn btn-soft" disabled={busy || !selector}>
            {typed ? (locale === "pt-BR" ? "Preencher" : "Fill") : locale === "pt-BR" ? "Clicar" : "Click"}
          </button>
          <button type="button" className="btn btn-soft" disabled={busy} onClick={() => sessionAction("scroll")}>
            {locale === "pt-BR" ? "Rolar" : "Scroll"}
          </button>
        </form>
      )}
      {browserError && (
        <div role="alert" style={{ color: "var(--accent-coral)", fontSize: "0.85rem" }}>
          {browserError}
        </div>
      )}
      {session?.observations[0] && (
        <details className="browser-notes">
          <summary>{locale === "pt-BR" ? "Texto da página" : "Page text"}</summary>
          <div>{session.observations[0]}</div>
        </details>
      )}
    </div>
  );
};

function ConnectorSettings({locale,onNotify}:Pick<WorkspaceAndGitHubPanelProps,"locale"|"onNotify">) {
  const pt = locale === "pt-BR";
  const [items,setItems] = useState<{name:string;configured:boolean}[]>([]);
  const [clientId,setClientId]=useState("");
  const [clientSecret,setClientSecret]=useState("");
  const [selected,choose] = useState("gmail_labels");
  const [token,setToken] = useState("");
  const [busy,setBusy] = useState(false);
  const load = () => nubiRpc<typeof items>("connector_catalog").then(setItems);
  useEffect(()=>{void load().catch(err=>onNotify(String(err)));},[]);
  const run = async (action:"save"|"remove"|"test") => {
    setBusy(true);
    try {
      if(action==="test"){
        await nubiRpc("connector_test",{name:selected});
        onNotify(pt?"Leitura confirmada":"Read verified");
      }else{
        await nubiRpc("connector_token",{name:selected,remove:action==="remove",token});
        setToken("");
        await load();
      }
    } catch(err){ onNotify(String(err)); } finally { setBusy(false); }
  };
  useEffect(()=>subscribeNubiEvents(e=>{
    if(e.topic==="connector.oauth"){
      const ok=(e.payload as {ok:boolean}).ok;
      onNotify(ok?(pt?"Google conectado":"Google connected"):(pt?"Falha no OAuth":"OAuth failed"));
      void load().catch(err=>onNotify(String(err)));
    }
  }),[]);
  const connect=async()=>{
    try{
      const url=await nubiRpc<string>("google_oauth",{name:selected,clientId,clientSecret});
      setClientSecret("");
      if(new URL(url).origin!=="https://accounts.google.com") throw Error("Invalid OAuth URL");
      if(isTauriDesktop()) await (await import("@tauri-apps/plugin-shell")).open(url);
      else window.open(url,"_blank","noopener,noreferrer");
    }catch(err){onNotify(String(err));}
  };
  const configured=items.find(x=>x.name===selected)?.configured;
  return <details className="card">
    <summary>{pt?"Conexões de agentes":"Agent connections"} · Gmail, Calendar, Drive, Telegram, Discord</summary>
    <p>{pt?"Use OAuth do Google ou um token de bot do Discord ou Telegram. Habilite a permissão de API no agente e revise cada operação no chat.":"Use Google OAuth or a Discord or Telegram bot token. Enable the API permission on the agent and review each operation in chat."}</p>
    <select className="input" disabled={busy} aria-label={pt?"Conexão":"Connection"} value={selected} onChange={e=>{choose(e.target.value);setToken("")}}>
      {items.map(i=><option key={i.name} value={i.name}>{i.name} {i.configured?"✓":""}</option>)}
    </select>
    {["drive","gmail_labels","calendar_next"].includes(selected) && <details>
      <summary>Google OAuth · Desktop</summary>
      <input className="input" aria-label="OAuth client ID" placeholder="OAuth client ID" value={clientId} onChange={e=>setClientId(e.target.value)}/>
      <input type="password" autoComplete="off" className="input" aria-label="OAuth client secret" placeholder="OAuth client secret" value={clientSecret} onChange={e=>setClientSecret(e.target.value)}/>
      <button type="button" disabled={!clientId||!clientSecret} className="btn btn-soft" onClick={connect}>{pt?"Conectar Google":"Connect Google"}</button>
    </details>}
    <input className="input" type="password" autoComplete="off" disabled={busy} aria-label="Token" placeholder="Token" value={token} onChange={e=>setToken(e.target.value)}/>
    <button className="btn btn-soft" disabled={busy||!token.trim()} onClick={()=>run("save")}>{t(locale).actions.save}</button>
    <button className="btn" disabled={busy||!configured} onClick={()=>run("test")}>{pt?"Testar":"Test"}</button>
    <button className="btn" disabled={busy||!configured} onClick={()=>run("remove")}>{pt?"Desconectar":"Disconnect"}</button>
  </details>;
}
