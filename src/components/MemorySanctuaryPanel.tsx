import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Brain, Check, Edit3, Plus, Search, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { nubiRpc } from "../api/bridge";
import type { MemoryEntry, MemoryReviewItem, Notify } from "../types/nubi";
import { t, type Locale } from "../i18n/translations";

interface MemorySanctuaryPanelProps {
  locale: Locale;
  agentId?: string | null;
  fallbackMemories?: MemoryEntry[];
  onNotify: Notify;
}

type MemoryFilter = "all" | "preference" | "fact" | "project";

export const MemorySanctuaryPanel: React.FC<MemorySanctuaryPanelProps> = ({
  locale,
  agentId,
  fallbackMemories = [],
  onNotify,
}) => {
  const pt = locale === "pt-BR";
  const tr = t(locale).nubi2.memory;
  const [memories, setMemories] = useState<MemoryEntry[]>(fallbackMemories);
  const [reviews, setReviews] = useState<MemoryReviewItem[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MemoryFilter>("all");
  const [newContent, setNewContent] = useState("");
  const [privacyPaused, setPrivacyPaused] = useState(false);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (fallbackMemories.length > 0) {
      setMemories((prev) => (prev.length === 0 ? fallbackMemories : prev));
    }
  }, [fallbackMemories]);

  const loadMemories = useCallback(async () => {
    try {
      const [list, off, pendingReviews] = await Promise.all([
        nubiRpc<MemoryEntry[]>("list_memories", { query: query.trim() || null }),
        nubiRpc<boolean>("memory_privacy").catch(() => false),
        nubiRpc<MemoryReviewItem[]>("list_memory_reviews").catch(() => [] as MemoryReviewItem[]),
      ]);
      if (Array.isArray(list)) {
        setMemories(list.length > 0 || query.trim() ? list : fallbackMemories);
      }
      setPrivacyPaused(off === true);
      setReviews(Array.isArray(pendingReviews) ? pendingReviews : []);
    } catch (err) {
      if (fallbackMemories.length > 0) {
        setMemories(fallbackMemories);
      } else {
        onNotify(String(err), "error");
      }
    }
  }, [query, onNotify, fallbackMemories]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  const filtered = memories.filter((m) => {
    if (filter === "all") return true;
    const cat = `${m.category} ${m.memoryType ?? ""} ${m.tags.join(" ")}`.toLowerCase();
    if (filter === "preference") {
      return cat.includes("pref") || cat.includes("style") || cat.includes("profile") || cat.includes("user");
    }
    if (filter === "project") {
      return cat.includes("proj") || cat.includes("goal") || cat.includes("work");
    }
    return !cat.includes("pref") && !cat.includes("proj");
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = newContent.trim();
    if (!content) return;
    setBusy(true);
    try {
      await nubiRpc("store_memory", {
        agentId: agentId ?? null,
        category: "preference",
        content,
        tags: ["user-taught"],
        importance: 4,
      });
      setNewContent("");
      await loadMemories();
      onNotify(pt ? "Lembrança salva!" : "Memory saved!", "success");
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing || !editing.content.trim()) return;
    try {
      await nubiRpc("edit_memory", { id: editing.id, content: editing.content.trim() });
      setEditing(null);
      await loadMemories();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await nubiRpc("delete_memory", { id });
      await loadMemories();
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleTogglePrivacy = async (enabled: boolean) => {
    try {
      const off = await nubiRpc<boolean>("memory_privacy", { disabled: !enabled });
      setPrivacyPaused(off === true);
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const handleConsolidate = async () => {
    setBusy(true);
    try {
      await nubiRpc("cognitive_memory_consolidate");
      await loadMemories();
      onNotify(pt ? "Memória consolidada!" : "Memory consolidated!", "success");
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAudit = async () => {
    setBusy(true);
    try {
      const res = await nubiRpc<{ flagged: number }>("audit_memories");
      await loadMemories();
      onNotify(
        pt
          ? res.flagged > 0
            ? `${res.flagged} memória(s) suspeita(s) colocada(s) em revisão.`
            : "Nenhuma memória suspeita encontrada."
          : res.flagged > 0
            ? `${res.flagged} suspect memory item(s) moved to review.`
            : "No suspect memories found.",
        res.flagged > 0 ? "info" : "success",
      );
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleResolveReview = async (id: string, keep: boolean) => {
    setBusy(true);
    try {
      await nubiRpc("resolve_memory_review", { id, keep });
      await loadMemories();
      onNotify(
        pt
          ? keep
            ? "Memória confirmada e reativada na recuperação."
            : "Memória descartada da recuperação (mantida para auditoria)."
          : keep
            ? "Memory confirmed and re-enabled for retrieval."
            : "Memory dismissed from retrieval (preserved for audit).",
        "info",
      );
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="nubi2-page" data-testid="memory-sanctuary-panel">
      <header className="nubi2-page-head">
        <div>
          <h2>
            <Brain size={22} aria-hidden="true" />
            {tr.title}
          </h2>
          <p>{tr.subtitle}</p>
        </div>
        <div className="nubi2-page-head-actions">
          <label className="nubi2-toggle-pill">
            <input
              type="checkbox"
              checked={!privacyPaused}
              onChange={(e) => void handleTogglePrivacy(e.target.checked)}
            />
            <span>{tr.privacyLabel}</span>
          </label>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            data-testid="btn-audit-memories"
            disabled={busy}
            onClick={() => void handleAudit()}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            {pt ? "Auditar memórias" : "Audit memories"}
          </button>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            disabled={busy}
            onClick={() => void handleConsolidate()}
          >
            <Sparkles size={14} aria-hidden="true" />
            {tr.consolidateBtn}
          </button>
        </div>
      </header>

      {reviews.length > 0 && (
        <div
          className="nubi2-memory-review-card"
          data-testid="memory-review-panel"
          role="region"
          aria-label={pt ? "Memórias em revisão" : "Memories under review"}
        >
          <div className="nubi2-memory-review-head">
            <AlertTriangle size={16} aria-hidden="true" />
            <strong>
              {pt
                ? `${reviews.length} memória(s) em revisão (fora da recuperação até validação)`
                : `${reviews.length} memory item(s) under review (excluded from retrieval until reviewed)`}
            </strong>
          </div>
          <div className="nubi2-memory-review-list">
            {reviews.map((item) => (
              <div key={item.id} className="nubi2-memory-review-item" data-testid={`memory-review-item-${item.id}`}>
                <div className="nubi2-memory-review-copy">
                  <p>{item.content}</p>
                  {item.reason && <small>{item.reason}</small>}
                </div>
                <div className="nubi2-memory-review-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-soft"
                    data-testid={`btn-review-confirm-${item.id}`}
                    disabled={busy}
                    onClick={() => void handleResolveReview(item.id, true)}
                  >
                    {pt ? "Confirmar" : "Confirm"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-plain"
                    data-testid={`btn-review-dismiss-${item.id}`}
                    disabled={busy}
                    onClick={() => void handleResolveReview(item.id, false)}
                  >
                    {pt ? "Descartar da recuperação" : "Dismiss from retrieval"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <form className="nubi2-teach-bar" onSubmit={handleAdd}>
        <input
          className="input nubi2-pill-input"
          data-testid="memory-add-input"
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          placeholder={tr.addPlaceholder}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !newContent.trim()}>
          <Plus size={15} aria-hidden="true" />
          {tr.addBtn}
        </button>
      </form>

      <div className="nubi2-toolbar">
        <div className="nubi2-chip-row" role="tablist">
          {(["all", "preference", "fact", "project"] as MemoryFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`nubi2-filter-pill ${filter === key ? "is-active" : ""}`}
              onClick={() => setFilter(key)}
            >
              {tr.filters[key]}
            </button>
          ))}
        </div>
        <div className="nubi2-search-wrap">
          <Search size={14} aria-hidden="true" />
          <input
            className="input nubi2-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr.searchPlaceholder}
            aria-label={tr.searchPlaceholder}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="nubi2-empty-card">{tr.empty}</div>
      ) : (
        <div className="nubi2-memory-grid">
          {filtered.map((mem) => (
            <article key={mem.id} className="nubi2-memory-card">
              <div className="nubi2-memory-card-head">
                <span className="nubi2-soft-badge">
                  {mem.category === "preference" || mem.source === "auto"
                    ? tr.learnedBadge
                    : mem.category}
                </span>
                <div className="nubi2-card-actions">
                  {!/^(execution\.(success|failure)|procedural\.execution)$/i.test(mem.category.trim()) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-icon btn-plain"
                    aria-label={pt ? "Editar" : "Edit"}
                    onClick={() => setEditing({ id: mem.id, content: mem.content })}
                  >
                    <Edit3 size={14} />
                  </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-icon btn-plain"
                    aria-label={pt ? "Excluir" : "Delete"}
                    onClick={() => void handleDelete(mem.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {editing?.id === mem.id ? (
                <div className="nubi2-edit-row">
                  <input
                    className="input"
                    value={editing.content}
                    onChange={(e) => setEditing({ id: mem.id, content: e.target.value })}
                  />
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleSaveEdit()}>
                    <Check size={14} />
                  </button>
                </div>
              ) : (
                <p className="nubi2-memory-text">{mem.content}</p>
              )}

              {mem.tags.length > 0 && (
                <div className="nubi2-tag-row">
                  {mem.tags.slice(0, 4).map((tag) => (
                    <span key={tag} className="nubi2-tag">
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
