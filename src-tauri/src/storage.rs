// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::*;
use crate::workspace::WorkspaceManager;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;
use uuid::Uuid;

pub(crate) fn validate_memory_input(category: &str, tags: &[String]) -> NubiResult<()> {
    let reserved = |s: &str| {
        let label = s.trim().trim_start_matches('#').to_ascii_lowercase();
        matches!(label.as_str(), "execution.success" | "execution.failure" | "procedural.execution" | "verified")
    };
    if reserved(category) || tags.iter().any(|tag| reserved(tag)) {
        return Err(NubiError::PermissionDenied("Execution evidence is managed by Nubi".into()));
    }
    Ok(())
}

pub fn reject_secret(s:&str)->NubiResult<()> {
    let lower=s.to_lowercase();
    if ["bearer ","ghp_","github_pat_","sk-proj-","-----begin private key","password=","password:","senha:","senha é ","senha=","api_key=","token=","token:","token é ","password is "].iter().any(|k|lower.contains(k)){
        return Err(NubiError::Security("Use the vault for secrets".into()))
    }
    Ok(())
}
pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    /// Execute a closure with a locked database connection.
    pub fn with_conn<F, R>(&self, f: F) -> NubiResult<R>
    where
        F: FnOnce(&mut Connection) -> NubiResult<R>,
    {
        let mut conn = self.conn.lock().unwrap();
        f(&mut conn)
    }
}

pub struct ConversationContext {
    pub room_title: String,
    pub sender_kind: String,
    pub sender_name: String,
    pub content: String,
    pub created_at: String,
}

impl Database {
    pub fn open(db_path: &Path, workspaces: &WorkspaceManager) -> NubiResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(db_path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )?;

        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        db.seed_defaults(workspaces)?;
        // No turn survives a restart, so nobody can still be "thinking" when the app opens.
        db.reset_transient_agent_statuses()?;
        Ok(db)
    }

    fn init_schema(&self) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS goal_runs(id TEXT PRIMARY KEY,room TEXT NOT NULL,data TEXT NOT NULL,updated TEXT NOT NULL);
            UPDATE goal_runs SET data=json_set(data,'$.status',CASE WHEN json_extract(data,'$.pending') IS NULL THEN 'paused' ELSE 'review' END)
            WHERE json_extract(data,'$.status')='running';
            CREATE TABLE IF NOT EXISTS agents (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                role TEXT NOT NULL,
                personality TEXT NOT NULL,
                avatar_variant TEXT NOT NULL,
                accent_color TEXT NOT NULL,
                mood TEXT NOT NULL DEFAULT 'happy',
                provider_id TEXT NOT NULL,
                model TEXT NOT NULL,
                workspace_path TEXT NOT NULL,
                autonomy_level TEXT NOT NULL DEFAULT 'balanced',
                allowed_tools_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'idle',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS providers (
                id TEXT PRIMARY KEY,
                display_name TEXT NOT NULL,
                category TEXT NOT NULL,
                auth_mode TEXT NOT NULL,
                base_url TEXT NOT NULL,
                binary_command TEXT NOT NULL,
                default_model TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                official_docs_url TEXT NOT NULL,
                last_status TEXT NOT NULL DEFAULT 'unverified',
                last_checked_at TEXT
            );

            CREATE TABLE IF NOT EXISTS rooms (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                kind TEXT NOT NULL,
                goal TEXT NOT NULL DEFAULT '',
                agent_ids_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                sender_kind TEXT NOT NULL,
                sender_id TEXT,
                sender_name TEXT NOT NULL,
                content TEXT NOT NULL,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                prompt_tokens INTEGER NOT NULL DEFAULT 0,
                completion_tokens INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
                message_id UNINDEXED,
                content
            );
            CREATE TRIGGER IF NOT EXISTS messages_fts_insert AFTER INSERT ON messages BEGIN
                INSERT INTO messages_fts (message_id, content) VALUES (new.id, new.content);
            END;
            CREATE TRIGGER IF NOT EXISTS messages_fts_update AFTER UPDATE OF content ON messages BEGIN
                DELETE FROM messages_fts WHERE message_id = old.id;
                INSERT INTO messages_fts (message_id, content) VALUES (new.id, new.content);
            END;
            CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages BEGIN
                DELETE FROM messages_fts WHERE message_id = old.id;
            END;

            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                agent_id TEXT,
                category TEXT NOT NULL,
                content TEXT NOT NULL,
                tags_json TEXT NOT NULL DEFAULT '[]',
                importance INTEGER NOT NULL DEFAULT 3,
                created_at TEXT NOT NULL
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
                memory_id UNINDEXED,
                content,
                tags
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                parent_task_id TEXT,
                room_id TEXT,
                assigned_agent_id TEXT NOT NULL,
                assigned_agent_name TEXT NOT NULL,
                title TEXT NOT NULL,
                instructions TEXT NOT NULL,
                status TEXT NOT NULL,
                output TEXT,
                parallel_group TEXT,
                created_at TEXT NOT NULL,
                finished_at TEXT
            );

            CREATE TABLE IF NOT EXISTS mcp_servers (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                transport TEXT NOT NULL,
                command_or_url TEXT NOT NULL,
                args_json TEXT NOT NULL DEFAULT '[]',
                enabled INTEGER NOT NULL DEFAULT 1,
                discovered_tools_json TEXT NOT NULL DEFAULT '[]',
                last_status TEXT NOT NULL DEFAULT 'configured'
            );

            CREATE TABLE IF NOT EXISTS skills (
                id TEXT PRIMARY KEY,
                slug TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                instructions TEXT NOT NULL,
                tags_json TEXT NOT NULL DEFAULT '[]',
                installed INTEGER NOT NULL DEFAULT 0,
                enabled INTEGER NOT NULL DEFAULT 1,
                source TEXT NOT NULL DEFAULT 'catalog'
            );

            CREATE TABLE IF NOT EXISTS plugins (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                version TEXT NOT NULL,
                description TEXT NOT NULL,
                author TEXT NOT NULL,
                hook_event TEXT NOT NULL,
                entrypoint_command TEXT NOT NULL,
                permissions_json TEXT NOT NULL DEFAULT '[]',
                enabled INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS schedules (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                cron_expr TEXT NOT NULL,
                interval_seconds INTEGER NOT NULL DEFAULT 3600,
                agent_id TEXT NOT NULL,
                room_id TEXT,
                prompt TEXT NOT NULL,
                proactive INTEGER NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1,
                last_run_at TEXT,
                last_result TEXT
            );

            CREATE TABLE IF NOT EXISTS permission_requests (
                id TEXT PRIMARY KEY,
                agent_id TEXT NOT NULL,
                agent_name TEXT NOT NULL,
                scope TEXT NOT NULL,
                target TEXT NOT NULL,
                reason TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL,
                resolved_at TEXT
            );

            CREATE TABLE IF NOT EXISTS token_usage (
                id TEXT PRIMARY KEY,
                provider_id TEXT NOT NULL,
                model TEXT NOT NULL,
                agent_id TEXT NOT NULL,
                agent_name TEXT NOT NULL,
                room_id TEXT,
                prompt_tokens INTEGER NOT NULL,
                completion_tokens INTEGER NOT NULL,
                cost_usd REAL NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id TEXT PRIMARY KEY,
                actor TEXT NOT NULL,
                action TEXT NOT NULL,
                target TEXT NOT NULL,
                details TEXT NOT NULL,
                severity TEXT NOT NULL DEFAULT 'info',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                category TEXT NOT NULL,
                read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS workflows (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                goal TEXT NOT NULL DEFAULT '',
                trigger_kind TEXT NOT NULL DEFAULT 'manual',
                trigger_config_json TEXT NOT NULL DEFAULT '{}',
                room_id TEXT,
                steps_json TEXT NOT NULL DEFAULT '[]',
                enabled INTEGER NOT NULL DEFAULT 1,
                proactive INTEGER NOT NULL DEFAULT 1,
                generated_by TEXT NOT NULL DEFAULT 'manual',
                last_run_at TEXT,
                last_status TEXT NOT NULL DEFAULT 'idle',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS workflow_runs (
                id TEXT PRIMARY KEY,
                workflow_id TEXT NOT NULL,
                workflow_name TEXT NOT NULL,
                trigger_reason TEXT NOT NULL,
                status TEXT NOT NULL,
                step_results_json TEXT NOT NULL DEFAULT '[]',
                summary TEXT NOT NULL DEFAULT '',
                started_at TEXT NOT NULL,
                finished_at TEXT,
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS reusable_templates (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'general',
                icon_species TEXT NOT NULL DEFAULT 'cloud',
                accent_color TEXT NOT NULL DEFAULT '#8B76F6',
                payload_json TEXT NOT NULL,
                builtin INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            -- Cognitive Memory System (Beta 6)
            CREATE TABLE IF NOT EXISTS cognitive_memories (
                id TEXT PRIMARY KEY,
                memory_type TEXT NOT NULL,
                category TEXT NOT NULL,
                content TEXT NOT NULL,
                summary TEXT,
                tags_json TEXT NOT NULL DEFAULT '[]',
                importance INTEGER NOT NULL DEFAULT 3,
                source TEXT NOT NULL DEFAULT 'explicit',
                agent_id TEXT,
                room_id TEXT,
                conversation_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                last_accessed TEXT,
                access_count INTEGER NOT NULL DEFAULT 0,
                embedding_id TEXT,
                confidence REAL NOT NULL DEFAULT 0.8,
                supersedes TEXT,
                related_memories_json TEXT NOT NULL DEFAULT '[]',
                metadata_json TEXT NOT NULL DEFAULT '{}'
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS cognitive_memories_fts USING fts5(
                memory_id UNINDEXED,
                content
            );

            CREATE TRIGGER IF NOT EXISTS cognitive_memories_fts_insert AFTER INSERT ON cognitive_memories BEGIN
                INSERT INTO cognitive_memories_fts (memory_id, content) 
                VALUES (new.id, new.content || ' ' || new.category || ' ' || new.tags_json);
            END;

            CREATE TRIGGER IF NOT EXISTS cognitive_memories_fts_update AFTER UPDATE OF content ON cognitive_memories BEGIN
                DELETE FROM cognitive_memories_fts WHERE memory_id = old.id;
                INSERT INTO cognitive_memories_fts (memory_id, content) 
                VALUES (new.id, new.content || ' ' || new.category || ' ' || new.tags_json);
            END;

            CREATE TRIGGER IF NOT EXISTS cognitive_memories_fts_delete AFTER DELETE ON cognitive_memories BEGIN
                DELETE FROM cognitive_memories_fts WHERE memory_id = old.id;
            END;

            CREATE INDEX IF NOT EXISTS idx_cognitive_memories_type ON cognitive_memories(memory_type);
            CREATE INDEX IF NOT EXISTS idx_cognitive_memories_category ON cognitive_memories(category);
            CREATE INDEX IF NOT EXISTS idx_cognitive_memories_agent ON cognitive_memories(agent_id);
            CREATE INDEX IF NOT EXISTS idx_cognitive_memories_importance ON cognitive_memories(importance);
            CREATE INDEX IF NOT EXISTS idx_cognitive_memories_created ON cognitive_memories(created_at);

            CREATE TABLE IF NOT EXISTS soul_profile (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS heartbeat_profile (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS identity_evolution (
                id TEXT PRIMARY KEY,
                timestamp TEXT NOT NULL,
                trigger TEXT NOT NULL,
                change_description TEXT NOT NULL,
                previous_state TEXT,
                new_state TEXT NOT NULL,
                confidence REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS pending_skill_proposals (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                instructions TEXT NOT NULL,
                tags_json TEXT NOT NULL DEFAULT '[]',
                agent_id TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL
            );
            ",
        )?;

        // Earlier builds inserted cognitive FTS rows both in store_memory and in a trigger.
        let _ = conn.execute(
            "DELETE FROM cognitive_memories_fts
             WHERE rowid NOT IN (
                 SELECT MIN(rowid) FROM cognitive_memories_fts GROUP BY memory_id
             )",
            [],
        );

        let context_index_version = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key='messages_fts_version'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        if context_index_version.as_deref() != Some("1") {
            conn.execute("DELETE FROM messages_fts", [])?;
            conn.execute(
                "INSERT INTO messages_fts (message_id, content)
                 SELECT id, content FROM messages",
                [],
            )?;
            conn.execute(
                "INSERT INTO app_settings (key, value) VALUES ('messages_fts_version', '1')
                 ON CONFLICT(key) DO UPDATE SET value='1'",
                [],
            )?;
        }

        // Additive migrations for databases created by earlier Nubi versions.
        Self::add_column_if_missing(&conn, "providers", "idle_timeout_secs", "INTEGER NOT NULL DEFAULT 120")?;
        Self::add_column_if_missing(&conn, "agents", "avatar_accessory", "TEXT NOT NULL DEFAULT 'none'")?;
        Self::add_column_if_missing(&conn, "agents", "avatar_eyes", "TEXT NOT NULL DEFAULT 'round'")?;
        Self::add_column_if_missing(&conn, "agents", "inherit_provider_model", "INTEGER NOT NULL DEFAULT 1")?;
        Self::add_column_if_missing(&conn, "cognitive_memories", "embedding_json", "TEXT")?;
        Self::add_column_if_missing(&conn, "cognitive_memories", "embedding_source", "TEXT")?;
        Self::add_column_if_missing(&conn, "permission_requests", "room_id", "TEXT")?;
        Self::add_column_if_missing(&conn, "permission_requests", "goal_id", "TEXT")?;
        Self::add_column_if_missing(&conn, "token_usage", "goal_id", "TEXT")?;

        let inheritance_migrated = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key='agent_model_inheritance_v1'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        if inheritance_migrated.as_deref() != Some("1") {
            let personal_agent_id: Option<String> = conn
                .query_row(
                    "SELECT r.agent_ids_json
                     FROM app_settings s
                     JOIN rooms r ON r.id = s.value
                     WHERE s.key='personal_room'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
                .and_then(|ids| ids.into_iter().next());
            let tx = conn.unchecked_transaction()?;
            // Preserve explicit custom models; only mark agents inheriting when their stored
            // model is empty, on 'auto', matches the provider's current default, or (for the
            // personal agent) matches a known factory-seeded default copied by older builds.
            tx.execute(
                "UPDATE agents SET inherit_provider_model = 0",
                [],
            )?;
            tx.execute(
                "UPDATE agents
                 SET inherit_provider_model = 1, model = ''
                 WHERE TRIM(model) = ''
                    OR provider_id = 'auto'
                    OR TRIM(model) = COALESCE(
                        (SELECT TRIM(p.default_model) FROM providers p WHERE p.id = agents.provider_id),
                        ''
                    )",
                [],
            )?;
            if let Some(pid) = personal_agent_id {
                tx.execute(
                    "UPDATE agents
                     SET inherit_provider_model = 1, model = ''
                     WHERE id = ?1
                       AND TRIM(model) IN (
                           'codex-mini-latest', 'claude-sonnet-4-20250514', 'gemini-2.5-flash',
                           'grok-4.7', 'hermes-3-llama-3.1-8b', 'opencode-default', 'glm-4.5',
                           'gpt-4o', 'cursor-default', 'llama3.2', 'local-model', 'gpt-4o-mini',
                           'kimi-k2.5', 'antigravity-default'
                       )",
                    params![pid],
                )?;
            }
            tx.execute(
                "INSERT INTO app_settings (key, value) VALUES ('agent_model_inheritance_v1', '1')
                 ON CONFLICT(key) DO UPDATE SET value='1'",
                [],
            )?;
            tx.commit()?;
        }
        Ok(())
    }

    fn add_column_if_missing(
        conn: &Connection,
        table: &str,
        column: &str,
        declaration: &str,
    ) -> NubiResult<()> {
        let exists = {
            let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
            let names = stmt.query_map([], |row| row.get::<_, String>(1))?;
            let found = names
                .filter_map(Result::ok)
                .any(|name| name.eq_ignore_ascii_case(column));
            found
        };
        if !exists {
            conn.execute_batch(&format!(
                "ALTER TABLE {table} ADD COLUMN {column} {declaration}"
            ))?;
        }
        Ok(())
    }

    /// Agents mid-turn when the app last closed cannot still be working: clear the leftover state.
    pub fn reset_transient_agent_statuses(&self) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE agents SET status = 'idle', mood = 'calm' WHERE status IN ('thinking', 'working')",
            [],
        )?;
        Ok(())
    }

    fn seed_defaults(&self, _workspaces: &WorkspaceManager) -> NubiResult<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();

        // 1. Seed all official provider adapters if absent
        let default_providers = vec![
            (
                "openai-codex",
                "OpenAI Codex",
                "cli_agent",
                "cli_account",
                "https://api.openai.com/v1",
                "codex",
                "codex-mini-latest",
                "https://github.com/openai/codex",
            ),
            (
                "claude-code",
                "Claude Code",
                "cli_agent",
                "cli_account",
                "https://api.anthropic.com/v1",
                "claude",
                "claude-sonnet-4-20250514",
                "https://docs.anthropic.com/en/docs/claude-code",
            ),
            (
                "gemini",
                "Google Gemini",
                "cli_agent",
                "api_key",
                "https://generativelanguage.googleapis.com/v1beta",
                "gemini",
                "gemini-2.5-flash",
                "https://github.com/google-gemini/gemini-cli",
            ),
            (
                "grok",
                "xAI Grok",
                "cli_agent",
                "cli_account",
                "https://api.x.ai/v1",
                "grok",
                "grok-4.7",
                "https://docs.x.ai/build/overview",
            ),
            (
                "hermes-agent",
                "Hermes Agent",
                "cli_agent",
                "cli_account",
                "http://127.0.0.1:11434/v1",
                "hermes",
                "hermes-3-llama-3.1-8b",
                "https://github.com/NousResearch/hermes-agent",
            ),
            (
                "opencode",
                "OpenCode",
                "cli_agent",
                "cli_account",
                "http://127.0.0.1:4096",
                "opencode",
                "opencode-default",
                "https://opencode.ai/docs",
            ),
            (
                "zcode",
                "ZCode (Z.ai)",
                "cli_agent",
                "api_key",
                "https://open.bigmodel.cn/api/paas/v4",
                "zcode",
                "glm-4.5",
                "https://z.ai",
            ),
            (
                "github-copilot",
                "GitHub Copilot",
                "cli_agent",
                "github_account",
                "https://models.inference.ai.azure.com",
                "gh",
                "gpt-4o",
                "https://docs.github.com/en/copilot",
            ),
            (
                "cursor",
                "Cursor Agent",
                "cli_agent",
                "cli_account",
                "https://api.cursor.com",
                "cursor-agent",
                "cursor-default",
                "https://docs.cursor.com/cli",
            ),
            (
                "ollama",
                "Ollama (Local)",
                "local_runtime",
                "local_no_auth",
                "http://127.0.0.1:11434",
                "ollama",
                "llama3.2",
                "https://github.com/ollama/ollama/blob/main/docs/api.md",
            ),
            (
                "lm-studio",
                "LM Studio (Local)",
                "local_runtime",
                "local_no_auth",
                "http://127.0.0.1:1234/v1",
                "lms",
                "local-model",
                "https://lmstudio.ai/docs/api",
            ),
            (
                "openai-compatible",
                "OpenAI-Compatible API",
                "cloud_api",
                "api_key",
                "https://api.openai.com/v1",
                "",
                "gpt-4o-mini",
                "https://platform.openai.com/docs/api-reference/chat",
            ),
            (
                "kimi-code",
                "Kimi Code",
                "cli_agent",
                "cli_account",
                "https://api.moonshot.ai/v1",
                "kimi",
                "kimi-k2.5",
                "https://moonshotai.github.io/kimi-code/en/",
            ),
            (
                "antigravity",
                "Google Antigravity",
                "cli_agent",
                "cli_account",
                "https://antigravity.google",
                "agy",
                "antigravity-default",
                "https://antigravity.google/docs/cli/reference/",
            ),
        ];

        for (id, name, cat, auth, url, bin, model, docs) in default_providers {
            conn.execute(
                "INSERT OR IGNORE INTO providers
                 (id, display_name, category, auth_mode, base_url, binary_command, default_model, enabled, official_docs_url, last_status)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, 'unverified')",
                params![id, name, cat, auth, url, bin, model, docs],
            )?;
        }
        conn.execute(
            "UPDATE providers SET binary_command='grok', official_docs_url='https://docs.x.ai/build/overview' WHERE id='grok' AND (binary_command='' OR binary_command IS NULL)",
            [],
        )?;

        // 3. Seed official discoverable Skills catalog
        let skill_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM skills", [], |r| r.get(0))?;
        if skill_count == 0 {
            let catalog_skills = vec![
                (
                    "skill-clean-architecture",
                    "clean-architecture",
                    "Clean Modular Architecture",
                    "Guides agents to structure Rust, TypeScript, and Python codebases with strict domain boundaries, explicit error types, and zero dead code.",
                    "Always separate domain models, storage adapters, protocol transports, and UI presentation. Reject mock/placeholder implementations in production code.",
                    vec!["architecture", "rust", "typescript"],
                    1,
                ),
                (
                    "skill-security-audit",
                    "security-hardening",
                    "Security & OWASP Audit",
                    "Audits workspace changes for secret leaks, path traversal, command injection, SQL injection, and unsafe permissions.",
                    "Verify path canonicalization, parameterized SQL queries, OS keychain secret storage, and least-privilege tool execution on every change.",
                    vec!["security", "audit", "permissions"],
                    1,
                ),
                (
                    "skill-tdd-runner",
                    "test-driven-verification",
                    "Automated TDD & Verification",
                    "Instructs engineering agents to write unit, integration, and E2E tests alongside feature implementations.",
                    "Before marking any engineering task done, write deterministic unit/integration tests covering happy paths and failure boundaries.",
                    vec!["testing", "qa", "ci"],
                    0,
                ),
                (
                    "skill-bilingual-ux",
                    "bilingual-product-copy",
                    "PT-BR & EN Product Copywriting",
                    "Produces natural, accessible user interface microcopy and technical documentation in Brazilian Portuguese and English.",
                    "Maintain consistent terminology, WCAG AA clarity, and warm minimalist tone across pt-BR and en locales.",
                    vec!["i18n", "ux", "docs"],
                    0,
                ),
            ];
            for (id, slug, name, desc, instr, tags, installed) in catalog_skills {
                conn.execute(
                    "INSERT INTO skills (id, slug, name, description, instructions, tags_json, installed, enabled, source)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, 'official-catalog')",
                    params![id, slug, name, desc, instr, serde_json::to_string(&tags)?, installed],
                )?;
            }
        }

        // 5. Seed reusable agent, team & workflow templates
        let tpl_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM reusable_templates", [], |r| r.get(0))?;
        if tpl_count == 0 {
            let builtin_templates = vec![
                (
                    "tpl-agent-support",
                    "agent",
                    "Mia — Atendimento Carinhoso",
                    "Especialista empática para responder dúvidas de clientes com clareza e boa energia.",
                    "atendimento",
                    "bunny",
                    "#EC6D98",
                    serde_json::json!({
                        "name": "Mia",
                        "role": "Atendimento & Pós-venda",
                        "personality": "Empática, acolhedora, rápida e sempre clara nas respostas.",
                        "avatarVariant": "bunny",
                        "avatarAccessory": "headphones",
                        "avatarEyes": "sparkle",
                        "accentColor": "#EC6D98",
                        "autonomyLevel": "supervised",
                        "allowedTools": ["delegate_task", "remember_fact", "read_file"]
                    }).to_string(),
                ),
                (
                    "tpl-agent-copywriter",
                    "agent",
                    "Pip — Criador de Conteúdo",
                    "Redator criativo para legendas, descrições de produto, e-mails e ideias semanais.",
                    "marketing",
                    "fox",
                    "#F59376",
                    serde_json::json!({
                        "name": "Pip",
                        "role": "Copywriter & Social Media",
                        "personality": "Criativo, leve, persuasivo e sem jargões técnicos.",
                        "avatarVariant": "fox",
                        "avatarAccessory": "beret",
                        "avatarEyes": "wink",
                        "accentColor": "#F59376",
                        "autonomyLevel": "balanced",
                        "allowedTools": ["delegate_task", "remember_fact", "read_file", "write_file"]
                    }).to_string(),
                ),
                (
                    "tpl-team-ecommerce",
                    "team",
                    "Equipe Loja Virtual Completa",
                    "Atendimento, descrições de produtos, campanhas semanais e checklist de pedidos.",
                    "ecommerce",
                    "bunny",
                    "#EC6D98",
                    serde_json::json!({
                        "prompt": "Quero uma equipe de IAs para administrar minha loja virtual, cuidar do atendimento ao cliente, criar descrições de produtos e planejar campanhas."
                    }).to_string(),
                ),
                (
                    "tpl-team-study",
                    "team",
                    "Clube de Estudos & Pesquisa",
                    "Tutor didático e assistente de resumos rápidos com flashcards e quizzes.",
                    "estudos",
                    "pebble",
                    "#66B2FF",
                    serde_json::json!({
                        "prompt": "Quero uma equipe de IAs para me ajudar a estudar, criar resumos simples, montar revisões diárias e responder dúvidas com exemplos."
                    }).to_string(),
                ),
                (
                    "tpl-wf-daily",
                    "workflow",
                    "Check-in Matinal com Memória",
                    "Todos os dias organiza prioridades, guarda na memória e avisa você.",
                    "produtividade",
                    "cloud",
                    "#8B76F6",
                    serde_json::json!({
                        "name": "Check-in Matinal",
                        "description": "Resumo diário de prioridades com memória persistente.",
                        "goal": "Organizar minhas prioridades diárias",
                        "triggerKind": "schedule",
                        "triggerConfig": { "intervalSeconds": 86400 },
                        "proactive": true,
                        "steps": [
                            { "id": "s1", "name": "Listar prioridades", "kind": "agent_task", "agentId": "agent-nubi-lead", "instructions": "Liste as 3 prioridades do dia de forma objetiva e acolhedora.", "conditionKind": "always", "conditionValue": "", "maxRetries": 1, "onError": "continue", "requireApproval": false },
                            { "id": "s2", "name": "Salvar na memória", "kind": "memory_save", "agentId": "agent-nubi-lead", "instructions": "{{prev_output}}", "conditionKind": "previous_succeeded", "conditionValue": "", "maxRetries": 0, "onError": "continue", "requireApproval": false },
                            { "id": "s3", "name": "Notificar você", "kind": "notify", "agentId": "agent-nubi-lead", "instructions": "Bom dia! {{prev_output}}", "conditionKind": "previous_succeeded", "conditionValue": "", "maxRetries": 0, "onError": "continue", "requireApproval": false }
                        ]
                    }).to_string(),
                ),
                (
                    "tpl-wf-content",
                    "workflow",
                    "Fábrica de Ideias de Posts",
                    "Cria pauta, refina legenda e salva rascunho no workspace com segurança.",
                    "marketing",
                    "star",
                    "#4BC29F",
                    serde_json::json!({
                        "name": "Ideias de Posts da Semana",
                        "description": "Gera pautas criativas e salva em arquivo Markdown.",
                        "goal": "Criar ideias de conteúdo semanal",
                        "triggerKind": "manual",
                        "triggerConfig": {},
                        "proactive": true,
                        "steps": [
                            { "id": "s1", "name": "Propor pautas", "kind": "agent_task", "agentId": "agent-lyra", "instructions": "Sugira 3 ideias leves e práticas de postagens para esta semana.", "conditionKind": "always", "conditionValue": "", "maxRetries": 1, "onError": "stop", "requireApproval": false },
                            { "id": "s2", "name": "Salvar rascunho", "kind": "write_note", "agentId": "agent-nubi-lead", "instructions": "# Ideias da Semana\n\n{{prev_output}}", "conditionKind": "previous_succeeded", "conditionValue": "", "maxRetries": 0, "onError": "continue", "requireApproval": false, "notePath": "ideias-semana.md" }
                        ]
                    }).to_string(),
                ),
            ];
            for (id, kind, name, desc, cat, species, color, payload) in builtin_templates {
                conn.execute(
                    "INSERT INTO reusable_templates (id, kind, name, description, category, icon_species, accent_color, payload_json, builtin, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9)",
                    params![id, kind, name, desc, cat, species, color, payload, now],
                )?;
            }
        }

        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn test_agent(&self, ws: &WorkspaceManager) -> AgentProfile {
        self.create_agent(serde_json::from_value(serde_json::json!({
            "name":"Orbit","role":"Writer","personality":"Helpful","avatarVariant":"cloud",
            "accentColor":"#8B76F6","providerId":"openai-compatible","model":"test",
            "autonomyLevel":"balanced","allowedTools":["write_file","read_file","remember_fact"]
        })).unwrap(), ws).unwrap()
    }

    // --- Agents CRUD ---
    pub fn list_agents(&self) -> NubiResult<Vec<AgentProfile>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT a.id, a.name, a.role, a.personality, a.avatar_variant, a.accent_color, a.mood, a.provider_id, a.model,
                    a.workspace_path, a.autonomy_level, a.allowed_tools_json, a.status, a.created_at, a.updated_at,
                    a.avatar_accessory, a.avatar_eyes, a.inherit_provider_model, p.default_model
             FROM agents a
             LEFT JOIN providers p ON p.id = a.provider_id
             ORDER BY a.created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let tools_raw: String = row.get(11)?;
            let allowed_tools: Vec<String> = serde_json::from_str(&tools_raw).unwrap_or_default();
            let raw_model: String = row.get(8)?;
            let inherit_provider_model = row.get::<_, i64>(17).unwrap_or(1) != 0;
            let provider_default: Option<String> = row.get(18).ok();
            let effective_model = if inherit_provider_model {
                provider_default
                    .map(|m| m.trim().to_string())
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| raw_model.clone())
            } else {
                raw_model
            };
            Ok(AgentProfile {
                id: row.get(0)?,
                name: row.get(1)?,
                role: row.get(2)?,
                personality: row.get(3)?,
                avatar_variant: row.get(4)?,
                accent_color: row.get(5)?,
                mood: row.get(6)?,
                provider_id: row.get(7)?,
                model: effective_model,
                inherit_provider_model,
                workspace_path: row.get(9)?,
                autonomy_level: row.get(10)?,
                allowed_tools,
                status: row.get(12)?,
                avatar_accessory: row.get(15)?,
                avatar_eyes: row.get(16)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn get_agent(&self, agent_id: &str) -> NubiResult<AgentProfile> {
        self.list_agents()?
            .into_iter()
            .find(|a| a.id == agent_id)
            .ok_or_else(|| NubiError::NotFound(format!("Agent not found: {agent_id}")))
    }

    pub fn create_agent(
        &self,
        input: CreateAgentInput,
        workspaces: &WorkspaceManager,
    ) -> NubiResult<AgentProfile> {
        self.insert_agent(input, workspaces, None)
    }

    /// Create the companion, private conversation and optional user preference together.
    /// Never replace the personal room or add a second agent on a repeated submission.
    pub fn create_first_agent(
        &self,
        input: CreateAgentInput,
        workspaces: &WorkspaceManager,
        nickname: &str,
    ) -> NubiResult<AgentProfile> {
        let nickname = nickname.trim();
        reject_secret(nickname)?;
        if nickname.len() > 120 || nickname.chars().any(char::is_control) {
            return Err(NubiError::Validation("Invalid display name".into()));
        }
        self.insert_agent(input, workspaces, Some(nickname))
    }

    fn resolve_agent_model_storage(
        conn: &Connection,
        provider_id: &str,
        raw_model: &str,
        inherit_hint: Option<bool>,
    ) -> (i64, String) {
        let trimmed = raw_model.trim();
        match inherit_hint {
            Some(true) => (1, String::new()),
            Some(false) => {
                if trimmed.is_empty() {
                    (1, String::new())
                } else {
                    (0, trimmed.to_string())
                }
            }
            None => {
                let provider_default = conn
                    .query_row(
                        "SELECT default_model FROM providers WHERE id=?1",
                        params![provider_id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                    .ok()
                    .flatten();
                let matches_default = provider_default
                    .as_deref()
                    .is_some_and(|d| d.trim() == trimmed);
                if trimmed.is_empty() || provider_id == "auto" || matches_default {
                    (1, String::new())
                } else {
                    (0, trimmed.to_string())
                }
            }
        }
    }

    fn insert_agent(
        &self,
        input: CreateAgentInput,
        workspaces: &WorkspaceManager,
        first: Option<&str>,
    ) -> NubiResult<AgentProfile> {
        if input.name.trim().is_empty() {
            return Err(NubiError::Validation("Agent name is required".into()));
        }
        let id = format!("agent-{}", &Uuid::new_v4().to_string()[..8]);
        let now = Utc::now().to_rfc3339();
        let tools_json = serde_json::to_string(&input.allowed_tools)?;
        let accessory = avatar_choice(&input.avatar_accessory, "none");
        let eyes = avatar_choice(&input.avatar_eyes, "round");

        {
            let conn = self.conn.lock().unwrap();
            let tx = conn.unchecked_transaction()?;
            if first.is_some() && tx.query_row("SELECT EXISTS(SELECT 1 FROM agents)", [], |r| r.get::<_, bool>(0))? {
                return Err(NubiError::Validation("Setup already completed".into()));
            }
            let (inherit_flag, stored_model) = Self::resolve_agent_model_storage(
                &tx,
                &input.provider_id,
                &input.model,
                input.inherit_provider_model,
            );
            let ws = workspaces.provision_agent_workspace(&id, input.name.trim())?;
            tx.execute(
                "INSERT INTO agents
                 (id, name, role, personality, avatar_variant, accent_color, mood, provider_id, model, inherit_provider_model, workspace_path, autonomy_level, allowed_tools_json, status, avatar_accessory, avatar_eyes, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'happy', ?7, ?8, ?9, ?10, ?11, ?12, 'idle', ?13, ?14, ?15, ?15)",
                params![
                    id,
                    input.name.trim(),
                    input.role.trim(),
                    input.personality.trim(),
                    input.avatar_variant,
                    input.accent_color,
                    input.provider_id,
                    stored_model,
                    inherit_flag,
                    ws.to_string_lossy().to_string(),
                    input.autonomy_level,
                    tools_json,
                    accessory,
                    eyes,
                    now
                ],
            )?;
            if let Some(nickname) = first {
                let room = format!("room-{}", Uuid::new_v4());
                tx.execute(
                    "INSERT INTO rooms (id,title,kind,goal,agent_ids_json,created_at,updated_at)
                     VALUES (?1,?2,'direct','',?3,?4,?4)",
                    params![room, input.name.trim(), serde_json::to_string(&[&id])?, now],
                )?;
                tx.execute("INSERT OR REPLACE INTO app_settings (key,value) VALUES ('personal_room',?1)", [&room])?;
                let off: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM app_settings WHERE key='memory_off' AND value='true')",
                    [], |r| r.get(0),
                )?;
                if !nickname.is_empty() && !off {
                    Self::upsert_profile(&tx, "auto.profile.name", &format!("Nome do usuário: {nickname}."), &now)?;
                }
            }
            tx.commit()?;
        }
        self.record_audit(
            "user",
            "agent.create",
            &id,
            &format!("Created custom agent '{}'", input.name),
            "info",
        )?;
        self.get_agent(&id)
    }

    pub fn update_agent(&self, id: &str, input: CreateAgentInput) -> NubiResult<AgentProfile> {
        if input.name.trim().is_empty() {
            return Err(NubiError::Validation("Agent name is required".into()));
        }
        let now = Utc::now().to_rfc3339();
        let tools_json = serde_json::to_string(&input.allowed_tools)?;
        let accessory = avatar_choice(&input.avatar_accessory, "none");
        let eyes = avatar_choice(&input.avatar_eyes, "round");
        {
            let conn = self.conn.lock().unwrap();
            let (inherit_flag, stored_model) = Self::resolve_agent_model_storage(
                &conn,
                &input.provider_id,
                &input.model,
                input.inherit_provider_model,
            );
            conn.execute(
                "UPDATE agents SET name=?2, role=?3, personality=?4, avatar_variant=?5, accent_color=?6,
                 provider_id=?7, model=?8, inherit_provider_model=?9, autonomy_level=?10, allowed_tools_json=?11, avatar_accessory=?12,
                 avatar_eyes=?13, updated_at=?14
                 WHERE id=?1",
                params![
                    id,
                    input.name.trim(),
                    input.role.trim(),
                    input.personality.trim(),
                    input.avatar_variant,
                    input.accent_color,
                    input.provider_id,
                    stored_model,
                    inherit_flag,
                    input.autonomy_level,
                    tools_json,
                    accessory,
                    eyes,
                    now
                ],
            )?;
        }
        self.get_agent(id)
    }

    pub fn set_agent_status(&self, id: &str, status: &str, mood: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE agents SET status=?2, mood=?3, updated_at=?4 WHERE id=?1",
            params![id, status, mood, Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn delete_agent(&self, id: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM agents WHERE id=?1", params![id])?;
        Ok(())
    }

    // --- Providers ---
    pub fn list_providers<F>(&self, has_secret_fn: F) -> NubiResult<Vec<ProviderConfig>>
    where
        F: Fn(&str) -> bool,
    {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, display_name, category, auth_mode, base_url, binary_command, default_model,
                    enabled, official_docs_url, last_status, last_checked_at, idle_timeout_secs
             FROM providers ORDER BY category ASC, display_name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            Ok(ProviderConfig {
                has_secret: has_secret_fn(&format!("provider:{id}")),
                id,
                display_name: row.get(1)?,
                category: row.get(2)?,
                auth_mode: row.get(3)?,
                base_url: row.get(4)?,
                binary_command: row.get(5)?,
                default_model: row.get(6)?,
                enabled: row.get::<_, i64>(7)? != 0,
                official_docs_url: row.get(8)?,
                last_status: row.get(9)?,
                last_checked_at: row.get(10)?,
                idle_timeout_secs: row.get::<_, i64>(11)?.clamp(15, 3600),
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn get_provider<F>(&self, id: &str, has_secret_fn: F) -> NubiResult<ProviderConfig>
    where
        F: Fn(&str) -> bool,
    {
        self.list_providers(has_secret_fn)?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| NubiError::NotFound(format!("Provider not found: {id}")))
    }

    pub fn update_provider(&self, input: &UpdateProviderInput) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        let prev: Option<(String, String, String, String, i64, String)> = conn
            .query_row(
                "SELECT auth_mode, base_url, binary_command, default_model, enabled, last_status
                 FROM providers WHERE id=?1",
                params![input.id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .optional()?;
        let new_status = if let Some((auth_mode, base_url, binary_command, default_model, _enabled, last_status)) = prev {
            let secret_changed = input.api_secret.as_deref().is_some_and(|s| !s.trim().is_empty());
            let endpoint_changed = auth_mode != input.auth_mode
                || base_url.trim() != input.base_url.trim()
                || binary_command.trim() != input.binary_command.trim()
                || secret_changed
                || !input.enabled;
            let model_changed = default_model.trim() != input.default_model.trim();
            if endpoint_changed {
                "unverified".to_string()
            } else if model_changed
                && matches!(last_status.as_str(), "billing_required" | "blocked" | "error")
            {
                "unverified".to_string()
            } else {
                last_status
            }
        } else {
            "unverified".to_string()
        };
        if let Some(idle_timeout) = input.idle_timeout_secs {
            conn.execute(
                "UPDATE providers SET idle_timeout_secs=?2 WHERE id=?1",
                params![input.id, idle_timeout.clamp(15, 3600)],
            )?;
        }
        conn.execute(
            "UPDATE providers SET auth_mode=?2, base_url=?3, binary_command=?4, default_model=?5, enabled=?6, last_status=?7
             WHERE id=?1",
            params![
                input.id,
                input.auth_mode,
                input.base_url.trim(),
                input.binary_command.trim(),
                input.default_model.trim(),
                if input.enabled { 1 } else { 0 },
                new_status
            ],
        )?;
        Ok(())
    }

    pub fn update_provider_health(&self, id: &str, status: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE providers SET last_status=?2, last_checked_at=?3 WHERE id=?1",
            params![id, status, Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    // --- Rooms & Messages ---
    pub fn list_rooms(&self) -> NubiResult<Vec<ChatRoom>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, title, kind, goal, agent_ids_json, created_at, updated_at
             FROM rooms ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let ids_raw: String = row.get(4)?;
            Ok(ChatRoom {
                id: row.get(0)?,
                title: row.get(1)?,
                kind: row.get(2)?,
                goal: row.get(3)?,
                agent_ids: serde_json::from_str(&ids_raw).unwrap_or_default(),
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn get_room(&self, room_id: &str) -> NubiResult<ChatRoom> {
        self.list_rooms()?
            .into_iter()
            .find(|r| r.id == room_id)
            .ok_or_else(|| NubiError::NotFound(format!("Room not found: {room_id}")))
    }

    pub fn create_room(&self, input: CreateRoomInput) -> NubiResult<ChatRoom> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err(NubiError::Validation("Room title is required".into()));
        }
        let mut agent_ids: Vec<String> = Vec::new();
        for raw_id in input.agent_ids {
            let trimmed = raw_id.trim();
            if !trimmed.is_empty() && !agent_ids.iter().any(|existing| existing == trimmed) {
                agent_ids.push(trimmed.to_string());
            }
        }
        if agent_ids.is_empty() {
            return Err(NubiError::Validation(
                "Select at least one agent for the conversation".into(),
            ));
        }
        let kind = match input.kind.trim() {
            "direct" => "direct",
            "team" | "group" => "team",
            "" if agent_ids.len() <= 1 => "direct",
            "" => "team",
            other => {
                return Err(NubiError::Validation(format!(
                    "Invalid room kind: {other}"
                )))
            }
        };
        let id = format!("room-{}", &Uuid::new_v4().to_string()[..8]);
        let now = Utc::now().to_rfc3339();
        let ids_json = serde_json::to_string(&agent_ids)?;
        {
            let conn = self.conn.lock().unwrap();
            for aid in &agent_ids {
                let exists: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM agents WHERE id=?1",
                    params![aid],
                    |r| r.get(0),
                )?;
                if exists == 0 {
                    return Err(NubiError::NotFound(format!("Agent not found: {aid}")));
                }
            }
            conn.execute(
                "INSERT INTO rooms (id, title, kind, goal, agent_ids_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![id, title, kind, input.goal.trim(), ids_json, now],
            )?;
        }
        self.get_room(&id)
    }

    pub fn delete_room(&self, room_id: &str) -> NubiResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let exists: i64 = conn.query_row(
            "SELECT COUNT(*) FROM rooms WHERE id=?1",
            params![room_id],
            |r| r.get(0),
        )?;
        if exists == 0 {
            return Err(NubiError::NotFound(format!("Room not found: {room_id}")));
        }
        let personal_id: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key='personal_room'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        if personal_id.as_deref() == Some(room_id) {
            return Err(NubiError::Validation(
                "Cannot delete the primary personal sanctuary room".into(),
            ));
        }
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM goal_runs WHERE room=?1", params![room_id])?;
        tx.execute(
            "DELETE FROM permission_requests WHERE room_id=?1",
            params![room_id],
        )?;
        tx.execute("DELETE FROM tasks WHERE room_id=?1", params![room_id])?;
        tx.execute("DELETE FROM messages WHERE room_id=?1", params![room_id])?;
        tx.execute(
            "DELETE FROM app_settings WHERE key LIKE ?1",
            params![format!("browser_activity:room:{room_id}:%")],
        )?;
        tx.execute("DELETE FROM rooms WHERE id=?1", params![room_id])?;
        tx.commit()?;
        Ok(())
    }

    pub fn list_messages(&self, room_id: &str) -> NubiResult<Vec<RoomMessage>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, room_id, sender_kind, sender_id, sender_name, content, metadata_json,
                    prompt_tokens, completion_tokens, created_at
             FROM messages WHERE room_id=?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![room_id], |row| {
            Ok(RoomMessage {
                id: row.get(0)?,
                room_id: row.get(1)?,
                sender_kind: row.get(2)?,
                sender_id: row.get(3)?,
                sender_name: row.get(4)?,
                content: row.get(5)?,
                metadata_json: row.get(6)?,
                prompt_tokens: row.get(7)?,
                completion_tokens: row.get(8)?,
                created_at: row.get(9)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn query_conversation_context(
        &self,
        search_query: &str,
        current_room_id: Option<&str>,
        limit: usize,
    ) -> NubiResult<Vec<ConversationContext>> {
        let tokens = crate::memory::fts_meaningful_tokens(search_query);
        if tokens.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let query = tokens.join(" OR ");
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT r.title, m.sender_kind, m.sender_name, m.content, m.created_at
             FROM messages_fts f
             JOIN messages m ON m.id = f.message_id
             JOIN rooms r ON r.id = m.room_id
             WHERE messages_fts MATCH ?1
               AND (?2 IS NULL OR m.room_id != ?2)
               AND m.sender_kind IN ('user', 'agent')
             ORDER BY rank ASC, m.created_at DESC
             LIMIT ?3",
        )?;
        let rows = stmt.query_map(
            params![query, current_room_id, (limit.min(12) * 3) as i64],
            |row| {
                Ok(ConversationContext {
                    room_title: row.get(0)?,
                    sender_kind: row.get(1)?,
                    sender_name: row.get(2)?,
                    content: row.get(3)?,
                    created_at: row.get(4)?,
                })
            },
        )?;
        let results = rows
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter(|context| reject_secret(&context.content).is_ok())
            .take(limit.min(12))
            .collect();
        Ok(results)
    }

    pub fn append_message(
        &self,
        room_id: &str,
        sender_kind: &str,
        sender_id: Option<&str>,
        sender_name: &str,
        content: &str,
        metadata_json: &str,
        prompt_tokens: i64,
        completion_tokens: i64,
    ) -> NubiResult<RoomMessage> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO messages (id, room_id, sender_kind, sender_id, sender_name, content, metadata_json, prompt_tokens, completion_tokens, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    id,
                    room_id,
                    sender_kind,
                    sender_id,
                    sender_name,
                    content,
                    metadata_json,
                    prompt_tokens,
                    completion_tokens,
                    now
                ],
            )?;
            conn.execute(
                "UPDATE rooms SET updated_at=?2 WHERE id=?1",
                params![room_id, now],
            )?;
        }
        Ok(RoomMessage {
            id,
            room_id: room_id.to_string(),
            sender_kind: sender_kind.to_string(),
            sender_id: sender_id.map(ToString::to_string),
            sender_name: sender_name.to_string(),
            content: content.to_string(),
            metadata_json: metadata_json.to_string(),
            prompt_tokens,
            completion_tokens,
            created_at: now,
        })
    }

    // --- Persistent & Contextual Memory (FTS5) ---
    pub fn store_memory(
        &self,
        agent_id: Option<&str>,
        category: &str,
        content: &str,
        tags: Vec<String>,
        importance: i32,
    ) -> NubiResult<MemoryEntry> {
        validate_memory_input(category, &tags)?;
        reject_secret(content)?;
        if content.trim().is_empty() {
            return Err(NubiError::Validation("Memory content cannot be empty".into()));
        }
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let tags_json = serde_json::to_string(&tags)?;
        let tags_flat = tags.join(" ");
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO memories (id, agent_id, category, content, tags_json, importance, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, agent_id, category, content.trim(), tags_json, importance, now],
            )?;
            conn.execute(
                "INSERT INTO memories_fts (memory_id, content, tags) VALUES (?1, ?2, ?3)",
                params![id, content.trim(), tags_flat],
            )?;
        }
        Ok(MemoryEntry {
            id,
            agent_id: agent_id.map(ToString::to_string),
            category: category.to_string(),
            content: content.trim().to_string(),
            tags,
            importance,
            created_at: now,
            store: "legacy".into(),
            source: Some("explicit".into()),
            memory_type: None,
        })
    }

    pub fn upsert_automatic_memory(
        &self,
        category: &str,
        content: &str,
    ) -> NubiResult<MemoryEntry> {
        reject_secret(content)?;
        if !category.starts_with("auto.")
            || category.len() > 80
            || content.trim().is_empty()
            || content.len() > 240
        {
            return Err(NubiError::Validation(
                "Invalid automatic memory".into(),
            ));
        }
        let now = Utc::now().to_rfc3339();
        let content = content.trim();
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;
        let id = Self::upsert_profile(&tx, category, content, &now)?;
        tx.commit()?;
        Ok(MemoryEntry {
            id,
            agent_id: None,
            category: category.to_string(),
            content: content.to_string(),
            tags: vec!["automatic".into()],
            importance: 5,
            created_at: now,
            store: "legacy".into(),
            source: Some("automatic".into()),
            memory_type: None,
        })
    }

    fn upsert_profile(tx: &Connection, category: &str, content: &str, now: &str) -> NubiResult<String> {
        let tags = ["automatic"];
        let tags_json = serde_json::to_string(&tags)?;
        let existing = tx
            .query_row(
                "SELECT id FROM memories WHERE agent_id IS NULL AND category=?1 LIMIT 1",
                [category],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        let id = if let Some(id) = existing {
            tx.execute(
                "UPDATE memories SET content=?2, tags_json=?3, importance=5, created_at=?4 WHERE id=?1",
                params![id, content, tags_json, now],
            )?;
            tx.execute(
                "UPDATE memories_fts SET content=?2, tags=?3 WHERE memory_id=?1",
                params![id, content, tags.join(" ")],
            )?;
            id
        } else {
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO memories (id, agent_id, category, content, tags_json, importance, created_at)
                 VALUES (?1, NULL, ?2, ?3, ?4, 5, ?5)",
                params![id, category, content, tags_json, now],
            )?;
            tx.execute(
                "INSERT INTO memories_fts (memory_id, content, tags) VALUES (?1, ?2, ?3)",
                params![id, content, tags.join(" ")],
            )?;
            id
        };
        Ok(id)
    }

    pub fn profile_preferences(&self) -> NubiResult<Vec<(String, String)>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT category, content FROM memories WHERE agent_id IS NULL
             AND category LIKE 'auto.%'
             ORDER BY created_at DESC LIMIT 10",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn query_memories(
        &self,
        agent_id: Option<&str>,
        search_query: Option<&str>,
        limit: usize,
    ) -> NubiResult<Vec<MemoryEntry>> {
        let conn = self.conn.lock().unwrap();
        if let Some(q) = search_query.map(str::trim).filter(|s| !s.is_empty()) {
            // Sanitize query into meaningful FTS5 prefix tokens (drop PT-BR/EN stopwords).
            let tokens = crate::memory::fts_meaningful_tokens(q);

            if !tokens.is_empty() {
                let fts_expr = tokens.join(" OR ");
                let mut stmt = conn.prepare(
                    "SELECT m.id, m.agent_id, m.category, m.content, m.tags_json, m.importance, m.created_at
                     FROM memories_fts f
                     JOIN memories m ON m.id = f.memory_id
                     WHERE memories_fts MATCH ?1
                       AND (?2 IS NULL OR m.agent_id IS NULL OR m.agent_id = ?2)
                     ORDER BY rank ASC, m.importance DESC
                     LIMIT ?3",
                )?;
                let rows = stmt.query_map(params![fts_expr, agent_id, limit as i64], |row| {
                    let tags_raw: String = row.get(4)?;
            Ok(MemoryEntry {
                id: row.get(0)?,
                agent_id: row.get(1)?,
                category: row.get(2)?,
                content: row.get(3)?,
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                importance: row.get(5)?,
                created_at: row.get(6)?,
                store: "legacy".into(),
                source: None,
                memory_type: None,
            })
                })?;
                let results = rows.collect::<Result<Vec<_>, _>>()?;
                return Ok(results);
            }
            return Ok(Vec::new());
        }

        let mut stmt = conn.prepare(
            "SELECT id, agent_id, category, content, tags_json, importance, created_at
             FROM memories
             WHERE (?1 IS NULL OR agent_id IS NULL OR agent_id = ?1)
             ORDER BY importance DESC, created_at DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![agent_id, limit as i64], |row| {
            let tags_raw: String = row.get(4)?;
            Ok(MemoryEntry {
                id: row.get(0)?,
                agent_id: row.get(1)?,
                category: row.get(2)?,
                content: row.get(3)?,
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                importance: row.get(5)?,
                created_at: row.get(6)?,
                store: "legacy".into(),
                source: None,
                memory_type: None,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn edit_memory(&self,id:&str,content:&str)->NubiResult<()> {
        reject_secret(content)?;
        if content.trim().is_empty(){return Err(NubiError::Validation("Empty memory".into()))}
        let mut conn=self.conn.lock().unwrap();
        let tx=conn.transaction()?;
        let category: String = tx.query_row("SELECT category FROM memories WHERE id=?1", [id], |r| r.get(0))
            .optional()?.ok_or_else(|| NubiError::NotFound("Memory".into()))?;
        validate_memory_input(&category, &[])?;
        tx.execute("UPDATE memories SET content=?2 WHERE id=?1",params![id,content])?;
        tx.execute("UPDATE memories_fts SET content=?2 WHERE memory_id=?1",params![id,content])?;
        tx.commit()?;
        Ok(())
    }
    pub fn delete_memory(&self, id: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM memories WHERE id=?1", params![id])?;
        conn.execute("DELETE FROM memories_fts WHERE memory_id=?1", params![id])?;
        Ok(())
    }

    pub fn save_identity_blob(&self, table: &str, key: &str, value: &str) -> NubiResult<()> {
        if table != "soul_profile" && table != "heartbeat_profile" {
            return Err(NubiError::Validation("Unknown identity table".into()));
        }
        let conn = self.conn.lock().unwrap();
        conn.execute(
            &format!("INSERT INTO {table} (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value"),
            params![key, value],
        )?;
        Ok(())
    }

    pub fn load_identity_blob(&self, table: &str, key: &str) -> NubiResult<Option<String>> {
        if table != "soul_profile" && table != "heartbeat_profile" {
            return Err(NubiError::Validation("Unknown identity table".into()));
        }
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            &format!("SELECT value FROM {table} WHERE key=?1"),
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn create_skill_proposal(
        &self,
        name: &str,
        description: &str,
        instructions: &str,
        tags: Vec<String>,
        agent_id: Option<&str>,
    ) -> NubiResult<SkillProposal> {
        reject_secret(name)?;
        reject_secret(description)?;
        reject_secret(instructions)?;
        if name.trim().is_empty() || instructions.trim().is_empty() {
            return Err(NubiError::Validation("Skill proposal needs a name and instructions".into()));
        }
        if instructions.len() > 8000 {
            return Err(NubiError::Validation("Skill instructions are too long".into()));
        }
        let proposal = SkillProposal {
            id: format!("skill-proposal-{}", &Uuid::new_v4().to_string()[..8]),
            name: name.trim().to_string(),
            description: description.trim().to_string(),
            instructions: instructions.trim().to_string(),
            tags,
            agent_id: agent_id.map(ToString::to_string),
            status: "pending".into(),
            created_at: Utc::now().to_rfc3339(),
        };
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO pending_skill_proposals (id, name, description, instructions, tags_json, agent_id, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                proposal.id,
                proposal.name,
                proposal.description,
                proposal.instructions,
                serde_json::to_string(&proposal.tags)?,
                proposal.agent_id,
                proposal.status,
                proposal.created_at
            ],
        )?;
        Ok(proposal)
    }

    pub fn list_pending_skill_proposals(&self) -> NubiResult<Vec<SkillProposal>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, description, instructions, tags_json, agent_id, status, created_at
             FROM pending_skill_proposals WHERE status='pending' ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let tags_raw: String = row.get(4)?;
            Ok(SkillProposal {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                instructions: row.get(3)?,
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                agent_id: row.get(5)?,
                status: row.get(6)?,
                created_at: row.get(7)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn resolve_skill_proposal(&self, id: &str, accept: bool) -> NubiResult<Option<SkillEntry>> {
        let proposal = {
            let conn = self.conn.lock().unwrap();
            conn.query_row(
                "SELECT id, name, description, instructions, tags_json, agent_id, status, created_at
                 FROM pending_skill_proposals WHERE id=?1 AND status='pending'",
                params![id],
                |row| {
                    let tags_raw: String = row.get(4)?;
                    Ok(SkillProposal {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        description: row.get(2)?,
                        instructions: row.get(3)?,
                        tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                        agent_id: row.get(5)?,
                        status: row.get(6)?,
                        created_at: row.get(7)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| NubiError::NotFound("Skill proposal".into()))?
        };
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "UPDATE pending_skill_proposals SET status=?2 WHERE id=?1",
                params![id, if accept { "accepted" } else { "rejected" }],
            )?;
        }
        if accept {
            Ok(Some(self.create_custom_skill(
                &proposal.name,
                &proposal.description,
                &proposal.instructions,
                proposal.tags,
            )?))
        } else {
            Ok(None)
        }
    }

    // --- Tasks & Parallel Delegation ---
    pub fn create_task(
        &self,
        parent_task_id: Option<&str>,
        room_id: Option<&str>,
        agent_id: &str,
        agent_name: &str,
        title: &str,
        instructions: &str,
        parallel_group: Option<&str>,
    ) -> NubiResult<AgentTask> {
        let id = format!("task-{}", &Uuid::new_v4().to_string()[..8]);
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO tasks (id, parent_task_id, room_id, assigned_agent_id, assigned_agent_name, title, instructions, status, parallel_group, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'queued', ?8, ?9)",
                params![id, parent_task_id, room_id, agent_id, agent_name, title, instructions, parallel_group, now],
            )?;
        }
        Ok(AgentTask {
            id,
            parent_task_id: parent_task_id.map(ToString::to_string),
            room_id: room_id.map(ToString::to_string),
            assigned_agent_id: agent_id.to_string(),
            assigned_agent_name: agent_name.to_string(),
            title: title.to_string(),
            instructions: instructions.to_string(),
            status: "queued".into(),
            output: None,
            parallel_group: parallel_group.map(ToString::to_string),
            created_at: now,
            finished_at: None,
        })
    }

    pub fn update_task_state(
        &self,
        task_id: &str,
        status: &str,
        output: Option<&str>,
    ) -> NubiResult<()> {
        let finished_at = if status == "completed" || status == "failed" {
            Some(Utc::now().to_rfc3339())
        } else {
            None
        };
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE tasks SET status=?2, output=COALESCE(?3, output), finished_at=COALESCE(?4, finished_at)
             WHERE id=?1",
            params![task_id, status, output, finished_at],
        )?;
        Ok(())
    }

    pub fn list_tasks(&self) -> NubiResult<Vec<AgentTask>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, parent_task_id, room_id, assigned_agent_id, assigned_agent_name, title, instructions,
                    status, output, parallel_group, created_at, finished_at
             FROM tasks ORDER BY created_at DESC LIMIT 200",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(AgentTask {
                id: row.get(0)?,
                parent_task_id: row.get(1)?,
                room_id: row.get(2)?,
                assigned_agent_id: row.get(3)?,
                assigned_agent_name: row.get(4)?,
                title: row.get(5)?,
                instructions: row.get(6)?,
                status: row.get(7)?,
                output: row.get(8)?,
                parallel_group: row.get(9)?,
                created_at: row.get(10)?,
                finished_at: row.get(11)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    // --- MCP Servers, Skills & Plugins ---
    pub fn list_mcp_servers(&self) -> NubiResult<Vec<McpServerConfig>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, transport, command_or_url, args_json, enabled, discovered_tools_json, last_status
             FROM mcp_servers ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let args_raw: String = row.get(4)?;
            Ok(McpServerConfig {
                id: row.get(0)?,
                name: row.get(1)?,
                transport: row.get(2)?,
                command_or_url: row.get(3)?,
                args: serde_json::from_str(&args_raw).unwrap_or_default(),
                enabled: row.get::<_, i64>(5)? != 0,
                discovered_tools_json: row.get(6)?,
                last_status: row.get(7)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn upsert_mcp_server(
        &self,
        name: &str,
        transport: &str,
        command_or_url: &str,
        args: Vec<String>,
    ) -> NubiResult<McpServerConfig> {
        let id = format!("mcp-{}", &Uuid::new_v4().to_string()[..8]);
        let args_json = serde_json::to_string(&args)?;
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO mcp_servers (id, name, transport, command_or_url, args_json, enabled, discovered_tools_json, last_status)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, '[]', 'configured')",
                params![id, name.trim(), transport, command_or_url.trim(), args_json],
            )?;
        }
        Ok(McpServerConfig {
            id,
            name: name.trim().to_string(),
            transport: transport.to_string(),
            command_or_url: command_or_url.trim().to_string(),
            args,
            enabled: true,
            discovered_tools_json: "[]".into(),
            last_status: "configured".into(),
        })
    }

    pub fn update_mcp_tools(&self, id: &str, tools_json: &str, status: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE mcp_servers SET discovered_tools_json=?2, last_status=?3 WHERE id=?1",
            params![id, tools_json, status],
        )?;
        Ok(())
    }

    pub fn delete_mcp_server(&self, id: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM mcp_servers WHERE id=?1", params![id])?;
        Ok(())
    }

    pub fn list_skills(&self) -> NubiResult<Vec<SkillEntry>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, slug, name, description, instructions, tags_json, installed, enabled, source
             FROM skills ORDER BY installed DESC, name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let tags_raw: String = row.get(5)?;
            Ok(SkillEntry {
                id: row.get(0)?,
                slug: row.get(1)?,
                name: row.get(2)?,
                description: row.get(3)?,
                instructions: row.get(4)?,
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                installed: row.get::<_, i64>(6)? != 0,
                enabled: row.get::<_, i64>(7)? != 0,
                source: row.get(8)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn toggle_skill_install(&self, id: &str, installed: bool) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE skills SET installed=?2 WHERE id=?1",
            params![id, if installed { 1 } else { 0 }],
        )?;
        Ok(())
    }

    pub fn create_custom_skill(
        &self,
        name: &str,
        description: &str,
        instructions: &str,
        tags: Vec<String>,
    ) -> NubiResult<SkillEntry> {
        let id = format!("skill-{}", &Uuid::new_v4().to_string()[..8]);
        let slug = name
            .to_lowercase()
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { '-' })
            .collect::<String>();
        let tags_json = serde_json::to_string(&tags)?;
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO skills (id, slug, name, description, instructions, tags_json, installed, enabled, source)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 1, 'local-custom')",
                params![id, slug, name.trim(), description.trim(), instructions.trim(), tags_json],
            )?;
        }
        Ok(SkillEntry {
            id,
            slug,
            name: name.trim().to_string(),
            description: description.trim().to_string(),
            instructions: instructions.trim().to_string(),
            tags,
            installed: true,
            enabled: true,
            source: "local-custom".into(),
        })
    }

    pub fn list_plugins(&self) -> NubiResult<Vec<PluginEntry>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, version, description, author, hook_event, entrypoint_command, permissions_json, enabled
             FROM plugins ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let perms_raw: String = row.get(7)?;
            Ok(PluginEntry {
                id: row.get(0)?,
                name: row.get(1)?,
                version: row.get(2)?,
                description: row.get(3)?,
                author: row.get(4)?,
                hook_event: row.get(5)?,
                entrypoint_command: row.get(6)?,
                permissions: serde_json::from_str(&perms_raw).unwrap_or_default(),
                enabled: row.get::<_, i64>(8)? != 0,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn register_plugin(
        &self,
        name: &str,
        version: &str,
        description: &str,
        author: &str,
        hook_event: &str,
        entrypoint_command: &str,
        permissions: Vec<String>,
    ) -> NubiResult<PluginEntry> {
        let id = format!("plugin-{}", &Uuid::new_v4().to_string()[..8]);
        let perms_json = serde_json::to_string(&permissions)?;
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO plugins (id, name, version, description, author, hook_event, entrypoint_command, permissions_json, enabled)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1)",
                params![id, name, version, description, author, hook_event, entrypoint_command, perms_json],
            )?;
        }
        self.record_audit(
            "user",
            "plugin.install",
            &id,
            &format!("Installed plugin '{name}' v{version}"),
            "info",
        )?;
        Ok(PluginEntry {
            id,
            name: name.into(),
            version: version.into(),
            description: description.into(),
            author: author.into(),
            hook_event: hook_event.into(),
            entrypoint_command: entrypoint_command.into(),
            permissions,
            enabled: true,
        })
    }

    pub fn toggle_plugin(&self, id: &str, enabled: bool) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE plugins SET enabled=?2 WHERE id=?1",
            params![id, if enabled { 1 } else { 0 }],
        )?;
        Ok(())
    }

    pub fn delete_plugin(&self, id: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM plugins WHERE id=?1", params![id])?;
        Ok(())
    }

    pub fn weekly_activity(&self,agent:&str,pt:bool)->NubiResult<String>{
        let conn=self.conn.lock().unwrap();
        let (total,completed,failed):(i64,i64,i64)=conn.query_row(
            "SELECT COUNT(*),COUNT(CASE WHEN status='completed' THEN 1 END),COUNT(CASE WHEN status='failed' THEN 1 END) FROM tasks WHERE assigned_agent_id=?1 AND datetime(created_at)>=datetime('now','-7 days')",
            params![agent],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        Ok(if pt {format!("7 dias · {total} tarefas do agente · {completed} concluídas · {failed} com falha")}
        else{format!("7 days · {total} agent tasks · {completed} completed · {failed} failed")})
    }

    // --- Schedules ---
    pub fn list_schedules(&self) -> NubiResult<Vec<ScheduledJob>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, cron_expr, interval_seconds, agent_id, room_id, prompt, proactive, enabled, last_run_at, last_result
             FROM schedules ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ScheduledJob {
                id: row.get(0)?,
                name: row.get(1)?,
                cron_expr: row.get(2)?,
                interval_seconds: row.get(3)?,
                agent_id: row.get(4)?,
                room_id: row.get(5)?,
                prompt: row.get(6)?,
                proactive: row.get::<_, i64>(7)? != 0,
                enabled: row.get::<_, i64>(8)? != 0,
                last_run_at: row.get(9)?,
                last_result: row.get(10)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn create_schedule(
        &self,
        name: &str,
        cron_expr: &str,
        interval_seconds: i64,
        agent_id: &str,
        room_id: Option<&str>,
        prompt: &str,
        proactive: bool,
    ) -> NubiResult<ScheduledJob> {
        let id = format!("sched-{}", &Uuid::new_v4().to_string()[..8]);
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO schedules (id, name, cron_expr, interval_seconds, agent_id, room_id, prompt, proactive, enabled)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1)",
                params![
                    id,
                    name.trim(),
                    cron_expr.trim(),
                    interval_seconds.max(15),
                    agent_id,
                    room_id,
                    prompt.trim(),
                    if proactive { 1 } else { 0 }
                ],
            )?;
        }
        self.set_setting(&format!("schedule-start:{id}"),&Utc::now().timestamp().to_string())?;
        Ok(ScheduledJob {
            id,
            name: name.trim().into(),
            cron_expr: cron_expr.trim().into(),
            interval_seconds: interval_seconds.max(15),
            agent_id: agent_id.into(),
            room_id: room_id.map(ToString::to_string),
            prompt: prompt.trim().into(),
            proactive,
            enabled: true,
            last_run_at: None,
            last_result: None,
        })
    }

    pub fn mark_schedule_ran(&self, id: &str, result: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE schedules SET last_run_at=?2, last_result=?3 WHERE id=?1",
            params![id, Utc::now().to_rfc3339(), result],
        )?;
        Ok(())
    }

    pub fn toggle_schedule(&self, id: &str, enabled: bool) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE schedules SET enabled=?2 WHERE id=?1",
            params![id, if enabled { 1 } else { 0 }],
        )?;
        Ok(())
    }

    pub fn delete_schedule(&self, id: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM schedules WHERE id=?1", params![id])?;
        Ok(())
    }

    // --- Permissions, Tokens, Notifications & Audit ---
    pub fn create_permission_request(
        &self,
        agent_id: &str,
        agent_name: &str,
        scope: &str,
        target: &str,
        reason: &str,
    ) -> NubiResult<PermissionRequest> {
        self.create_permission_request_scoped(agent_id, agent_name, scope, target, reason, None, None)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_permission_request_scoped(
        &self,
        agent_id: &str,
        agent_name: &str,
        scope: &str,
        target: &str,
        reason: &str,
        room_id: Option<&str>,
        goal_id: Option<&str>,
    ) -> NubiResult<PermissionRequest> {
        let id = format!("perm-{}", &Uuid::new_v4().to_string()[..8]);
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO permission_requests (id, agent_id, agent_name, room_id, goal_id, scope, target, reason, status, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', ?9)",
                params![id, agent_id, agent_name, room_id, goal_id, scope, target, reason, now],
            )?;
        }
        self.push_notification(
            &format!("Permission requested by {agent_name}"),
            &format!("Scope: {scope} on {target}"),
            "permission",
        )?;
        Ok(PermissionRequest {
            id,
            agent_id: agent_id.into(),
            agent_name: agent_name.into(),
            room_id: room_id.map(ToString::to_string),
            goal_id: goal_id.map(ToString::to_string),
            scope: scope.into(),
            target: target.into(),
            reason: reason.into(),
            status: "pending".into(),
            created_at: now,
            resolved_at: None,
        })
    }

    pub fn resolve_pending_permissions_for_goal(
        &self,
        goal_id: &str,
        new_status: &str,
    ) -> NubiResult<usize> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        let changed = conn.execute(
            "UPDATE permission_requests SET status=?2, resolved_at=?3
             WHERE goal_id=?1 AND status='pending'",
            params![goal_id, new_status, now],
        )?;
        Ok(changed)
    }

    pub fn approval_state(&self, id: &str) -> NubiResult<String> {
        Ok(self.conn.lock().unwrap().query_row("SELECT status FROM permission_requests WHERE id=?1", [id], |r| r.get(0))?)
    }

    pub fn resolve_permission(&self, id: &str, approved: bool) -> NubiResult<PermissionRequest> {
        let status = if approved { "approved" } else { "denied" };
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "UPDATE permission_requests SET status=?2, resolved_at=?3 WHERE id=?1 AND status='pending'",
                params![id, status, now],
            )?;
        }
        self.record_audit(
            "user",
            &format!("permission.{status}"),
            id,
            &format!("User {status} permission request {id}"),
            "security",
        )?;
        self.list_permission_requests()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| NubiError::NotFound("Permission request not found".into()))
    }

    pub fn is_scope_approved_for_agent(&self, agent_id: &str, scope: &str, target: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM permission_requests
                 WHERE agent_id=?1 AND scope=?2 AND (target=?3 OR target='*') AND status='approved'",
                params![agent_id, scope, target],
                |r| r.get(0),
            )
            .unwrap_or(0);
        count > 0
    }

    pub fn list_permission_requests(&self) -> NubiResult<Vec<PermissionRequest>> {
        self.list_permission_requests_scoped(None, None, None)
    }

    pub fn list_permission_requests_scoped(
        &self,
        room_id: Option<&str>,
        agent_id: Option<&str>,
        goal_id: Option<&str>,
    ) -> NubiResult<Vec<PermissionRequest>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, agent_id, agent_name, room_id, goal_id, scope, target, reason, status, created_at, resolved_at
             FROM permission_requests
             WHERE (?1 IS NULL OR room_id = ?1)
               AND (?2 IS NULL OR agent_id = ?2)
               AND (?3 IS NULL OR goal_id = ?3)
             ORDER BY created_at DESC LIMIT 100",
        )?;
        let rows = stmt.query_map(params![room_id, agent_id, goal_id], |row| {
            Ok(PermissionRequest {
                id: row.get(0)?,
                agent_id: row.get(1)?,
                agent_name: row.get(2)?,
                room_id: row.get(3)?,
                goal_id: row.get(4)?,
                scope: row.get(5)?,
                target: row.get(6)?,
                reason: row.get(7)?,
                status: row.get(8)?,
                created_at: row.get(9)?,
                resolved_at: row.get(10)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    /// Atomically returns the existing personal room/agent or creates one under the DB mutex.
    /// Prevents concurrent calls from creating duplicate personal Nubi agents, and repairs a
    /// missing or dangling `personal_room` setting by reusing an existing personal agent/room.
    pub fn ensure_personal_room_atomic(
        &self,
        workspaces: &WorkspaceManager,
        provider_id: &str,
        allowed_tools: &[String],
    ) -> NubiResult<(ChatRoom, bool)> {
        let now = Utc::now().to_rfc3339();
        let tools_json = serde_json::to_string(allowed_tools)?;
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let load_room = |tx: &rusqlite::Transaction<'_>, room_id: &str| -> NubiResult<Option<ChatRoom>> {
            let row = tx
                .query_row(
                    "SELECT id, title, kind, goal, agent_ids_json, created_at, updated_at
                     FROM rooms WHERE id=?1",
                    params![room_id],
                    |r| {
                        let ids_raw: String = r.get(4)?;
                        Ok(ChatRoom {
                            id: r.get(0)?,
                            title: r.get(1)?,
                            kind: r.get(2)?,
                            goal: r.get(3)?,
                            agent_ids: serde_json::from_str(&ids_raw).unwrap_or_default(),
                            created_at: r.get(5)?,
                            updated_at: r.get(6)?,
                        })
                    },
                )
                .optional()?;
            if let Some(room) = row {
                let first_exists = room.agent_ids.first().is_some_and(|aid| {
                    tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM agents WHERE id=?1)",
                        params![aid],
                        |r| r.get::<_, bool>(0),
                    )
                    .unwrap_or(false)
                });
                if first_exists {
                    return Ok(Some(room));
                }
            }
            Ok(None)
        };

        // 1. Existing valid `personal_room` setting.
        if let Some(id) = tx
            .query_row(
                "SELECT value FROM app_settings WHERE key='personal_room'",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        {
            if let Some(room) = load_room(&tx, &id)? {
                tx.commit()?;
                return Ok((room, false));
            }
        }

        // 2. Existing direct personal room whose primary agent still exists.
        let direct_rooms: Vec<ChatRoom> = {
            let mut stmt = tx.prepare(
                "SELECT id, title, kind, goal, agent_ids_json, created_at, updated_at
                 FROM rooms WHERE kind='direct' ORDER BY created_at ASC",
            )?;
            let mapped = stmt.query_map([], |r| {
                let ids_raw: String = r.get(4)?;
                Ok(ChatRoom {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    kind: r.get(2)?,
                    goal: r.get(3)?,
                    agent_ids: serde_json::from_str(&ids_raw).unwrap_or_default(),
                    created_at: r.get(5)?,
                    updated_at: r.get(6)?,
                })
            })?;
            mapped.collect::<Result<Vec<_>, _>>()?
        };
        let mut fallback_single_direct: Option<ChatRoom> = None;
        for candidate in &direct_rooms {
            let Some(aid) = candidate.agent_ids.first() else {
                continue;
            };
            let agent_meta: Option<(String, String, String)> = tx
                .query_row(
                    "SELECT name, role, avatar_variant FROM agents WHERE id=?1",
                    params![aid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let Some((name, role, variant)) = agent_meta else {
                continue;
            };
            let is_personal = name.eq_ignore_ascii_case("Nubi")
                || role.eq_ignore_ascii_case("Personal assistant")
                || variant == "nubi-core";
            if is_personal {
                tx.execute(
                    "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('personal_room', ?1)",
                    params![candidate.id],
                )?;
                tx.commit()?;
                return Ok((candidate.clone(), false));
            }
            if direct_rooms.len() == 1 {
                fallback_single_direct = Some(candidate.clone());
            }
        }
        if let Some(room) = fallback_single_direct {
            tx.execute(
                "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('personal_room', ?1)",
                params![room.id],
            )?;
            tx.commit()?;
            return Ok((room, false));
        }

        // 3. Existing personal agent without a valid room (reuse agent, never duplicate it).
        let existing_agent_id: Option<String> = tx
            .query_row(
                "SELECT id FROM agents
                 WHERE LOWER(name) = 'nubi'
                    AND (LOWER(role) = 'personal assistant' OR avatar_variant = 'nubi-core')
                 ORDER BY created_at ASC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let agent_id = if let Some(aid) = existing_agent_id {
            aid
        } else {
            let aid = format!("agent-{}", &Uuid::new_v4().to_string()[..8]);
            let ws = workspaces.provision_agent_workspace(&aid, "Nubi")?;
            tx.execute(
                "INSERT INTO agents
                 (id, name, role, personality, avatar_variant, accent_color, mood, provider_id, model, inherit_provider_model, workspace_path, autonomy_level, allowed_tools_json, status, avatar_accessory, avatar_eyes, created_at, updated_at)
                 VALUES (?1, 'Nubi', 'Personal assistant', 'Warm, clear, proactive coordinator. Never ask the user to manually configure agents, models, or tools. Ask for clarification only when details are missing.', 'nubi-core', '#8B76F6', 'happy', ?2, '', 1, ?3, 'balanced', ?4, 'idle', 'antenna', 'round', ?5, ?5)",
                params![
                    aid,
                    provider_id,
                    ws.to_string_lossy().to_string(),
                    tools_json,
                    now
                ],
            )?;
            aid
        };

        let room_id = format!("room-{}", &Uuid::new_v4().to_string()[..8]);
        let agent_ids = vec![agent_id];
        let ids_json = serde_json::to_string(&agent_ids)?;
        tx.execute(
            "INSERT INTO rooms (id, title, kind, goal, agent_ids_json, created_at, updated_at)
             VALUES (?1, 'Nubi', 'direct', '', ?2, ?3, ?3)",
            params![room_id, ids_json, now],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('personal_room', ?1)",
            params![room_id],
        )?;
        tx.commit()?;
        Ok((
            ChatRoom {
                id: room_id,
                title: "Nubi".into(),
                kind: "direct".into(),
                goal: String::new(),
                agent_ids,
                created_at: now.clone(),
                updated_at: now,
            },
            true,
        ))
    }

    pub fn record_token_usage(
        &self,
        provider_id: &str,
        model: &str,
        agent_id: &str,
        agent_name: &str,
        room_id: Option<&str>,
        prompt_tokens: i64,
        completion_tokens: i64,
    ) -> NubiResult<()> {
        self.record_token_usage_for_goal(
            provider_id,
            model,
            agent_id,
            agent_name,
            room_id,
            None,
            prompt_tokens,
            completion_tokens,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_token_usage_for_goal(
        &self,
        provider_id: &str,
        model: &str,
        agent_id: &str,
        agent_name: &str,
        room_id: Option<&str>,
        goal_id: Option<&str>,
        prompt_tokens: i64,
        completion_tokens: i64,
    ) -> NubiResult<()> {
        let cost_per_1k = Self::price(provider_id);
        let cost_usd = ((prompt_tokens + completion_tokens) as f64 / 1000.0) * cost_per_1k;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO token_usage (id, provider_id, model, agent_id, agent_name, room_id, goal_id, prompt_tokens, completion_tokens, cost_usd, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                Uuid::new_v4().to_string(),
                provider_id,
                model,
                agent_id,
                agent_name,
                room_id,
                goal_id,
                prompt_tokens,
                completion_tokens,
                cost_usd,
                Utc::now().to_rfc3339(),
            ],
        )?;
        Ok(())
    }

    pub fn get_token_usage_summary(&self) -> NubiResult<TokenUsageSummary> {
        let conn = self.conn.lock().unwrap();
        let (total_prompt, total_completion, total_cost): (i64, i64, f64) = conn.query_row(
            "SELECT COALESCE(SUM(prompt_tokens), 0), COALESCE(SUM(completion_tokens), 0), COALESCE(SUM(cost_usd), 0.0)
             FROM token_usage",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        let mut prov_stmt = conn.prepare(
            "SELECT provider_id, SUM(prompt_tokens), SUM(completion_tokens), SUM(cost_usd)
             FROM token_usage GROUP BY provider_id ORDER BY SUM(prompt_tokens + completion_tokens) DESC",
        )?;
        let by_provider = prov_stmt
            .query_map([], |r| {
                Ok(ProviderTokenStat {
                    provider_id: r.get(0)?,
                    prompt_tokens: r.get(1)?,
                    completion_tokens: r.get(2)?,
                    cost_usd: r.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut agent_stmt = conn.prepare(
            "SELECT agent_id, agent_name, SUM(prompt_tokens + completion_tokens), SUM(cost_usd)
             FROM token_usage GROUP BY agent_id, agent_name ORDER BY SUM(prompt_tokens + completion_tokens) DESC",
        )?;
        let by_agent = agent_stmt
            .query_map([], |r| {
                Ok(AgentTokenStat {
                    agent_id: r.get(0)?,
                    agent_name: r.get(1)?,
                    total_tokens: r.get(2)?,
                    cost_usd: r.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(TokenUsageSummary {
            total_prompt_tokens: total_prompt,
            total_completion_tokens: total_completion,
            total_tokens: total_prompt + total_completion,
            estimated_cost_usd: total_cost,
            by_provider,
            by_agent,
        })
    }

    pub fn record_audit(
        &self,
        actor: &str,
        action: &str,
        target: &str,
        details: &str,
        severity: &str,
    ) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO audit_logs (id, actor, action, target, details, severity, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                Uuid::new_v4().to_string(),
                actor,
                action,
                target,
                details,
                severity,
                Utc::now().to_rfc3339()
            ],
        )?;
        Ok(())
    }

    pub fn list_audit_logs(&self, limit: usize) -> NubiResult<Vec<AuditLogEntry>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, actor, action, target, details, severity, created_at
             FROM audit_logs ORDER BY created_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |r| {
            Ok(AuditLogEntry {
                id: r.get(0)?,
                actor: r.get(1)?,
                action: r.get(2)?,
                target: r.get(3)?,
                details: r.get(4)?,
                severity: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn push_notification(
        &self,
        title: &str,
        body: &str,
        category: &str,
    ) -> NubiResult<NotificationItem> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO notifications (id, title, body, category, read, created_at)
             VALUES (?1, ?2, ?3, ?4, 0, ?5)",
            params![id, title, body, category, now],
        )?;
        Ok(NotificationItem {
            id,
            title: title.into(),
            body: body.into(),
            category: category.into(),
            read: false,
            created_at: now,
        })
    }

    pub fn list_notifications(&self) -> NubiResult<Vec<NotificationItem>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, title, body, category, read, created_at
             FROM notifications ORDER BY created_at DESC LIMIT 50",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(NotificationItem {
                id: r.get(0)?,
                title: r.get(1)?,
                body: r.get(2)?,
                category: r.get(3)?,
                read: r.get::<_, i64>(4)? != 0,
                created_at: r.get(5)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn mark_notifications_read(&self) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("UPDATE notifications SET read=1", [])?;
        Ok(())
    }

    pub fn price(id:&str)->f64{match id {"ollama"|"lm-studio"=>0.0,"claude-code"=>0.0045,"openai-codex"|"openai-compatible"|"github-copilot"|"cursor"=>0.0025,"gemini"=>0.0012,"grok"=>0.003,"kimi-code"=>0.002,"antigravity"=>0.002,_=>0.002}}
    pub fn save_checkpoint(&self,id:&str,room:&str,data:&str)->NubiResult<()>{
        self.conn.lock().unwrap().execute("INSERT OR REPLACE INTO goal_runs VALUES (?1,?2,?3,?4)",params![id,room,data,Utc::now().to_rfc3339()])?;
        Ok(())
    }
    pub fn load_checkpoint(&self,id:&str)->NubiResult<String>{
        Ok(self.conn.lock().unwrap().query_row("SELECT data FROM goal_runs WHERE id=?1",[id],|r|r.get(0))?)
    }
    pub fn claim_checkpoint(&self,id:&str)->NubiResult<String>{
        self.conn.lock().unwrap().query_row("UPDATE goal_runs SET data=json_set(data,'$.status','running') WHERE id=?1 AND json_extract(data,'$.status')='paused' RETURNING data",[id],|r|r.get(0)).map_err(|_|NubiError::Validation("Only paused goals can resume".into()))
    }
    pub fn checkpoints(&self,room:&str)->NubiResult<Vec<serde_json::Value>>{
        let conn=self.conn.lock().unwrap();
        let mut stmt=conn.prepare("SELECT data FROM goal_runs WHERE room=?1 AND json_extract(data,'$.status') IN ('running','paused','review') ORDER BY updated DESC LIMIT 50")?;
        let rows=stmt.query_map([room],|r|r.get::<_,String>(0))?;
        rows.map(|s|Ok(serde_json::from_str(&s?)?)).collect()
    }
    pub fn recent_checkpoints(&self, room: &str, limit: usize) -> NubiResult<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT data FROM goal_runs WHERE room=?1 ORDER BY updated DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![room, limit.min(50) as i64], |r| r.get::<_, String>(0))?;
        rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
    }
    pub fn get_setting(&self, key: &str) -> NubiResult<Option<String>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT value FROM app_settings WHERE key=?1",
            params![key],
            |r| r.get(0),
        )
        .optional()
        .map_err(Into::into)
    }

    /// Every setting whose key starts with `prefix`, without the prefix.
    /// Used for the persisted per-tool approval grants.
    pub fn list_settings_with_prefix(
        &self,
        prefix: &str,
    ) -> NubiResult<std::collections::HashMap<String, String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT key, value FROM app_settings WHERE key LIKE ?1")?;
        let rows = stmt.query_map(params![format!("{prefix}%")], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        let mut out = std::collections::HashMap::new();
        for row in rows {
            let (key, value) = row?;
            out.insert(key.trim_start_matches(prefix).to_string(), value);
        }
        Ok(out)
    }

    /// Records that the user approved this tool for the running workspace, so the
    /// dialog does not come back for every routine call.
    pub fn remember_tool_grant(&self, tool: &str) -> NubiResult<()> {
        self.set_setting(&format!("{}{}", crate::policy::GRANT_PREFIX, tool), "allow")
    }

    /// `allow` | `deny` | `ask` for one tool. `ask` removes the grant.
    pub fn set_tool_grant(&self, tool: &str, decision: &str) -> NubiResult<()> {
        let key = format!("{}{}", crate::policy::GRANT_PREFIX, tool);
        if decision == "ask" {
            let conn = self.conn.lock().unwrap();
            conn.execute("DELETE FROM app_settings WHERE key=?1", params![key])?;
            return Ok(());
        }
        self.set_setting(&key, decision)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn delete_settings_with_prefix(&self, prefix: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM app_settings WHERE key LIKE ?1",
            params![format!("{prefix}%")],
        )?;
        Ok(())
    }

    // --- No-Code Workflows & Execution History ---
    pub fn list_workflows(&self) -> NubiResult<Vec<AutomationWorkflow>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, description, goal, trigger_kind, trigger_config_json, room_id, steps_json,
                    enabled, proactive, generated_by, last_run_at, last_status, created_at, updated_at
             FROM workflows ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            let trig_raw: String = r.get(5)?;
            let steps_raw: String = r.get(7)?;
            Ok(AutomationWorkflow {
                id: r.get(0)?,
                name: r.get(1)?,
                description: r.get(2)?,
                goal: r.get(3)?,
                trigger_kind: r.get(4)?,
                trigger_config: serde_json::from_str(&trig_raw).unwrap_or_default(),
                room_id: r.get(6)?,
                steps: serde_json::from_str(&steps_raw).unwrap_or_default(),
                enabled: r.get::<_, i64>(8)? != 0,
                proactive: r.get::<_, i64>(9)? != 0,
                generated_by: r.get(10)?,
                last_run_at: r.get(11)?,
                last_status: r.get(12)?,
                created_at: r.get(13)?,
                updated_at: r.get(14)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn get_workflow(&self, id: &str) -> NubiResult<AutomationWorkflow> {
        self.list_workflows()?
            .into_iter()
            .find(|w| w.id == id)
            .ok_or_else(|| NubiError::NotFound(format!("Workflow not found: {id}")))
    }

    pub fn create_workflow(&self, input: CreateWorkflowInput) -> NubiResult<AutomationWorkflow> {
        if input.name.trim().is_empty() {
            return Err(NubiError::Validation("Workflow name is required".into()));
        }
        if input.steps.is_empty() {
            return Err(NubiError::Validation(
                "Workflow needs at least one step".into(),
            ));
        }
        let id = format!("wf-{}", &Uuid::new_v4().to_string()[..8]);
        let now = Utc::now().to_rfc3339();
        let trig_json = serde_json::to_string(&input.trigger_config)?;
        let steps_json = serde_json::to_string(&input.steps)?;
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO workflows (id, name, description, goal, trigger_kind, trigger_config_json, room_id, steps_json, enabled, proactive, generated_by, last_status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'idle', ?12, ?12)",
                params![
                    id,
                    input.name.trim(),
                    input.description.trim(),
                    input.goal.trim(),
                    input.trigger_kind,
                    trig_json,
                    input.room_id,
                    steps_json,
                    if input.enabled { 1 } else { 0 },
                    if input.proactive { 1 } else { 0 },
                    input.generated_by,
                    now
                ],
            )?;
        }
        self.get_workflow(&id)
    }

    pub fn update_workflow(
        &self,
        id: &str,
        input: CreateWorkflowInput,
    ) -> NubiResult<AutomationWorkflow> {
        if input.name.trim().is_empty() {
            return Err(NubiError::Validation("Workflow name is required".into()));
        }
        if input.steps.is_empty() {
            return Err(NubiError::Validation(
                "Workflow needs at least one step".into(),
            ));
        }
        let now = Utc::now().to_rfc3339();
        let trig_json = serde_json::to_string(&input.trigger_config)?;
        let steps_json = serde_json::to_string(&input.steps)?;
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "UPDATE workflows SET name=?2, description=?3, goal=?4, trigger_kind=?5, trigger_config_json=?6,
                 room_id=?7, steps_json=?8, enabled=?9, proactive=?10, updated_at=?11
                 WHERE id=?1",
                params![
                    id,
                    input.name.trim(),
                    input.description.trim(),
                    input.goal.trim(),
                    input.trigger_kind,
                    trig_json,
                    input.room_id,
                    steps_json,
                    if input.enabled { 1 } else { 0 },
                    if input.proactive { 1 } else { 0 },
                    now
                ],
            )?;
        }
        self.get_workflow(id)
    }

    pub fn toggle_workflow(&self, id: &str, enabled: bool) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE workflows SET enabled=?2, updated_at=?3 WHERE id=?1",
            params![id, if enabled { 1 } else { 0 }, Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn delete_workflow(&self, id: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM workflows WHERE id=?1", params![id])?;
        Ok(())
    }

    pub fn mark_workflow_run_meta(&self, id: &str, status: &str, set_last_run_at: bool) -> NubiResult<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        if set_last_run_at {
            conn.execute(
                "UPDATE workflows SET last_status=?2, last_run_at=?3, updated_at=?3 WHERE id=?1",
                params![id, status, now],
            )?;
        } else {
            conn.execute(
                "UPDATE workflows SET last_status=?2, updated_at=?3 WHERE id=?1",
                params![id, status, now],
            )?;
        }
        Ok(())
    }

    pub fn create_workflow_run(
        &self,
        workflow_id: &str,
        workflow_name: &str,
        trigger_reason: &str,
    ) -> NubiResult<WorkflowRunRecord> {
        let id = format!("wfr-{}", &Uuid::new_v4().to_string()[..8]);
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO workflow_runs (id, workflow_id, workflow_name, trigger_reason, status, step_results_json, summary, started_at)
                 VALUES (?1, ?2, ?3, ?4, 'running', '[]', '', ?5)",
                params![id, workflow_id, workflow_name, trigger_reason, now],
            )?;
        }
        Ok(WorkflowRunRecord {
            id,
            workflow_id: workflow_id.into(),
            workflow_name: workflow_name.into(),
            trigger_reason: trigger_reason.into(),
            status: "running".into(),
            step_results: vec![],
            summary: String::new(),
            started_at: now,
            finished_at: None,
        })
    }

    pub fn update_workflow_run(
        &self,
        run_id: &str,
        status: &str,
        step_results: &[WorkflowStepResult],
        summary: &str,
        finished: bool,
    ) -> NubiResult<()> {
        let finished_at = if finished {
            Some(Utc::now().to_rfc3339())
        } else {
            None
        };
        let steps_json = serde_json::to_string(step_results)?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE workflow_runs SET status=?2, step_results_json=?3, summary=?4, finished_at=COALESCE(?5, finished_at)
             WHERE id=?1",
            params![run_id, status, steps_json, summary, finished_at],
        )?;
        Ok(())
    }

    pub fn list_workflow_runs(
        &self,
        workflow_id: Option<&str>,
        limit: usize,
    ) -> NubiResult<Vec<WorkflowRunRecord>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, workflow_id, workflow_name, trigger_reason, status, step_results_json, summary, started_at, finished_at
             FROM workflow_runs
             WHERE (?1 IS NULL OR workflow_id = ?1)
             ORDER BY started_at DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![workflow_id, limit as i64], |r| {
            let sr_raw: String = r.get(5)?;
            Ok(WorkflowRunRecord {
                id: r.get(0)?,
                workflow_id: r.get(1)?,
                workflow_name: r.get(2)?,
                trigger_reason: r.get(3)?,
                status: r.get(4)?,
                step_results: serde_json::from_str(&sr_raw).unwrap_or_default(),
                summary: r.get(6)?,
                started_at: r.get(7)?,
                finished_at: r.get(8)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    // --- Reusable Templates ---
    pub fn list_templates(&self, kind: Option<&str>) -> NubiResult<Vec<ReusableTemplate>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, kind, name, description, category, icon_species, accent_color, payload_json, builtin, created_at
             FROM reusable_templates
             WHERE (?1 IS NULL OR kind = ?1)
             ORDER BY builtin DESC, created_at DESC",
        )?;
        let rows = stmt.query_map(params![kind], |r| {
            Ok(ReusableTemplate {
                id: r.get(0)?,
                kind: r.get(1)?,
                name: r.get(2)?,
                description: r.get(3)?,
                category: r.get(4)?,
                icon_species: r.get(5)?,
                accent_color: r.get(6)?,
                payload_json: r.get(7)?,
                builtin: r.get::<_, i64>(8)? != 0,
                created_at: r.get(9)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn create_template(&self, input: CreateTemplateInput) -> NubiResult<ReusableTemplate> {
        if input.name.trim().is_empty() {
            return Err(NubiError::Validation("Template name is required".into()));
        }
        let id = format!("tpl-{}", &Uuid::new_v4().to_string()[..8]);
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO reusable_templates (id, kind, name, description, category, icon_species, accent_color, payload_json, builtin, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9)",
                params![
                    id,
                    input.kind,
                    input.name.trim(),
                    input.description.trim(),
                    input.category.trim(),
                    input.icon_species.trim(),
                    input.accent_color.trim(),
                    input.payload_json,
                    now
                ],
            )?;
        }
        Ok(ReusableTemplate {
            id,
            kind: input.kind,
            name: input.name.trim().into(),
            description: input.description.trim().into(),
            category: input.category.trim().into(),
            icon_species: input.icon_species.trim().into(),
            accent_color: input.accent_color.trim().into(),
            payload_json: input.payload_json,
            builtin: false,
            created_at: now,
        })
    }

    pub fn delete_template(&self, id: &str) -> NubiResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM reusable_templates WHERE id=?1 AND builtin=0",
            params![id],
        )?;
        Ok(())
    }
}

/// Empty avatar picks fall back to the default so older clients keep working.
fn avatar_choice(value: &str, fallback: &str) -> String {
    let value = value.trim();
    if value.is_empty() {
        fallback.to_string()
    } else {
        value.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_database_seed_and_fts5_memory() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = WorkspaceManager::new(tmp.path()).unwrap();
        let db = Database::open(&tmp.path().join("nubi.sqlite"), &ws).unwrap();

        let providers = db.list_providers(|_| false).unwrap();
        assert_eq!(providers.len(), 14);
        assert!(providers.iter().any(|provider| provider.id == "kimi-code"));
        assert!(providers.iter().any(|provider| provider.id == "antigravity"));

        let agents = db.list_agents().unwrap();
        assert!(agents.is_empty());
        assert!(db.list_rooms().unwrap().is_empty());
        assert!(db.list_workflows().unwrap().is_empty());
        assert!(db.list_schedules().unwrap().is_empty());
        let agents = [db.test_agent(&ws)];

        db.store_memory(
            Some(&agents[0].id),
            "decision",
            "Use Tauri 2 with SQLite FTS5 for ultralight desktop performance",
            vec!["architecture".into(), "tauri".into()],
            5,
        )
        .unwrap();

        let found = db.query_memories(Some(&agents[0].id), Some("ultralight"), 10).unwrap();
        assert_eq!(found.len(), 1);
        assert!(found[0].content.contains("SQLite FTS5"));
    }

    #[test]
    fn conversation_context_uses_shared_fts_without_secrets_or_current_room() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = WorkspaceManager::new(tmp.path()).unwrap();
        let db_path = tmp.path().join("nubi.sqlite");
        let db = Database::open(&db_path, &ws).unwrap();
        let agent = db.test_agent(&ws);
        let old_room = db
            .create_room(CreateRoomInput {
                title: "Earlier discussion".into(),
                kind: "direct".into(),
                goal: String::new(),
                agent_ids: vec![agent.id.clone()],
            })
            .unwrap();
        let current_room = db
            .create_room(CreateRoomInput {
                title: "Current discussion".into(),
                kind: "direct".into(),
                goal: String::new(),
                agent_ids: vec![agent.id],
            })
            .unwrap();
        db.append_message(
            &old_room.id,
            "user",
            None,
            "You",
            "We selected SQLite FTS5 for long-term context.",
            "{}",
            0,
            0,
        )
        .unwrap();
        db.append_message(
            &old_room.id,
            "user",
            None,
            "You",
            "password=do-not-retrieve",
            "{}",
            0,
            0,
        )
        .unwrap();
        db.append_message(
            &current_room.id,
            "user",
            None,
            "You",
            "SQLite FTS5 is already in this room.",
            "{}",
            0,
            0,
        )
        .unwrap();
        drop(db);

        let reopened = Database::open(&db_path, &ws).unwrap();
        let context = reopened
            .query_conversation_context("SQLite FTS5", Some(&current_room.id), 4)
            .unwrap();
        assert_eq!(context.len(), 1);
        assert!(context[0].content.contains("long-term context"));
        assert!(reopened
            .query_conversation_context("password", Some(&current_room.id), 4)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn automatic_memory_updates_shared_profile_and_fts_entry() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = WorkspaceManager::new(tmp.path()).unwrap();
        let db = Database::open(&tmp.path().join("nubi.sqlite"), &ws).unwrap();

        let original = db
            .upsert_automatic_memory("auto.profile.name", "Nome do usuário: Júnior.")
            .unwrap();
        let updated = db
            .upsert_automatic_memory("auto.profile.name", "Nome do usuário: Beatriz.")
            .unwrap();

        assert_eq!(original.id, updated.id);
        assert_eq!(updated.tags, vec!["automatic"]);
        let profile = db
            .query_memories(None, Some("auto.profile.name"), 10)
            .unwrap();
        assert_eq!(profile.len(), 1);
        assert_eq!(profile[0].content, "Nome do usuário: Beatriz.");
        assert!(db
            .query_memories(None, Some("Beatriz"), 10)
            .unwrap()
            .iter()
            .any(|memory| memory.id == original.id));
        assert!(db
            .upsert_automatic_memory("auto.profile.name", "password=do-not-store")
            .is_err());
    }
}
