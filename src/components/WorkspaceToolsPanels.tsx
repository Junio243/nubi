import React, { useEffect, useRef, useState } from "react";
import {
  AgentProfile,
  BrowserPageExtract,
  GitHubIssueOrPr,
  TerminalExecResult,
  WorkspaceFileEntry,
} from "../types/nubi";
import { Locale, t } from "../i18n/translations";
import {
  subscribeNubiEvents,
  closeNativeBrowser,
  dockNativeBrowser,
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
  ExternalLink,
  Search,
} from "lucide-react";

interface WorkspaceAndGitHubPanelProps {
  locale: Locale;
  agents: AgentProfile[];
  onNotify: (msg: string) => void;
}

export const WorkspaceAndGitHubPanel: React.FC<WorkspaceAndGitHubPanelProps> = ({
  locale,
  agents,
  onNotify,
}) => {
  const tr = t(locale);
  const [agentId, setAgentId] = useState(agents[0]?.id || "");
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
}

export const IntegratedTerminalPanel: React.FC<IntegratedTerminalPanelProps> = ({
  locale,
  agents,
}) => {
  const tr = t(locale);
  const [agentId, setAgentId] = useState(agents[0]?.id || "");
  const [cmd, setCmd] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<TerminalExecResult[]>([]);

  const handleExec = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmd.trim() || !agentId || busy) return;
    setBusy(true);
    try {
      const res = await nubiRpc<TerminalExecResult>("exec_workspace_terminal", {
        agentId,
        command: cmd.trim(),
      });
      setHistory((prev) => [...prev, res]);
      setCmd("");
    } finally {
      setBusy(false);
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
              ? "Sessão real executada diretamente dentro do workspace isolado do agente selecionado."
              : "Real shell execution scoped directly to the selected agent's isolated workspace."}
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

      <div className="terminal-box" style={{ flex: 1 }} data-testid="terminal-output">
        {history.length === 0 ? (
          <div style={{ opacity: 0.65 }}>
            Nubi Workspace Shell ready. Enter a command below (e.g. `Get-ChildItem`, `ls`, `git status`, `rustc --version`).
          </div>
        ) : (
          history.map((h, i) => (
            <div key={i} style={{ marginBottom: 14 }}>
              <div style={{ color: "#a796ff" }}>
                [{h.cwd}] $ {h.command}{" "}
                <span style={{ color: h.exitCode === 0 ? "#63dbb8" : "#ff8ab2" }}>
                  (exit {h.exitCode}, {h.durationMs}ms)
                </span>
              </div>
              {h.stdout && <div>{h.stdout}</div>}
              {h.stderr && <div style={{ color: "#ffa98f" }}>{h.stderr}</div>}
            </div>
          ))
        )}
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
        <button type="submit" className="btn btn-primary" disabled={busy} data-testid="terminal-run-btn">
          {busy ? "..." : tr.actions.execute}
        </button>
      </form>
    </div>
  );
};

interface IntegratedBrowserPanelProps {
  locale: Locale;
  onNotify: (msg: string) => void;
}

export const IntegratedBrowserPanel: React.FC<IntegratedBrowserPanelProps> = ({
  locale,
  onNotify,
}) => {
  const [urlInput, setUrlInput] = useState("https://tauri.app");
  const [activeUrl, setActiveUrl] = useState("https://tauri.app");
  const [extract, setExtract] = useState<BrowserPageExtract | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [nativeDocked, setNativeDocked] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const syncNativeWebview = async (targetUrl: string) => {
    if (!isTauriDesktop() || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    try {
      const ok = await dockNativeBrowser(targetUrl, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
      setNativeDocked(ok);
    } catch {
      setNativeDocked(false);
    }
  };

  useEffect(() => {
    syncNativeWebview(activeUrl);
    return () => {
      closeNativeBrowser();
    };
  }, [activeUrl]);

  const handleNavigate = async (e: React.FormEvent) => {
    e.preventDefault();
    const formatted =
      urlInput.startsWith("http://") || urlInput.startsWith("https://")
        ? urlInput.trim()
        : `https://${urlInput.trim()}`;
    setUrlInput(formatted);
    setActiveUrl(formatted);
  };

  const handleAgentExtract = async () => {
    setLoadingInspect(true);
    try {
      const res = await nubiRpc<BrowserPageExtract>("inspect_browser_url", {
        url: activeUrl,
      });
      setExtract(res);
    } catch (err) {
      onNotify(String(err));
    } finally {
      setLoadingInspect(false);
    }
  };

  return (
    <div className="animate-in" style={{ display: "flex", flexDirection: "column", gap: 12, height: "calc(100vh - 110px)" }}>
      <form onSubmit={handleNavigate} style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <Globe size={18} color="var(--accent-lavender)" />
        <input
          className="input"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="https://..."
        />
        <button type="submit" className="btn btn-primary">
          {locale === "pt-BR" ? "Navegar" : "Go"}
        </button>
        <button
          type="button"
          className="btn btn-soft"
          onClick={handleAgentExtract}
          disabled={loadingInspect}
        >
          {loadingInspect
            ? "..."
            : locale === "pt-BR"
            ? "Extrair Contexto p/ Agentes"
            : "Extract Context for Agents"}
        </button>
        <a
          href={activeUrl}
          target="_blank"
          rel="noreferrer"
          className="btn btn-icon"
          title="Open in system browser"
        >
          <ExternalLink size={15} />
        </a>
      </form>

      {extract && (
        <div className="card" style={{ maxHeight: 155, overflowY: "auto", fontSize: "0.79rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
            <strong>
              {extract.title} (HTTP {extract.statusCode})
            </strong>
            <button className="btn btn-sm" onClick={() => setExtract(null)}>
              ×
            </button>
          </div>
          <div style={{ color: "var(--text-secondary)" }}>{extract.textPreview}</div>
        </div>
      )}

      <div
        ref={viewportRef}
        style={{
          flex: 1,
          borderRadius: "var(--radius-md)",
          border: "1px solid var(--border-subtle)",
          overflow: "hidden",
          background: "var(--bg-surface)",
        }}
      >
        {!nativeDocked && (
          <iframe
            title="Nubi Integrated Web Viewport"
            src={activeUrl}
            style={{ width: "100%", height: "100%", border: "none" }}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        )}
      </div>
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
