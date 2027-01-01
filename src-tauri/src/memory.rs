// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Advanced Cognitive Memory System for Nubi Beta 6
//!
//! This module implements a sophisticated memory architecture inspired by human cognition:
//! - **Episodic Memory**: Specific events, conversations, and experiences with temporal context
//! - **Semantic Memory**: General knowledge, facts, concepts, and learned information
//! - **Procedural Memory**: Skills, strategies, and "how-to" knowledge for task execution
//!
//! Features:
//! - Automatic fact extraction during conversations (no keyword dependency)
//! - Periodic consolidation of memories
//! - Learning from errors and successful strategies
//! - Hybrid search: FTS5 + vector embeddings (when available)
//! - Intelligent cross-conversation retrieval
//! - Transparency, consent, editing, and deletion controls
//! - Never stores credentials in memory files

use crate::models::*;
use crate::storage::Database;
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, RwLock};
use uuid::Uuid;

/// Memory types in the cognitive architecture
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryType {
    /// Episodic: specific events, conversations, experiences with temporal context
    Episodic,
    /// Semantic: general knowledge, facts, concepts, learned information
    Semantic,
    /// Procedural: skills, strategies, execution patterns
    Procedural,
}

impl MemoryType {
    pub fn as_str(&self) -> &'static str {
        match self {
            MemoryType::Episodic => "episodic",
            MemoryType::Semantic => "semantic",
            MemoryType::Procedural => "procedural",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s.to_lowercase().as_str() {
            "episodic" => Some(MemoryType::Episodic),
            "semantic" => Some(MemoryType::Semantic),
            "procedural" => Some(MemoryType::Procedural),
            _ => None,
        }
    }
}

/// Memory importance levels (1-10 scale)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Importance {
    Trivial = 1,
    Low = 2,
    Moderate = 3,
    Normal = 4,
    Significant = 5,
    Important = 6,
    VeryImportant = 7,
    Critical = 8,
    Essential = 9,
    Foundational = 10,
}

impl Default for Importance {
    fn default() -> Self {
        Importance::Normal
    }
}

/// Source of a memory entry
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemorySource {
    /// Extracted automatically from conversation
    Automatic,
    /// Explicitly stored by user or agent
    Explicit,
    /// Learned from task execution (success/failure patterns)
    Learned,
    /// Consolidated from multiple memories
    Consolidated,
    /// Imported from external source
    Imported,
}

/// A cognitive memory entry with rich metadata
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CognitiveMemory {
    pub id: String,
    pub memory_type: MemoryType,
    pub category: String,
    pub content: String,
    pub summary: Option<String>,
    pub tags: Vec<String>,
    pub importance: i32,
    pub source: MemorySource,
    pub agent_id: Option<String>,
    pub room_id: Option<String>,
    pub conversation_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub last_accessed: Option<String>,
    pub access_count: u32,
    pub embedding_id: Option<String>, // For vector embeddings when available
    pub confidence: f32,              // 0.0 - 1.0 confidence in accuracy
    pub supersedes: Option<String>,   // ID of memory this replaces
    pub related_memories: Vec<String>, // IDs of related memories
    pub metadata: Value,              // Extensible metadata
}

/// Consolidated memory profile (MEMORY.md equivalent)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryProfile {
    pub user_profile: UserProfile,
    pub semantic_knowledge: Vec<CognitiveMemory>,
    pub procedural_skills: Vec<CognitiveMemory>,
    pub episodic_highlights: Vec<CognitiveMemory>,
    pub learned_patterns: Vec<LearnedPattern>,
    pub consolidation_log: Vec<ConsolidationEntry>,
    pub last_consolidation: Option<String>,
    pub version: u32,
}

/// User profile information (USER.md equivalent)
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub name: Option<String>,
    pub preferred_name: Option<String>,
    pub languages: Vec<String>,
    pub response_style: Option<String>,
    pub response_length: Option<String>,
    pub formatting_preference: Option<String>,
    pub interests: Vec<String>,
    pub expertise_areas: Vec<String>,
    pub goals: Vec<String>,
    pet_peeves: Vec<String>,
    communication_notes: Vec<String>,
    updated_at: Option<String>,
}

/// Nubi's personality and identity (SOUL.md equivalent)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoulProfile {
    pub name: String,
    pub identity_statement: String,
    pub core_values: Vec<String>,
    pub personality_traits: Vec<String>,
    pub communication_style: String,
    pub learning_philosophy: String,
    pub autonomy_approach: String,
    pub error_handling: String,
    pub user_relationship: String,
    pub evolution_log: Vec<EvolutionEntry>,
    pub version: u32,
}

/// Operational instructions for agents (AGENTS.md equivalent)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInstructions {
    pub default_workflow: String,
    pub tool_selection_strategy: String,
    pub planning_approach: String,
    pub verification_standards: String,
    pub delegation_rules: Vec<String>,
    pub error_recovery_patterns: Vec<String>,
    pub memory_usage_guidelines: Vec<String>,
    pub user_interaction_protocols: Vec<String>,
    pub security_constraints: Vec<String>,
    pub custom_instructions: HashMap<String, String>,
}

/// Goals and recurring activities (HEARTBEAT.md equivalent)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartbeatProfile {
    pub active_goals: Vec<ActiveGoal>,
    pub recurring_tasks: Vec<RecurringTask>,
    pub monitoring_targets: Vec<MonitoringTarget>,
    pub completed_milestones: Vec<Milestone>,
    pub pending_reviews: Vec<PendingReview>,
    pub last_heartbeat: Option<String>,
    pub next_scheduled: Option<String>,
}

/// Available tools and usage instructions (TOOLS.md equivalent)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolsProfile {
    pub tool_catalog: Vec<ToolDocumentation>,
    pub usage_patterns: HashMap<String, ToolUsagePattern>,
    pub learned_combinations: Vec<ToolCombination>,
    pub failure_patterns: Vec<ToolFailurePattern>,
    pub optimization_notes: Vec<String>,
}

/// Learned execution pattern from experience
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LearnedPattern {
    pub id: String,
    pub pattern_type: String, // "success", "failure", "optimization", "preference"
    pub context: String,
    pub trigger: String,
    pub action_sequence: Vec<String>,
    pub outcome: String,
    pub confidence: f32,
    pub usage_count: u32,
    pub created_at: String,
    pub last_used: Option<String>,
}

/// Consolidation log entry
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsolidationEntry {
    pub id: String,
    pub timestamp: String,
    pub memories_processed: usize,
    pub memories_merged: usize,
    pub memories_archived: usize,
    pub new_patterns: usize,
    pub errors: Vec<String>,
}

/// Evolution log entry for personality
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvolutionEntry {
    pub timestamp: String,
    pub trigger: String,
    pub change_description: String,
    pub previous_state: Option<String>,
    pub new_state: String,
}

/// Active goal being pursued
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveGoal {
    pub id: String,
    pub description: String,
    pub status: String, // "active", "paused", "completed", "blocked"
    pub progress: f32,
    pub sub_goals: Vec<String>,
    pub assigned_agents: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub target_date: Option<String>,
}

/// Recurring task configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringTask {
    pub id: String,
    pub name: String,
    pub description: String,
    pub schedule: String, // cron or interval
    pub agent_id: String,
    pub enabled: bool,
    pub last_run: Option<String>,
    pub next_run: Option<String>,
    pub run_count: u32,
}

/// Monitoring target for proactive awareness
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitoringTarget {
    pub id: String,
    pub name: String,
    pub target_type: String, // "github", "email", "calendar", "file", "web", "custom"
    pub configuration: Value,
    pub frequency: String,
    pub last_check: Option<String>,
    pub alerts_enabled: bool,
    pub conditions: Vec<String>,
}

/// Completed milestone
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub id: String,
    pub goal_id: String,
    pub description: String,
    pub completed_at: String,
    pub evidence: Vec<String>,
}

/// Pending review item
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReview {
    pub id: String,
    pub item_type: String, // "memory", "pattern", "goal", "automation"
    pub item_id: String,
    pub reason: String,
    pub priority: u8,
    pub created_at: String,
}

/// Tool documentation
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDocumentation {
    pub name: String,
    pub permission: String,
    pub description: String,
    pub parameters: Value,
    pub examples: Vec<String>,
    pub best_practices: Vec<String>,
    pub common_failures: Vec<String>,
    pub when_to_use: Vec<String>,
    pub when_not_to_use: Vec<String>,
}

/// Learned tool usage pattern
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolUsagePattern {
    pub tool_name: String,
    pub typical_contexts: Vec<String>,
    pub common_parameter_patterns: Vec<Value>,
    pub success_rate: f32,
    pub average_latency_ms: u64,
    pub typical_combinations: Vec<String>,
    pub learned_tips: Vec<String>,
}

/// Effective tool combination
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCombination {
    pub tools: Vec<String>,
    pub pattern: String,
    pub use_case: String,
    pub success_count: u32,
    pub example: String,
}

/// Tool failure pattern for learning
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolFailurePattern {
    pub tool_name: String,
    pub error_type: String,
    pub typical_causes: Vec<String>,
    pub recovery_strategies: Vec<String>,
    pub occurrence_count: u32,
    pub last_occurrence: Option<String>,
}

/// Configuration for the memory system
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryConfig {
    pub enabled: bool,
    pub auto_extraction: bool,
    pub consolidation_enabled: bool,
    pub consolidation_interval_hours: u32,
    pub max_memories_per_type: usize,
    pub importance_threshold_auto: i32,
    pub importance_threshold_explicit: i32,
    pub embedding_enabled: bool,
    pub embedding_model: Option<String>,
    pub similarity_threshold: f32,
    pub max_cross_conversation_results: usize,
    pub memory_retention_days: Option<u32>,
    pub privacy_mode: PrivacyMode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrivacyMode {
    /// Full memory with user consent
    Full,
    /// Only explicit memories, no auto-extraction
    ExplicitOnly,
    /// Memory completely disabled
    Disabled,
}

impl Default for MemoryConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            auto_extraction: true,
            consolidation_enabled: true,
            consolidation_interval_hours: 24,
            max_memories_per_type: 10000,
            importance_threshold_auto: 3,
            importance_threshold_explicit: 1,
            embedding_enabled: false,
            embedding_model: None,
            similarity_threshold: 0.75,
            max_cross_conversation_results: 8,
            memory_retention_days: None,
            privacy_mode: PrivacyMode::Full,
        }
    }
}

/// Search result with relevance scoring
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemorySearchResult {
    pub memory: CognitiveMemory,
    pub relevance_score: f32,
    pub match_type: MatchType,
    pub matched_fields: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchType {
    Fts5,
    Embedding,
    Hybrid,
    Exact,
    Tag,
    Temporal,
}

/// Memory consolidation engine
pub struct MemoryConsolidator {
    db: Arc<Database>,
    config: Arc<RwLock<MemoryConfig>>,
    last_consolidation: Arc<RwLock<Option<DateTime<Utc>>>>,
}

impl MemoryConsolidator {
    pub fn new(db: Arc<Database>, config: Arc<RwLock<MemoryConfig>>) -> Self {
        Self {
            db,
            config,
            last_consolidation: Arc::new(RwLock::new(None)),
        }
    }

    /// Run memory consolidation process
    pub async fn consolidate(&self) -> NubiResult<ConsolidationEntry> {
        let entry_id = Uuid::new_v4().to_string();
        let timestamp = Utc::now().to_rfc3339();
        let mut memories_processed = 0;
        let mut memories_merged = 0;
        let mut memories_archived = 0;
        let mut new_patterns = 0;
        let mut errors = Vec::new();

        // 1. Find duplicate/overlapping semantic memories
        match self.find_and_merge_duplicates().await {
            Ok(merged) => memories_merged += merged,
            Err(e) => errors.push(format!("Duplicate merge failed: {}", e)),
        }

        // 2. Archive old low-importance episodic memories
        match self.archive_old_episodic().await {
            Ok(archived) => memories_archived += archived,
            Err(e) => errors.push(format!("Archival failed: {}", e)),
        }

        // 3. Extract patterns from procedural memories
        match self.extract_procedural_patterns().await {
            Ok(patterns) => new_patterns += patterns,
            Err(e) => errors.push(format!("Pattern extraction failed: {}", e)),
        }

        // 4. Update superseded memories
        match self.update_superseded().await {
            Ok(processed) => memories_processed += processed,
            Err(e) => errors.push(format!("Superseded update failed: {}", e)),
        }

        // 5. Prune memories if over limits
        match self.enforce_limits().await {
            Ok(pruned) => memories_archived += pruned,
            Err(e) => errors.push(format!("Limit enforcement failed: {}", e)),
        }

        let entry = ConsolidationEntry {
            id: entry_id,
            timestamp,
            memories_processed,
            memories_merged,
            memories_archived,
            new_patterns,
            errors: errors.clone(),
        };

        // Update last consolidation time
        *self.last_consolidation.write().unwrap() = Some(Utc::now());

        Ok(entry)
    }

    /// Find and merge duplicate/overlapping semantic memories
    async fn find_and_merge_duplicates(&self) -> NubiResult<usize> {
        let db = self.db.clone();
        let merged = db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT m1.id, m1.content, m2.id, m2.content
                 FROM cognitive_memories m1
                 JOIN cognitive_memories m2 ON m1.id < m2.id
                 WHERE m1.category = m2.category
                 AND m1.memory_type = 'semantic'
                 AND m2.memory_type = 'semantic'
                 AND m1.agent_id IS NULL AND m2.agent_id IS NULL
                 AND m1.importance >= 5 AND m2.importance >= 5"
            )?;
            
            let pairs: Vec<(String, String, String, String)> = stmt.query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })?.collect::<Result<Vec<_>, _>>()?;

            let mut merged = 0;
            for (id1, content1, id2, content2) in pairs {
                let similarity = Self::text_similarity_static(&content1, &content2);
                if similarity > 0.85 {
                    let keep_id = if content1.len() > content2.len() { id1.clone() } else { id2.clone() };
                    let supersede_id = if keep_id == id1 { id2 } else { id1 };
                    
                    conn.execute(
                        "UPDATE cognitive_memories SET supersedes = ?1, updated_at = ?2 WHERE id = ?1",
                        params![supersede_id, Utc::now().to_rfc3339()],
                    ).map_err(NubiError::Database)?;
                    
                    conn.execute(
                        "UPDATE cognitive_memories_fts SET content = content || ' [MERGED]' WHERE memory_id = ?1",
                        params![supersede_id],
                    ).map_err(NubiError::Database)?;
                    
                    merged += 1;
                }
            }
            
            Ok(merged)
        })?;
        
        Ok(merged)
    }

    fn text_similarity_static(a: &str, b: &str) -> f32 {
        let words_a: std::collections::HashSet<_> = a.split_whitespace().collect();
        let words_b: std::collections::HashSet<_> = b.split_whitespace().collect();
        
        let intersection = words_a.intersection(&words_b).count();
        let union = words_a.union(&words_b).count();
        
        if union == 0 { 0.0 } else { intersection as f32 / union as f32 }
    }

    /// Archive old low-importance episodic memories
    async fn archive_old_episodic(&self) -> NubiResult<usize> {
        let config = self.config.read().unwrap();
        let retention_days = config.memory_retention_days.unwrap_or(365);
        let cutoff = Utc::now() - Duration::days(retention_days as i64);
        
        let db = self.db.clone();
        let result = db.with_conn(|conn| {
            conn.execute(
                "UPDATE cognitive_memories 
                 SET category = 'archived.episodic', updated_at = ?1
                 WHERE category LIKE 'episodic.%' 
                 AND importance < 4
                 AND created_at < ?2
                 AND category NOT LIKE 'archived.%'",
                params![Utc::now().to_rfc3339(), cutoff.to_rfc3339()],
            ).map_err(NubiError::Database)
        })?;
        
        Ok(result)
    }

    /// Extract procedural patterns from successful task executions
    async fn extract_procedural_patterns(&self) -> NubiResult<usize> {
        // This would analyze completed tasks and extract reusable patterns
        // Simplified implementation
        Ok(0)
    }

    /// Update memories that have been superseded
    async fn update_superseded(&self) -> NubiResult<usize> {
        let db = self.db.clone();
        let result = db.with_conn(|conn| {
            conn.execute(
                "UPDATE cognitive_memories 
                 SET updated_at = ?1
                 WHERE supersedes IS NOT NULL",
                params![Utc::now().to_rfc3339()],
            ).map_err(NubiError::Database)
        })?;
        Ok(result)
    }

    /// Enforce memory limits by archiving oldest/least important
    async fn enforce_limits(&self) -> NubiResult<usize> {
        let config = self.config.read().unwrap();
        let max_per_type = config.max_memories_per_type;
        
        let db = self.db.clone();
        let mut archived = 0;
        
        for memory_type in ["episodic", "semantic", "procedural"] {
            let count: i64 = db.with_conn(|conn| {
                conn.query_row(
                    "SELECT COUNT(*) FROM cognitive_memories WHERE category LIKE ?1",
                    [format!("{}%", memory_type)],
                    |r| r.get(0),
                ).map_err(NubiError::Database)
            })?;
            
            if count > max_per_type as i64 {
                let excess = count - max_per_type as i64;
                db.with_conn(|conn| {
                    conn.execute(
                        "UPDATE cognitive_memories 
                         SET category = 'archived.' || ?1, updated_at = ?2
                         WHERE id IN (
                             SELECT id FROM cognitive_memories 
                             WHERE category LIKE ?1
                             ORDER BY importance ASC, created_at ASC
                             LIMIT ?3
                         )",
                        params![memory_type, Utc::now().to_rfc3339(), excess],
                    ).map_err(NubiError::Database)
                })?;
                archived += excess as usize;
            }
        }
        
        Ok(archived)
    }
}

/// Advanced memory manager with cognitive architecture
pub struct CognitiveMemoryManager {
    db: Arc<Database>,
    config: Arc<RwLock<MemoryConfig>>,
    consolidator: Arc<MemoryConsolidator>,
}

impl CognitiveMemoryManager {
    pub fn new(db: Arc<Database>, config: Option<MemoryConfig>) -> Self {
        let config = Arc::new(RwLock::new(config.unwrap_or_default()));
        let consolidator = Arc::new(MemoryConsolidator::new(db.clone(), config.clone()));
        Self {
            db,
            config,
            consolidator,
        }
    }

    /// Store a cognitive memory with full metadata
    pub fn store_memory(
        &self,
        memory_type: MemoryType,
        category: &str,
        content: &str,
        tags: Vec<String>,
        importance: i32,
        source: MemorySource,
        agent_id: Option<&str>,
        room_id: Option<&str>,
        conversation_id: Option<&str>,
        summary: Option<String>,
        confidence: f32,
        related_memories: Vec<String>,
        metadata: Value,
    ) -> NubiResult<CognitiveMemory> {
        let config = self.config.read().unwrap();
        if !config.enabled {
            return Err(NubiError::PermissionDenied("Memory system disabled".into()));
        }
        drop(config);

        // Security: reject secrets
        crate::storage::reject_secret(content)?;
        if let Some(s) = &summary {
            crate::storage::reject_secret(s)?;
        }

        let trimmed_content = content.trim();
        let summary = match summary {
            Some(s) if !s.trim().is_empty() => Some(s),
            _ if trimmed_content.chars().count() > 360 => {
                let first_line = trimmed_content
                    .split(['\n', '.'])
                    .next()
                    .unwrap_or(trimmed_content)
                    .trim();
                let base = if first_line.chars().count() >= 24 {
                    first_line
                } else {
                    trimmed_content
                };
                Some(base.chars().take(260).collect::<String>())
            }
            _ => None,
        };
        if let Some(s) = &summary {
            crate::storage::reject_secret(s)?;
        }

        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let tags_json = serde_json::to_string(&tags)?;
        let related_json = serde_json::to_string(&related_memories)?;
        let metadata_json = metadata.to_string();
        let source_str = format!("{:?}", source).to_lowercase();

        self.db.with_conn(|conn| {
            let tx = conn.transaction()?;

            // The AFTER INSERT trigger writes the FTS row. Inserting here as well
            // duplicated every memory in search results.
            tx.execute(
                "INSERT INTO cognitive_memories 
                 (id, memory_type, category, content, summary, tags_json, importance, source,
                  agent_id, room_id, conversation_id, created_at, updated_at, last_accessed,
                  access_count, confidence, supersedes, related_memories_json, metadata_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
                params![
                    &id,
                    memory_type.as_str(),
                    category,
                    trimmed_content,
                    summary,
                    &tags_json,
                    importance.clamp(1, 10),
                    &source_str,
                    agent_id,
                    room_id,
                    conversation_id,
                    &now,
                    &now,
                    Option::<String>::None,
                    0u32,
                    confidence.clamp(0.0, 1.0),
                    Option::<String>::None,
                    &related_json,
                    &metadata_json,
                ],
            )?;

            tx.commit()?;
            Ok(())
        })?;

        Ok(CognitiveMemory {
            id,
            memory_type,
            category: category.to_string(),
            content: trimmed_content.to_string(),
            summary,
            tags,
            importance: importance.clamp(1, 10),
            source,
            agent_id: agent_id.map(|s| s.to_string()),
            room_id: room_id.map(|s| s.to_string()),
            conversation_id: conversation_id.map(|s| s.to_string()),
            created_at: now.clone(),
            updated_at: now,
            last_accessed: None,
            access_count: 0,
            embedding_id: None,
            confidence: confidence.clamp(0.0, 1.0),
            supersedes: None,
            related_memories,
            metadata,
        })
    }

    /// Query memories with hybrid search (FTS5 + optional embeddings)
    pub fn query_memories(
        &self,
        query: Option<&str>,
        memory_type: Option<MemoryType>,
        agent_id: Option<&str>,
        category_prefix: Option<&str>,
        tags: Option<&[String]>,
        min_importance: Option<i32>,
        limit: usize,
        use_embeddings: bool,
    ) -> NubiResult<Vec<MemorySearchResult>> {
        self.query_memories_with(
            query,
            memory_type,
            agent_id,
            category_prefix,
            tags,
            min_importance,
            limit,
            use_embeddings,
            false,
        )
    }

    /// Same as [`Self::query_memories`]; `include_withheld` also returns lessons that are
    /// under review (used for deduplication so flagged rows are never re-created).
    #[allow(clippy::too_many_arguments)]
    pub fn query_memories_with(
        &self,
        query: Option<&str>,
        memory_type: Option<MemoryType>,
        agent_id: Option<&str>,
        category_prefix: Option<&str>,
        tags: Option<&[String]>,
        min_importance: Option<i32>,
        limit: usize,
        _use_embeddings: bool,
        include_withheld: bool,
    ) -> NubiResult<Vec<MemorySearchResult>> {
        let config = self.config.read().unwrap();
        if !config.enabled {
            return Ok(Vec::new());
        }
        drop(config);

        let mut results = Vec::new();

        // Build FTS5 query if text search requested
        if let Some(q) = query.map(str::trim).filter(|s| !s.is_empty()) {
            let tokens = fts_meaningful_tokens(q);

            if !tokens.is_empty() {
                let fts_expr = tokens.join(" OR ");
                
                let mut conditions = vec!["cognitive_memories_fts MATCH ?1".to_string()];
                let mut params_vec: Vec<String> = vec![fts_expr];

                if let Some(mt) = memory_type {
                    conditions.push("m.memory_type = ?".to_string());
                    params_vec.push(mt.as_str().to_string());
                }
                if let Some(aid) = agent_id {
                    conditions.push("(m.agent_id IS NULL OR m.agent_id = ?)".to_string());
                    params_vec.push(aid.to_string());
                }
                if let Some(cat) = category_prefix {
                    conditions.push("m.category LIKE ?".to_string());
                    params_vec.push(format!("{}%", cat));
                }
                if let Some(imp) = min_importance {
                    conditions.push("m.importance >= ?".to_string());
                    params_vec.push(imp.to_string());
                }
                if let Some(tag_list) = tags {
                    if !tag_list.is_empty() {
                        let tag_conditions: Vec<String> = tag_list.iter()
                            .map(|_| "m.tags_json LIKE ?".to_string())
                            .collect();
                        conditions.push(format!("({})", tag_conditions.join(" OR ")));
                        for tag in tag_list {
                            params_vec.push(format!("%\"{}\"%" , tag));
                        }
                    }
                }

                let where_clause = conditions.join(" AND ");
                let sql = format!(
                    "SELECT m.id, m.memory_type, m.category, m.content, m.summary, m.tags_json,
                            m.importance, m.source, m.agent_id, m.room_id, m.conversation_id,
                            m.created_at, m.updated_at, m.last_accessed, m.access_count,
                            m.embedding_id, m.confidence, m.supersedes, m.related_memories_json,
                            m.metadata_json, rank
                     FROM cognitive_memories_fts f
                     JOIN cognitive_memories m ON m.id = f.memory_id
                     WHERE {}
                     ORDER BY rank ASC, m.importance DESC, m.created_at DESC
                     LIMIT ?",
                    where_clause
                );

                params_vec.push(limit.to_string());

                // Execute query with dynamic parameters
                self.db.with_conn(|conn| {
                    let mut stmt = conn.prepare(&sql)?;
                    let param_refs: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
                    
                    let rows = stmt.query_map(param_refs.as_slice(), |row| {
                        let tags_raw: String = row.get(5)?;
                        let related_raw: String = row.get(18)?;
                        let metadata_raw: String = row.get(19)?;
                        let rank: f64 = row.get(20)?;
                        
                        Ok(MemorySearchResult {
                            memory: CognitiveMemory {
                                id: row.get(0)?,
                                memory_type: MemoryType::from_str(&row.get::<_, String>(1)?).unwrap_or(MemoryType::Semantic),
                                category: row.get(2)?,
                                content: row.get(3)?,
                                summary: row.get(4)?,
                                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                                importance: row.get(6)?,
                                source: match row.get::<_, String>(7)?.as_str() {
                                    "automatic" => MemorySource::Automatic,
                                    "explicit" => MemorySource::Explicit,
                                    "learned" => MemorySource::Learned,
                                    "consolidated" => MemorySource::Consolidated,
                                    "imported" => MemorySource::Imported,
                                    _ => MemorySource::Explicit,
                                },
                                agent_id: row.get(8)?,
                                room_id: row.get(9)?,
                                conversation_id: row.get(10)?,
                                created_at: row.get(11)?,
                                updated_at: row.get(12)?,
                                last_accessed: row.get(13)?,
                                access_count: row.get(14)?,
                                embedding_id: row.get(15)?,
                                confidence: row.get(16)?,
                                supersedes: row.get(17)?,
                                related_memories: serde_json::from_str(&related_raw).unwrap_or_default(),
                                metadata: serde_json::from_str(&metadata_raw).unwrap_or(json!({})),
                            },
                            relevance_score: 1.0 / (1.0 + rank as f32),
                            match_type: MatchType::Fts5,
                            matched_fields: vec!["content".to_string()],
                        })
                    })?;

                    for row in rows {
                        results.push(row?);
                    }
                    Ok::<(), NubiError>(())
                })?;
            }
        }

        // If no text query, do filtered browse
        if query.is_none() || query.map(|q| q.trim().is_empty()).unwrap_or(true) {
            let mut conditions = Vec::new();
            let mut params_vec: Vec<String> = Vec::new();

            if let Some(mt) = memory_type {
                conditions.push("memory_type = ?".to_string());
                params_vec.push(mt.as_str().to_string());
            }
            if let Some(aid) = agent_id {
                conditions.push("(agent_id IS NULL OR agent_id = ?)".to_string());
                params_vec.push(aid.to_string());
            }
            if let Some(cat) = category_prefix {
                conditions.push("category LIKE ?".to_string());
                params_vec.push(format!("{}%", cat));
            }
            if let Some(imp) = min_importance {
                conditions.push("importance >= ?".to_string());
                params_vec.push(imp.to_string());
            }

            let where_clause = if conditions.is_empty() {
                "1=1".to_string()
            } else {
                conditions.join(" AND ")
            };

            let sql = format!(
                "SELECT id, memory_type, category, content, summary, tags_json, importance,
                        source, agent_id, room_id, conversation_id, created_at, updated_at,
                        last_accessed, access_count, embedding_id, confidence, supersedes,
                        related_memories_json, metadata_json
                 FROM cognitive_memories
                 WHERE {}
                 ORDER BY importance DESC, created_at DESC
                 LIMIT ?",
                where_clause
            );

            params_vec.push(limit.to_string());

            self.db.with_conn(|conn| {
                let mut stmt = conn.prepare(&sql)?;
                let param_refs: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|s| s as &dyn rusqlite::ToSql).collect();

                let rows = stmt.query_map(param_refs.as_slice(), |row| {
                    let tags_raw: String = row.get(5)?;
                    let related_raw: String = row.get(18)?;
                    let metadata_raw: String = row.get(19)?;
                    
                    Ok(MemorySearchResult {
                        memory: CognitiveMemory {
                            id: row.get(0)?,
                            memory_type: MemoryType::from_str(&row.get::<_, String>(1)?).unwrap_or(MemoryType::Semantic),
                            category: row.get(2)?,
                            content: row.get(3)?,
                            summary: row.get(4)?,
                            tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                            importance: row.get(6)?,
                            source: match row.get::<_, String>(7)?.as_str() {
                                "automatic" => MemorySource::Automatic,
                                "explicit" => MemorySource::Explicit,
                                "learned" => MemorySource::Learned,
                                "consolidated" => MemorySource::Consolidated,
                                "imported" => MemorySource::Imported,
                                _ => MemorySource::Explicit,
                            },
                            agent_id: row.get(8)?,
                            room_id: row.get(9)?,
                            conversation_id: row.get(10)?,
                            created_at: row.get(11)?,
                            updated_at: row.get(12)?,
                            last_accessed: row.get(13)?,
                            access_count: row.get(14)?,
                            embedding_id: row.get(15)?,
                            confidence: row.get(16)?,
                            supersedes: row.get(17)?,
                            related_memories: serde_json::from_str(&related_raw).unwrap_or_default(),
                            metadata: serde_json::from_str(&metadata_raw).unwrap_or(json!({})),
                        },
                        relevance_score: 1.0,
                        match_type: MatchType::Exact,
                        matched_fields: vec![],
                    })
                })?;

                for row in rows {
                    results.push(row?);
                }
                Ok::<(), NubiError>(())
            })?;
        }

        // Lessons waiting for (or denied) human review never steer future behaviour.
        if !include_withheld {
            results.retain(|r| !is_withheld_from_retrieval(&r.memory));
        }

        // Sort by relevance and limit
        results.sort_by(|a, b| b.relevance_score.partial_cmp(&a.relevance_score).unwrap_or(std::cmp::Ordering::Equal));
        results.truncate(limit);

        // Update access counts for returned memories
        if !results.is_empty() {
            let ids: Vec<String> = results.iter().map(|r| r.memory.id.clone()).collect();
            let placeholders = ids.iter().map(|_| "?").collect::<Vec<_>>().join(",");
            let now = Utc::now().to_rfc3339();
            
            self.db.with_conn(|conn| {
                let mut stmt = conn.prepare(
                    &format!(
                        "UPDATE cognitive_memories SET access_count = access_count + 1, last_accessed = ?1 WHERE id IN ({})",
                        placeholders
                    )
                )?;
                
                let mut params_list: Vec<&dyn rusqlite::ToSql> = vec![&now];
                for id in &ids {
                    params_list.push(id);
                }
                stmt.execute(params_list.as_slice())?;
                Ok(())
            })?;
        }

        Ok(results)
    }

    /// Get a specific memory by ID
    pub fn get_memory(&self, id: &str) -> NubiResult<Option<CognitiveMemory>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, memory_type, category, content, summary, tags_json, importance,
                        source, agent_id, room_id, conversation_id, created_at, updated_at,
                        last_accessed, access_count, embedding_id, confidence, supersedes,
                        related_memories_json, metadata_json
                 FROM cognitive_memories WHERE id = ?1"
            )?;
            
            let result = stmt.query_row(params![id], |row| {
                let tags_raw: String = row.get(5)?;
                let related_raw: String = row.get(18)?;
                let metadata_raw: String = row.get(19)?;
                
                Ok(CognitiveMemory {
                    id: row.get(0)?,
                    memory_type: MemoryType::from_str(&row.get::<_, String>(1)?).unwrap_or(MemoryType::Semantic),
                    category: row.get(2)?,
                    content: row.get(3)?,
                    summary: row.get(4)?,
                    tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                    importance: row.get(6)?,
                    source: match row.get::<_, String>(7)?.as_str() {
                        "automatic" => MemorySource::Automatic,
                        "explicit" => MemorySource::Explicit,
                        "learned" => MemorySource::Learned,
                        "consolidated" => MemorySource::Consolidated,
                        "imported" => MemorySource::Imported,
                        _ => MemorySource::Explicit,
                    },
                    agent_id: row.get(8)?,
                    room_id: row.get(9)?,
                    conversation_id: row.get(10)?,
                    created_at: row.get(11)?,
                    updated_at: row.get(12)?,
                    last_accessed: row.get(13)?,
                    access_count: row.get(14)?,
                    embedding_id: row.get(15)?,
                    confidence: row.get(16)?,
                    supersedes: row.get(17)?,
                    related_memories: serde_json::from_str(&related_raw).unwrap_or_default(),
                    metadata: serde_json::from_str(&metadata_raw).unwrap_or(json!({})),
                })
            }).optional()?;

            Ok(result)
        })
    }

    /// Update a memory
    pub fn update_memory(&self, id: &str, updates: MemoryUpdate) -> NubiResult<()> {
        let existing = self.get_memory(id)?.ok_or_else(|| NubiError::NotFound("Memory".into()))?;
        crate::storage::validate_memory_input(&existing.category, updates.tags.as_deref().unwrap_or_default())?;
        if let Some(metadata) = &updates.metadata {
            validate_client_metadata(metadata)?;
        }
        crate::storage::reject_secret(&updates.content.as_deref().unwrap_or(""))?;
        
        self.db.with_conn(|conn| {
            let mut set_clauses = Vec::new();
            let mut params_vec: Vec<String> = Vec::new();

            if let Some(content) = updates.content {
                set_clauses.push("content = ?".to_string());
                params_vec.push(content.clone());
                
                // Update FTS
                conn.execute(
                    "UPDATE cognitive_memories_fts SET content = ?1 WHERE memory_id = ?2",
                    params![content, id],
                ).map_err(NubiError::Database)?;
            }
            if let Some(summary) = updates.summary {
                crate::storage::reject_secret(&summary)?;
                set_clauses.push("summary = ?".to_string());
                params_vec.push(summary);
            }
            if let Some(tags) = updates.tags {
                let tags_json = serde_json::to_string(&tags)?;
                set_clauses.push("tags_json = ?".to_string());
                params_vec.push(tags_json);
            }
            if let Some(importance) = updates.importance {
                set_clauses.push("importance = ?".to_string());
                params_vec.push(importance.clamp(1, 10).to_string());
            }
            if let Some(confidence) = updates.confidence {
                set_clauses.push("confidence = ?".to_string());
                params_vec.push(confidence.clamp(0.0, 1.0).to_string());
            }
            if let Some(supersedes) = updates.supersedes {
                set_clauses.push("supersedes = ?".to_string());
                params_vec.push(supersedes);
            }
            if let Some(related) = updates.related_memories {
                let related_json = serde_json::to_string(&related)?;
                set_clauses.push("related_memories_json = ?".to_string());
                params_vec.push(related_json);
            }
            if let Some(metadata) = updates.metadata {
                let metadata_json = metadata.to_string();
                set_clauses.push("metadata_json = ?".to_string());
                params_vec.push(metadata_json);
            }

            if set_clauses.is_empty() {
                return Ok(());
            }

            set_clauses.push("updated_at = ?".to_string());
            params_vec.push(Utc::now().to_rfc3339());
            params_vec.push(id.to_string());

            let sql = format!(
                "UPDATE cognitive_memories SET {} WHERE id = ?",
                set_clauses.join(", ")
            );

            let param_refs: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
            conn.execute(&sql, param_refs.as_slice())?;
            Ok(())
        })
    }

    /// Delete a memory (with consent check)
    pub fn delete_memory(&self, id: &str, confirm: bool) -> NubiResult<()> {
        if !confirm {
            return Err(NubiError::Validation("Deletion requires explicit confirmation".into()));
        }

        self.db.with_conn(|conn| {
            let tx = conn.transaction()?;
            
            tx.execute("DELETE FROM cognitive_memories WHERE id = ?1", params![id])?;
            tx.execute("DELETE FROM cognitive_memories_fts WHERE memory_id = ?1", params![id])?;
            
            tx.commit()?;
            Ok(())
        })
    }

    /// Automatic fact extraction from conversation (AI-assisted)
    pub async fn extract_facts_from_conversation(
        &self,
        conversation_text: &str,
        agent_id: Option<&str>,
        room_id: Option<&str>,
        conversation_id: Option<&str>,
    ) -> NubiResult<Vec<CognitiveMemory>> {
        let config = { self.config.read().unwrap().clone() };
        if !config.enabled || !config.auto_extraction {
            return Ok(Vec::new());
        }

        // Heuristic fallback used when no authorized model is available.
        // Model-backed extraction lives in the orchestrator and stores once.
        let mut memories = Vec::new();
        let sentences: Vec<&str> = conversation_text
            .split(['.', '!', '?', '\n'])
            .map(|s| s.trim())
            .filter(|s| s.chars().count() >= 12 && s.chars().count() < 500)
            .collect();

        for sentence in sentences {
            let lower = sentence.to_lowercase();
            if crate::storage::reject_secret(sentence).is_err() {
                continue;
            }

            if lower.contains("prefiro") || lower.contains("prefer") || lower.contains("gosto") || lower.contains("like") {
                if let Some(memory) = self.try_extract_preference(sentence, agent_id, room_id, conversation_id).await? {
                    memories.push(memory);
                }
            }

            if lower.contains("meu ") || lower.contains("my ") || lower.contains("eu ") || lower.contains("i ") {
                if let Some(memory) = self.try_extract_user_fact(sentence, agent_id, room_id, conversation_id).await? {
                    memories.push(memory);
                }
            }

            if lower.contains("decid") || lower.contains("escolh") || lower.contains("opt") || lower.contains("choose") {
                if let Some(memory) = self.try_extract_decision(sentence, agent_id, room_id, conversation_id).await? {
                    memories.push(memory);
                }
            }
        }

        Ok(memories)
    }

    /// True when an equivalent memory is already stored, so extraction does not pile up copies.
    pub fn has_similar_memory(&self, content: &str, agent_id: Option<&str>) -> NubiResult<bool> {
        let needle = normalize_memory_text(content);
        if needle.is_empty() {
            return Ok(false);
        }
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT content FROM cognitive_memories
                 WHERE (?1 IS NULL OR agent_id IS NULL OR agent_id = ?1)
                 ORDER BY created_at DESC LIMIT 200",
            )?;
            let rows = stmt.query_map(params![agent_id], |row| row.get::<_, String>(0))?;
            for row in rows {
                if normalize_memory_text(&row?) == needle {
                    return Ok(true);
                }
            }
            Ok(false)
        })
    }

    /// Memories the agent should see for this turn: selectively ranked via hybrid
    /// BM25 + local-embedding cosine + importance score with hard per-item caps.
    pub fn memories_for_prompt(
        &self,
        query: &str,
        agent_id: Option<&str>,
        limit: usize,
    ) -> NubiResult<Vec<CognitiveMemory>> {
        if limit == 0 || query.trim().is_empty() {
            return Ok(Vec::new());
        }
        let query_vec = crate::semantic::local_embedding(query);
        let mut seen = std::collections::HashSet::new();
        let mut scored: Vec<(f32, CognitiveMemory)> = Vec::new();

        let normalize_copy = |mut memory: CognitiveMemory| -> CognitiveMemory {
            let mut text = memory
                .summary
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&memory.content)
                .to_string();
            if matches!(memory.category.as_str(), "execution.success" | "execution.failure") {
                if let Some(end) = text.find(" | Outcome: ") {
                    text.truncate(end);
                }
            }
            memory.content = text.chars().take(360).collect();
            memory.metadata = Value::Null;
            memory.summary = None;
            memory
        };

        // 1. FTS5 candidates scored with hybrid BM25 + cosine + importance.
        for result in self.query_memories(Some(query), None, agent_id, None, None, Some(3), limit * 3, false)? {
            if result.memory.supersedes.is_some() || !seen.insert(result.memory.id.clone()) {
                continue;
            }
            let mem_vec = crate::semantic::local_embedding(&result.memory.content);
            let cos = crate::semantic::cosine(&query_vec, &mem_vec).max(0.0);
            let bm25 = result.relevance_score.clamp(0.0, 1.0);
            let imp = (result.memory.importance as f32 / 10.0).clamp(0.0, 1.0);
            let hybrid = 0.55 * bm25 + 0.35 * cos + 0.10 * imp;
            if hybrid >= 0.22 {
                scored.push((hybrid, normalize_copy(result.memory)));
            }
        }

        // 2. Include verified procedural execution lessons ONLY when semantically relevant.
        for result in self.query_memories(
            None,
            Some(MemoryType::Procedural),
            agent_id,
            Some("execution"),
            None,
            Some(4),
            12,
            false,
        )? {
            if result.memory.supersedes.is_some() || !seen.insert(result.memory.id.clone()) {
                continue;
            }
            let verified = result
                .memory
                .tags
                .iter()
                .any(|tag| tag == "verified" || tag == "reusable")
                && result.memory.metadata.get("verified").and_then(Value::as_bool) != Some(false)
                && contradicts_success(&result.memory.content).is_none();
            if !verified {
                continue;
            }
            let mem_vec = crate::semantic::local_embedding(&result.memory.content);
            let cos = crate::semantic::cosine(&query_vec, &mem_vec).max(0.0);
            if cos >= 0.25 {
                let imp = (result.memory.importance as f32 / 10.0).clamp(0.0, 1.0);
                scored.push((0.80 * cos + 0.20 * imp, normalize_copy(result.memory)));
            }
        }

        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        Ok(scored.into_iter().take(limit).map(|(_, m)| m).collect())
    }

    /// Collapse duplicate FTS rows left by earlier builds that inserted twice.
    pub fn dedupe_fts_index(&self) -> NubiResult<usize> {
        self.db.with_conn(|conn| {
            let removed = conn.execute(
                "DELETE FROM cognitive_memories_fts
                 WHERE rowid NOT IN (
                     SELECT MIN(rowid) FROM cognitive_memories_fts GROUP BY memory_id
                 )",
                [],
            )?;
            Ok(removed)
        })
    }

    fn persist_extracted(
        &self,
        memory_type: MemoryType,
        category: &str,
        content: &str,
        tags: Vec<String>,
        importance: i32,
        confidence: f32,
        agent_id: Option<&str>,
        room_id: Option<&str>,
        conversation_id: Option<&str>,
        sentence: &str,
    ) -> NubiResult<Option<CognitiveMemory>> {
        if content.chars().count() > 240 {
            return Ok(None);
        }
        if self.has_similar_memory(content, agent_id)? {
            return Ok(None);
        }
        let stored = self.store_memory(
            memory_type,
            category,
            content,
            tags,
            importance,
            MemorySource::Automatic,
            agent_id,
            room_id,
            conversation_id,
            None,
            confidence,
            vec![],
            json!({"extracted_from": sentence, "extractor": "heuristic"}),
        )?;
        let vector = crate::semantic::local_embedding(&stored.content);
        let _ = self.attach_embedding(&stored.id, &vector, "local-fallback");
        Ok(Some(stored))
    }

    async fn try_extract_preference(
        &self,
        sentence: &str,
        agent_id: Option<&str>,
        room_id: Option<&str>,
        conversation_id: Option<&str>,
    ) -> NubiResult<Option<CognitiveMemory>> {
        let content = format!("Preference observed: {}", sentence.trim());
        self.persist_extracted(
            MemoryType::Semantic,
            "preference",
            &content,
            vec!["preference".to_string(), "auto-extracted".to_string()],
            5,
            0.75,
            agent_id,
            room_id,
            conversation_id,
            sentence,
        )
    }

    async fn try_extract_user_fact(
        &self,
        sentence: &str,
        agent_id: Option<&str>,
        room_id: Option<&str>,
        conversation_id: Option<&str>,
    ) -> NubiResult<Option<CognitiveMemory>> {
        let content = format!("User fact: {}", sentence.trim());
        self.persist_extracted(
            MemoryType::Episodic,
            "user.fact",
            &content,
            vec!["user-fact".to_string(), "auto-extracted".to_string()],
            5,
            0.7,
            agent_id,
            room_id,
            conversation_id,
            sentence,
        )
    }

    async fn try_extract_decision(
        &self,
        sentence: &str,
        agent_id: Option<&str>,
        room_id: Option<&str>,
        conversation_id: Option<&str>,
    ) -> NubiResult<Option<CognitiveMemory>> {
        let content = format!("Decision: {}", sentence.trim());
        self.persist_extracted(
            MemoryType::Semantic,
            "decision",
            &content,
            vec!["decision".to_string(), "auto-extracted".to_string()],
            6,
            0.8,
            agent_id,
            room_id,
            conversation_id,
            sentence,
        )
    }

    /// Learn from task execution (success or failure)
    pub fn learn_from_execution(
        &self,
        task_description: &str,
        tools_used: &[String],
        failure: Option<&NubiError>,
        agent_id: Option<&str>,
        room_id: Option<&str>,
    ) -> NubiResult<CognitiveMemory> {
        // The caller verifies tool results. Never infer success from words on
        // a web page, or save stdout, credentials or provider error bodies.
        crate::storage::reject_secret(task_description)?;
        let task_description: String = task_description.chars().take(320).collect();
        let text_contradiction = if failure.is_none() {
            contradicts_success(&task_description)
        } else {
            None
        };
        let success = failure.is_none() && text_contradiction.is_none();
        let error = failure
            .map(|e| match e {
                NubiError::Network(_) => "network unavailable",
                NubiError::PermissionDenied(_) | NubiError::Security(_) => "access denied",
                NubiError::NotFound(_) => "resource missing",
                NubiError::Validation(_) => "validation failed",
                NubiError::Provider(_) => "provider failure",
                NubiError::Cancelled => "cancelled",
                _ => "tool failure",
            })
            .or(text_contradiction);
        let pattern_type = if success { "success" } else { "failure" };
        let content = format!(
            "{} pattern: {} | Tools: {} | Status: {}",
            pattern_type,
            task_description,
            tools_used.join(", "),
            error.unwrap_or("verified")
        );
        
        let verified = success;
        let tags = vec![
            "learned-pattern".to_string(),
            pattern_type.to_string(),
            if verified { "reusable" } else { "avoid" }.to_string(),
            if verified { "verified" } else { "unverified" }.to_string(),
        ];
        
        self.store_memory(
            MemoryType::Procedural,
            &format!("execution.{}", pattern_type),
            &content,
            tags,
            if success { 6 } else { 5 },
            MemorySource::Learned,
            agent_id,
            room_id,
            None,
            Some(format!("{} pattern for: {}", pattern_type, task_description)),
            if success { 0.8 } else { 0.9 },
            vec![],
            json!({
                "tools_used": tools_used,
                "success": success,
                "verified": verified,
                "error": error,
                "task": task_description
            }),
        )
    }

    /// Goal-level learning, linked to verified evidence. A lesson is recorded as a success
    /// ONLY when the goal finished with at least one verified receipt and none of those
    /// receipts (or the closing summary) contradicts success (non-zero exit, incomplete,
    /// stopped before proof). Everything else is recorded as a failure, or skipped.
    #[allow(clippy::too_many_arguments)]
    pub fn learn_from_goal(
        &self,
        goal: &str,
        goal_id: &str,
        tools_used: &[String],
        receipts: &[String],
        reached_done: bool,
        failure: Option<&str>,
        agent_id: Option<&str>,
        room_id: Option<&str>,
    ) -> NubiResult<Option<CognitiveMemory>> {
        if crate::storage::reject_secret(goal).is_err() {
            return Ok(None);
        }
        let task: String = goal.chars().take(240).collect();
        let contradiction = receipts
            .iter()
            .find_map(|r| contradicts_success(r))
            .map(str::to_string);
        let verified = reached_done
            && failure.is_none()
            && !receipts.is_empty()
            && contradiction.is_none();
        if !verified && failure.is_none() && contradiction.is_none() {
            // Finished without any proof: nothing trustworthy to learn.
            return Ok(None);
        }
        let evidence: Vec<String> = receipts
            .iter()
            .filter(|r| crate::storage::reject_secret(r).is_ok())
            .take(4)
            .map(|r| r.chars().take(140).collect::<String>())
            .collect();
        let kind = if verified { "success" } else { "failure" };
        let reason = failure
            .map(|f| f.chars().take(160).collect::<String>())
            .or(contradiction.clone().map(|c| format!("contradicting evidence: {c}")))
            .unwrap_or_default();
        let content = if verified {
            format!(
                "success pattern: {task} | Tools: {} | Evidence: {}",
                tools_used.join(", "),
                evidence.join(" ; ")
            )
        } else {
            format!(
                "failure pattern: {task} | Tools: {} | Reason: {reason}",
                tools_used.join(", ")
            )
        };
        let tags = vec![
            "learned-pattern".to_string(),
            kind.to_string(),
            if verified { "reusable" } else { "avoid" }.to_string(),
            if verified { "verified" } else { "unverified" }.to_string(),
        ];
        let memory = self.store_memory(
            MemoryType::Procedural,
            &format!("execution.{kind}"),
            &content,
            tags,
            if verified { 6 } else { 5 },
            MemorySource::Learned,
            agent_id,
            room_id,
            None,
            Some(format!("{kind} pattern for: {task}")),
            if verified { 0.8 } else { 0.9 },
            vec![],
            json!({
                "goal_id": goal_id,
                "tools_used": tools_used,
                "success": verified,
                "verified": verified,
                "evidence": evidence,
                "failure_reason": reason,
                "task": task,
            }),
        )?;
        Ok(Some(memory))
    }

    /// Finds legacy lessons that claim success but are contradicted by their own text or
    /// carry no linked evidence, and puts them into review. Nothing is deleted or
    /// rewritten beyond a `review` marker; the audit is idempotent.
    pub fn audit_legacy_lessons(&self) -> NubiResult<usize> {
        let rows: Vec<(String, String, String, String, String)> = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, content, tags_json, metadata_json, category FROM cognitive_memories
                 WHERE memory_type='procedural' OR category LIKE 'execution.%' OR category='procedural.execution'",
            )?;
            let mapped = stmt.query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?;
            let mut out = Vec::new();
            for row in mapped {
                out.push(row?);
            }
            Ok(out)
        })?;
        let mut flagged = 0usize;
        for (id, content, tags_raw, meta_raw, category) in rows {
            let mut meta: Value = serde_json::from_str(&meta_raw).unwrap_or(json!({}));
            if meta.get("review").is_some() {
                continue;
            }
            let lower = content.to_lowercase();
            let claims_success = lower.starts_with("success pattern")
                || lower.starts_with("successful task")
                || category.ends_with("success")
                || meta.get("success").and_then(Value::as_bool) == Some(true);
            if !claims_success {
                continue;
            }
            let has_evidence = meta
                .get("evidence")
                .and_then(Value::as_array)
                .is_some_and(|e| !e.is_empty());
            let meta_unverified = meta.get("verified").and_then(Value::as_bool) == Some(false);
            let meta_nonzero_exit = meta
                .get("exit_code")
                .or_else(|| meta.get("exit"))
                .and_then(Value::as_i64)
                .is_some_and(|code| code != 0);
            let uses_run_command = meta.get("tool").and_then(Value::as_str) == Some("run_command")
                || meta
                    .get("tools_used")
                    .and_then(Value::as_array)
                    .is_some_and(|t| t.iter().any(|v| v.as_str() == Some("run_command")));
            let verified_zero_exit = meta.get("verified").and_then(Value::as_bool) == Some(true)
                && meta
                    .get("exit_code")
                    .or_else(|| meta.get("exit"))
                    .and_then(Value::as_i64)
                    == Some(0);
            let reason = if meta_nonzero_exit {
                Some("Metadata recorded a non-zero exit status".to_string())
            } else if meta_unverified {
                Some("Marked as unverified in recorded metadata".to_string())
            } else if let Some(marker) = contradicts_success(&content) {
                Some(format!("The recorded text contradicts success: {marker}"))
            } else if uses_run_command && !has_evidence && !verified_zero_exit {
                Some("Command lesson without a verified exit status".to_string())
            } else {
                None
            };
            let Some(reason) = reason else { continue };
            meta["review"] = json!({
                "status": "pending",
                "reason": reason,
                "flagged_at": Utc::now().to_rfc3339(),
            });
            let mut tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
            if !tags.iter().any(|t| t == "needs-review") {
                tags.push("needs-review".into());
            }
            self.db.with_conn(|conn| {
                conn.execute(
                    "UPDATE cognitive_memories SET metadata_json=?2, tags_json=?3 WHERE id=?1",
                    params![id, meta.to_string(), serde_json::to_string(&tags)?],
                )?;
                Ok(())
            })?;
            flagged += 1;
        }
        Ok(flagged)
    }

    /// Lessons held for review (pending), newest first. Never filtered by retrieval rules.
    pub fn list_review_memories(&self) -> NubiResult<Vec<CognitiveMemory>> {
        let ids: Vec<String> = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id FROM cognitive_memories WHERE metadata_json LIKE '%\"review\"%' ORDER BY created_at DESC LIMIT 200",
            )?;
            let mapped = stmt.query_map([], |r| r.get::<_, String>(0))?;
            let mut out = Vec::new();
            for row in mapped {
                out.push(row?);
            }
            Ok(out)
        })?;
        let mut out = Vec::new();
        for id in ids {
            if let Some(memory) = self.get_memory(&id)? {
                if memory
                    .metadata
                    .pointer("/review/status")
                    .and_then(Value::as_str)
                    == Some("pending")
                {
                    out.push(memory);
                }
            }
        }
        Ok(out)
    }

    /// `keep=true` confirms the lesson (it becomes retrievable again); `keep=false`
    /// dismisses it from retrieval while preserving the row for audit.
    pub fn resolve_review(&self, id: &str, keep: bool) -> NubiResult<()> {
        let memory = self
            .get_memory(id)?
            .ok_or_else(|| NubiError::NotFound("Memory not found".into()))?;
        let mut meta = memory.metadata.clone();
        if meta.get("review").is_none() {
            return Err(NubiError::Validation("Memory is not under review".into()));
        }
        meta["review"]["status"] = json!(if keep { "confirmed" } else { "dismissed" });
        meta["review"]["resolved_at"] = json!(Utc::now().to_rfc3339());
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE cognitive_memories SET metadata_json=?2 WHERE id=?1",
                params![id, meta.to_string()],
            )?;
            Ok(())
        })
    }

    pub fn attach_embedding(&self, id: &str, vector: &[f32], source: &str) -> NubiResult<()> {
        let raw = serde_json::to_string(vector)?;
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE cognitive_memories SET embedding_json=?2, embedding_source=?3, embedding_id=?3 WHERE id=?1",
                params![id, raw, source],
            )?;
            Ok(())
        })
    }

    pub fn semantic_search(&self, query_vec: &[f32], agent_id: Option<&str>, limit: usize) -> NubiResult<Vec<CognitiveMemory>> {
        let rows = self.query_memories(None, None, agent_id, None, None, None, 400, false)?;
        let mut scored = Vec::new();
        for row in rows {
            let stored: Option<String> = self.db.with_conn(|conn| {
                Ok(conn
                    .query_row(
                        "SELECT embedding_json FROM cognitive_memories WHERE id=?1",
                        params![row.memory.id],
                        |r| r.get(0),
                    )
                    .optional()?)
            })?;
            let vector = stored
                .and_then(|raw| serde_json::from_str::<Vec<f32>>(&raw).ok())
                .unwrap_or_else(|| crate::semantic::local_embedding(&row.memory.content));
            scored.push((crate::semantic::cosine(query_vec, &vector), row.memory));
        }
        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        Ok(scored.into_iter().take(limit).map(|(_, memory)| memory).collect())
    }

    pub async fn store_extracted_facts(
        &self,
        facts: Vec<crate::semantic::ExtractedFact>,
        agent_id: Option<&str>,
        room_id: Option<&str>,
        conversation_id: Option<&str>,
    ) -> NubiResult<Vec<CognitiveMemory>> {
        let mut stored = Vec::new();
        for fact in facts {
            if self.has_similar_memory(&fact.content, agent_id)? {
                continue;
            }
            stored.push(self.store_memory(
                MemoryType::Semantic,
                &fact.category,
                &fact.content,
                vec!["auto-extracted".into(), "provider".into()],
                fact.importance,
                MemorySource::Automatic,
                agent_id,
                room_id,
                conversation_id,
                None,
                0.86,
                vec![],
                json!({"extractor":"provider"}),
            )?);
        }
        Ok(stored)
    }

    /// Get memory profile for export (MEMORY.md, SOUL.md, etc.)
    pub fn get_memory_profile(&self, agent_id: Option<&str>) -> NubiResult<MemoryProfile> {
        let semantic: Vec<CognitiveMemory> = self.query_memories(
            None, Some(MemoryType::Semantic), agent_id, None, None, Some(3), 1000, false
        )?.into_iter().map(|r| r.memory).collect();
        
        let procedural = self.query_memories(
            None, Some(MemoryType::Procedural), agent_id, None, None, Some(3), 1000, false
        )?.into_iter().map(|r| r.memory).collect();
        
        let episodic = self.query_memories(
            None, Some(MemoryType::Episodic), agent_id, None, None, Some(4), 500, false
        )?.into_iter().map(|r| r.memory).collect();
        
        // Get learned patterns
        let patterns = self.query_memories(
            None, Some(MemoryType::Procedural), agent_id, Some("execution"), None, Some(3), 100, false
        )?.into_iter().map(|r| {
            let meta = r.memory.metadata.clone();
            LearnedPattern {
                id: r.memory.id,
                pattern_type: meta.get("success").and_then(|v| v.as_bool()).map(|s| if s { "success" } else { "failure" }).unwrap_or("unknown").to_string(),
                context: meta.get("task").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                trigger: "".to_string(),
                action_sequence: meta.get("tools_used").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default(),
                outcome: r.memory.content,
                confidence: r.memory.confidence,
                usage_count: r.memory.access_count,
                created_at: r.memory.created_at,
                last_used: r.memory.last_accessed,
            }
        }).collect();

        // Get consolidation log
        let consolidation = self.query_memories(
            None, Some(MemoryType::Semantic), None, Some("consolidation"), None, None, 50, false
        )?.into_iter().map(|r| {
            let meta = r.memory.metadata.clone();
            ConsolidationEntry {
                id: r.memory.id,
                timestamp: r.memory.created_at,
                memories_processed: meta.get("memories_processed").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                memories_merged: meta.get("memories_merged").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                memories_archived: meta.get("memories_archived").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                new_patterns: meta.get("new_patterns").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                errors: meta.get("errors").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default(),
            }
        }).collect();

        let user_profile = Self::user_profile_from_memories(&semantic);
        Ok(MemoryProfile {
            user_profile,
            semantic_knowledge: semantic,
            procedural_skills: procedural,
            episodic_highlights: episodic,
            learned_patterns: patterns,
            consolidation_log: consolidation,
            last_consolidation: self.consolidator.last_consolidation.read().unwrap().map(|dt| dt.to_rfc3339()),
            version: 1,
        })
    }

    /// Export memory profiles as markdown files
    pub fn export_memory_files(&self, workspace_path: &Path, agent_id: Option<&str>) -> NubiResult<()> {
        let profile = self.get_memory_profile(agent_id)?;
        
        // MEMORY.md - Consolidated memory
        let memory_md = self.format_memory_md(&profile);
        std::fs::write(workspace_path.join("MEMORY.md"), memory_md)?;

        // USER.md - User knowledge
        let user_md = self.format_user_md(&profile.user_profile);
        std::fs::write(workspace_path.join("USER.md"), user_md)?;

        // AGENTS.md - Operational instructions
        let agents_md = self.format_agents_md();
        std::fs::write(workspace_path.join("AGENTS.md"), agents_md)?;

        // TOOLS.md - Tool documentation
        let tools_md = self.format_tools_md();
        std::fs::write(workspace_path.join("TOOLS.md"), tools_md)?;

        Ok(())
    }

    fn format_memory_md(&self, profile: &MemoryProfile) -> String {
        let mut md = String::new();
        md.push_str("# MEMORY.md — Memória Consolidada do Nubi\n\n");
        md.push_str(&format!("**Versão:** {}  \n", profile.version));
        md.push_str(&format!("**Última Consolidação:** {}  \n\n", profile.last_consolidation.as_deref().unwrap_or("Nunca")));

        md.push_str("## Conhecimento Semântico\n\n");
        for mem in &profile.semantic_knowledge {
            md.push_str(&format!("- **{}** ({}): {}  \n", mem.category, mem.importance, mem.content));
            if let Some(summary) = &mem.summary {
                md.push_str(&format!("  - *Resumo:* {}  \n", summary));
            }
        }

        md.push_str("\n## Habilidades Procedurais\n\n");
        for mem in &profile.procedural_skills {
            md.push_str(&format!("- **{}** ({}): {}  \n", mem.category, mem.importance, mem.content));
        }

        md.push_str("\n## Destaques Episódicos\n\n");
        for mem in &profile.episodic_highlights {
            md.push_str(&format!("- **{}** ({}): {}  \n", mem.category, mem.importance, mem.content));
        }

        md.push_str("\n## Padrões Aprendidos\n\n");
        for pattern in &profile.learned_patterns {
            md.push_str(&format!("- **{}** [{}]: {}  \n", pattern.pattern_type, pattern.confidence, pattern.context));
        }

        md.push_str("\n## Log de Consolidação\n\n");
        for entry in &profile.consolidation_log {
            md.push_str(&format!("- **{}**: {} memórias processadas, {} mescladas, {} arquivadas, {} novos padrões  \n", 
                entry.timestamp, entry.memories_processed, entry.memories_merged, entry.memories_archived, entry.new_patterns));
            for err in &entry.errors {
                md.push_str(&format!("  - ⚠️ {}  \n", err));
            }
        }

        md
    }

    fn user_profile_from_memories(memories: &[CognitiveMemory]) -> UserProfile {
        let mut profile = UserProfile::default();
        for memory in memories {
            let category = memory.category.to_lowercase();
            let content = memory.content.trim();
            if content.is_empty() {
                continue;
            }
            let lower = content.to_lowercase();
            if category.contains("name") && profile.name.is_none() {
                profile.name = Some(content.to_string());
            } else if category.contains("language")
                || lower.contains("portugu")
                || lower.contains("english")
                || lower.contains("idioma")
            {
                if !profile.languages.iter().any(|item| item == content) {
                    profile.languages.push(content.to_string());
                }
            } else if category.contains("preference") || category.contains("style") {
                if profile.response_style.is_none() {
                    profile.response_style = Some(content.to_string());
                } else {
                    profile.communication_notes.push(content.to_string());
                }
            } else if category.contains("goal") {
                profile.goals.push(content.to_string());
            } else if category.contains("interest") {
                profile.interests.push(content.to_string());
            }
        }
        profile.updated_at = Some(Utc::now().to_rfc3339());
        profile
    }

    fn format_user_md(&self, profile: &UserProfile) -> String {
        let mut md = String::new();
        md.push_str("# USER.md — Conhecimento sobre o Usuário\n\n");
        if let Some(name) = &profile.name {
            md.push_str(&format!("- **Nome:** {}  \n", name));
        }
        if let Some(preferred) = &profile.preferred_name {
            md.push_str(&format!("- **Nome Preferido:** {}  \n", preferred));
        }
        if !profile.languages.is_empty() {
            md.push_str(&format!("- **Idiomas:** {}  \n", profile.languages.join(", ")));
        }
        if let Some(style) = &profile.response_style {
            md.push_str(&format!("- **Estilo de Resposta:** {}  \n", style));
        }
        if let Some(length) = &profile.response_length {
            md.push_str(&format!("- **Comprimento Preferido:** {}  \n", length));
        }
        if let Some(fmt) = &profile.formatting_preference {
            md.push_str(&format!("- **Formatação:** {}  \n", fmt));
        }
        if !profile.interests.is_empty() {
            md.push_str(&format!("- **Interesses:** {}  \n", profile.interests.join(", ")));
        }
        if !profile.expertise_areas.is_empty() {
            md.push_str(&format!("- **Áreas de Especialização:** {}  \n", profile.expertise_areas.join(", ")));
        }
        if !profile.goals.is_empty() {
            md.push_str("- **Objetivos:**\n");
            for goal in &profile.goals {
                md.push_str(&format!("  - {}  \n", goal));
            }
        }
        md.push_str("\n*Este arquivo é atualizado automaticamente conforme aprendo sobre você. Você pode editá-lo ou solicitar exclusão de informações a qualquer momento.*\n");
        md
    }

    fn format_agents_md(&self) -> String {
        let mut md = String::new();
        md.push_str("# AGENTS.md — Instruções Operacionais para Agentes\n\n");
        md.push_str("## Fluxo Padrão\n\n");
        md.push_str("1. **Observar** - Entender o contexto e objetivo\n");
        md.push_str("2. **Compreender** - Analisar requisitos e restrições\n");
        md.push_str("3. **Planejar** - Criar plano com ferramentas apropriadas\n");
        md.push_str("4. **Executar** - Agir com verificação contínua\n");
        md.push_str("5. **Verificar** - Confirmar resultados contra objetivo\n");
        md.push_str("6. **Corrigir** - Ajustar curso se necessário\n");
        md.push_str("7. **Aprender** - Registrar padrões para uso futuro\n\n");
        md.push_str("## Seleção de Ferramentas\n\n");
        md.push_str("- Use a ferramenta mais específica para a tarefa\n");
        md.push_str("- Prefira ferramentas nativas sobre workarounds\n");
        md.push_str("- Combine ferramentas quando sinérgico\n\n");
        md.push_str("## Padrões de Recuperação de Erro\n\n");
        md.push_str("- Falha de permissão → Solicitar aprovação ou alternativa\n");
        md.push_str("- Ferramenta indisponível → Tentar fallback ou delegar\n");
        md.push_str("- Resultado inesperado → Verificar, corrigir, repetir\n\n");
        md
    }

    fn format_tools_md(&self) -> String {
        let mut md = String::new();
        md.push_str("# TOOLS.md — Ferramentas Disponíveis e Instruções\n\n");
        md.push_str("## Catálogo de Ferramentas\n\n");
        md.push_str("| Ferramenta | Permissão | Descrição |\n");
        md.push_str("|------------|-----------|-----------|\n");
        md.push_str("| read_file | read_file | Ler arquivos do workspace |\n");
        md.push_str("| write_file | write_file | Escrever arquivos |\n");
        md.push_str("| run_command | terminal_exec | Executar comandos no terminal |\n");
        md.push_str("| browser | browser_inspect | Navegar e interagir com websites |\n");
        md.push_str("| intelligent_search | browser_inspect | Pesquisa multi-engine com resultados agregados |\n");
        md.push_str("| intelligent_navigate | browser_inspect | Navegação Playwright/HTTPS com extração estruturada |\n");
        md.push_str("| intelligent_browser_session | browser_inspect | Sessão persistente do navegador inteligente |\n");
        md.push_str("| intelligent_follow | browser_inspect | Seguir um link HTTPS já encontrado na página atual |\n");
        md.push_str("| intelligent_paginate | browser_inspect | Avançar para a próxima página de resultados |\n");
        md.push_str("| intelligent_scroll | browser_inspect | Rolar a página para carregar conteúdo dinâmico |\n");
        md.push_str("| remember_fact | remember_fact | Armazenar fatos na memória |\n");
        md.push_str("| recall | remember_fact | Recuperar memórias |\n");
        md.push_str("| delegate_task | delegate_task | Delegar tarefas a outros agentes |\n");
        md.push_str("| github_list | github_action | Listar itens do GitHub |\n");
        md.push_str("| mcp_call | mcp_call | Chamar ferramentas MCP |\n");
        md.push_str("\n## Padrões de Uso Aprendidos\n\n");
        md.push_str("*Padrões serão registrados conforme uso.*\n");
        md
    }

    /// Run consolidation (can be called periodically)
    pub async fn run_consolidation(&self) -> NubiResult<ConsolidationEntry> {
        let mut entry = self.consolidator.consolidate().await?;
        match self.learn_from_completed_tasks() {
            Ok(learned) => entry.new_patterns += learned,
            Err(error) => entry
                .errors
                .push(format!("Task learning failed: {error}")),
        }
        Ok(entry)
    }

    fn learn_from_completed_tasks(&self) -> NubiResult<usize> {
        let config = self.config.read().unwrap().clone();
        if !config.enabled {
            return Ok(0);
        }
        let tasks = self.db.list_tasks()?;
        let mut stored = 0usize;
        for task in tasks {
            if stored >= 8 {
                break;
            }
            if task.status != "completed" && task.status != "failed" {
                continue;
            }
            let output = task.output.as_deref().unwrap_or("").trim();
            if output.len() < 8 {
                continue;
            }
            if crate::storage::reject_secret(&task.title).is_err()
                || crate::storage::reject_secret(output).is_err()
            {
                continue;
            }
            let existing = self.query_memories_with(
                Some(&task.title),
                Some(MemoryType::Procedural),
                Some(&task.assigned_agent_id),
                Some("procedural.execution"),
                None,
                None,
                20,
                false,
                true,
            )?;
            if existing.iter().any(|hit| {
                hit.memory.metadata.get("task_id").and_then(Value::as_str) == Some(task.id.as_str())
            }) {
                continue;
            }
            let contradiction = contradicts_success(output);
            let success = task.status == "completed" && contradiction.is_none();
            let content = format!(
                "{} task '{}': {}",
                if success { "Successful" } else { "Failed" },
                task.title.chars().take(80).collect::<String>(),
                output.chars().take(220).collect::<String>()
            );
            self.store_memory(
                MemoryType::Procedural,
                "procedural.execution",
                &content,
                vec!["learned".into(), task.status.clone()],
                if success { 6 } else { 5 },
                MemorySource::Learned,
                Some(&task.assigned_agent_id),
                task.room_id.as_deref(),
                None,
                Some(task.title.clone()),
                if success { 0.8 } else { 0.7 },
                vec![],
                {
                    let mut meta = json!({
                        "task_id": task.id,
                        "task": task.title,
                        "success": success,
                        "tools_used": [],
                        "evidence": [],
                    });
                    if task.status == "completed" && !success {
                        meta["review"] = json!({
                            "status": "pending",
                            "reason": contradiction,
                            "flagged_at": Utc::now().to_rfc3339(),
                        });
                    }
                    meta
                },
            )?;
            stored += 1;
        }
        Ok(stored)
    }

    /// Check if consolidation is due
    pub fn is_consolidation_due(&self) -> bool {
        let config = { self.config.read().unwrap().clone() };
        let last = *self.consolidator.last_consolidation.read().unwrap();
        
        match last {
            Some(last_time) => {
                let interval = Duration::hours(config.consolidation_interval_hours as i64);
                Utc::now() - last_time > interval
            }
            None => true,
        }
    }
}

/// True for lessons that must not influence retrieval: pending or dismissed review.
pub(crate) fn is_withheld_from_retrieval(memory: &CognitiveMemory) -> bool {
    matches!(
        memory
            .metadata
            .pointer("/review/status")
            .and_then(Value::as_str),
        Some("pending") | Some("dismissed")
    )
}

/// Returns the first marker proving that text describing a "success" actually failed,
/// stopped early, or was incomplete (non-zero exit codes included).
pub(crate) fn contradicts_success(text: &str) -> Option<&'static str> {
    let lower = text.to_lowercase();
    // exit=N, exit N, exit: N, "exit":N, [exit N], exit_code=N, exitcode=N
    let bytes = lower.as_bytes();
    let mut from = 0;
    while let Some(pos) = lower[from..].find("exit") {
        let mut i = from + pos + 4;
        if lower[i..].starts_with("_code") || lower[i..].starts_with(" code") {
            i += 5;
        } else if lower[i..].starts_with("code") {
            i += 4;
        }
        let next_from = i;
        while i < bytes.len() && matches!(bytes[i], b'=' | b':' | b' ' | b'"' | b'\\') {
            i += 1;
        }
        let digits_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i > digits_start && lower[digits_start..i].parse::<i64>().is_ok_and(|n| n != 0) {
            return Some("non-zero exit status");
        }
        from = next_from;
    }
    for (needle, label) in [
        ("nonzero", "non-zero exit status"),
        ("non-zero", "non-zero exit status"),
        ("stopped before", "stopped before the objective was proven"),
        ("stopped after", "stopped without new evidence"),
        ("not verified", "result not verified"),
        ("no verified", "no verified evidence"),
        ("step limit reached", "step limit reached"),
        ("interrupted generation", "interrupted"),
        ("exceeded budget", "budget exceeded"),
        ("incomplete", "incomplete result"),
        ("command did not complete", "command did not complete"),
        ("sem evid", "no evidence"),
        ("falhou", "task failed"),
        ("comando falhou", "command failed"),
        ("não conclu", "not completed"),
        ("nao conclu", "not completed"),
        ("incompleto", "incomplete result"),
        ("sem sucesso", "unsuccessful result"),
        ("não verificado", "result not verified"),
        ("nao verificado", "result not verified"),
    ] {
        if lower.contains(needle) {
            return Some(label);
        }
    }
    None
}

/// Filters PT-BR/EN stopwords and short filler tokens before constructing FTS5 queries.
pub(crate) fn fts_meaningful_tokens(query: &str) -> Vec<String> {
    const STOPWORDS: &[&str] = &[
        "de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas", "um", "uma", "uns",
        "umas", "para", "por", "com", "sem", "que", "qual", "quais", "como", "sobre", "entre",
        "mais", "menos", "muito", "muita", "este", "esta", "isso", "isto", "esse", "essa",
        "aqui", "onde", "quando", "porque", "pelo", "pela", "seu", "sua", "seus", "suas",
        "meu", "minha", "meus", "minhas", "você", "voce", "ele", "ela", "eles", "elas",
        "the", "and", "for", "with", "from", "that", "this", "what", "how", "about", "into",
        "your", "you", "our", "are", "was", "were", "has", "have", "had", "not", "but", "can",
        "will", "should", "would", "could", "all", "any", "one", "out", "use", "get",
    ];
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for raw in query.split(|c: char| !c.is_alphanumeric() && c != '_') {
        let cleaned = raw;
        if cleaned.is_empty() {
            continue;
        }
        let is_short_acronym = cleaned.chars().count() == 2
            && cleaned.chars().all(|c| c.is_ascii_uppercase())
            && matches!(cleaned, "IA" | "AI" | "UI" | "UX" | "DB" | "PR" | "CI" | "OS");
        let lower = cleaned.to_lowercase();
        if !is_short_acronym && (lower.chars().count() < 3 || STOPWORDS.contains(&lower.as_str())) {
            continue;
        }
        if seen.insert(lower) {
            out.push(format!("\"{cleaned}\"*"));
            if out.len() >= 12 {
                break;
            }
        }
    }
    out
}

fn normalize_memory_text(value: &str) -> String {
    value
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Memory update structure
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryUpdate {
    pub content: Option<String>,
    pub summary: Option<String>,
    pub tags: Option<Vec<String>>,
    pub importance: Option<i32>,
    pub confidence: Option<f32>,
    pub supersedes: Option<String>,
    pub related_memories: Option<Vec<String>>,
    pub metadata: Option<Value>,
}

pub(crate) fn validate_client_metadata(metadata: &Value) -> NubiResult<()> {
    if ["verified", "success", "evidence", "review"].iter().any(|key| metadata.get(*key).is_some()) {
        return Err(NubiError::PermissionDenied("Execution and review metadata is managed by Nubi".into()));
    }
    Ok(())
}

/// Initialize the cognitive memory tables in the database
pub fn init_cognitive_memory_schema(conn: &Connection) -> NubiResult<()> {
    conn.execute_batch(
        "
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
        ",
    )?;
    Ok(())
}

#[derive(Debug, Deserialize)]
struct ModelMemoryItem {
    #[serde(rename = "type")]
    memory_type: Option<String>,
    category: Option<String>,
    content: String,
    importance: Option<i32>,
    confidence: Option<f32>,
}

#[derive(Debug, Deserialize)]
struct ModelMemoryPayload {
    memories: Vec<ModelMemoryItem>,
}

/// Parses a model JSON payload into candidate memories. Secrets and empty items are dropped.
pub fn parse_model_memories(
    raw: &str,
    agent_id: Option<&str>,
    room_id: Option<&str>,
    conversation_id: Option<&str>,
) -> Vec<CognitiveMemory> {
    let json_slice = extract_json_object(raw).unwrap_or(raw);
    let parsed: ModelMemoryPayload = match serde_json::from_str(json_slice) {
        Ok(value) => value,
        Err(_) => return Vec::new(),
    };
    let now = Utc::now().to_rfc3339();
    parsed
        .memories
        .into_iter()
        .filter_map(|item| {
            let content = item.content.trim().to_string();
            if content.len() < 8 || content.len() > 400 {
                return None;
            }
            if crate::storage::reject_secret(&content).is_err() {
                return None;
            }
            let memory_type = MemoryType::from_str(item.memory_type.as_deref().unwrap_or("semantic"))
                .unwrap_or(MemoryType::Semantic);
            Some(CognitiveMemory {
                id: Uuid::new_v4().to_string(),
                memory_type,
                category: item
                    .category
                    .unwrap_or_else(|| "semantic.extracted".into())
                    .chars()
                    .take(80)
                    .collect(),
                content,
                summary: None,
                tags: vec!["auto-extracted".into(), "model".into()],
                importance: item.importance.unwrap_or(5).clamp(1, 10),
                source: MemorySource::Automatic,
                agent_id: agent_id.map(ToString::to_string),
                room_id: room_id.map(ToString::to_string),
                conversation_id: conversation_id.map(ToString::to_string),
                created_at: now.clone(),
                updated_at: now.clone(),
                last_accessed: None,
                access_count: 0,
                embedding_id: None,
                confidence: item.confidence.unwrap_or(0.75).clamp(0.0, 1.0),
                supersedes: None,
                related_memories: vec![],
                metadata: json!({"extractor": "model"}),
            })
        })
        .take(8)
        .collect()
}

fn extract_json_object(raw: &str) -> Option<&str> {
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    (end > start).then_some(&raw[start..=end])
}

pub const MEMORY_EXTRACTION_PROMPT: &str = "Extract durable facts from the user message. Return JSON only, no markdown. Schema: {\"memories\":[{\"type\":\"semantic|episodic|procedural\",\"category\":\"short.label\",\"content\":\"fact\",\"importance\":1-10,\"confidence\":0-1}]}. Keep only stable preferences, identity, project decisions, and reusable procedures. Skip greetings, temporary requests, secrets, passwords, tokens, and credentials. If nothing should be stored, return {\"memories\":[]}.";

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_cognitive_memory_schema() {
        let tmp = tempdir().unwrap();
        let conn = Connection::open(tmp.path().join("test.sqlite")).unwrap();
        init_cognitive_memory_schema(&conn).unwrap();
        
        // Verify tables exist
        let tables: Vec<String> = conn.prepare("SELECT name FROM sqlite_master WHERE type='table'")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        
        assert!(tables.contains(&"cognitive_memories".to_string()));
        assert!(tables.contains(&"cognitive_memories_fts".to_string()));
    }

    #[test]
    fn test_memory_type_serialization() {
        assert_eq!(MemoryType::Episodic.as_str(), "episodic");
        assert_eq!(MemoryType::Semantic.as_str(), "semantic");
        assert_eq!(MemoryType::Procedural.as_str(), "procedural");
        
        assert_eq!(MemoryType::from_str("episodic"), Some(MemoryType::Episodic));
        assert_eq!(MemoryType::from_str("semantic"), Some(MemoryType::Semantic));
        assert_eq!(MemoryType::from_str("procedural"), Some(MemoryType::Procedural));
        assert_eq!(MemoryType::from_str("invalid"), None);
    }

    #[test]
    fn tool_lessons_preserve_legacy_rows_without_replaying_payloads() {
        let tmp = tempdir().unwrap();
        let workspaces = crate::workspace::WorkspaceManager::new(tmp.path()).unwrap();
        let db = std::sync::Arc::new(crate::storage::Database::open(&tmp.path().join("nubi.sqlite"), &workspaces).unwrap());
        let manager = CognitiveMemoryManager::new(db.clone(), None);
        let legacy = format!("success pattern: localizar | Tools: browser | Outcome: {}", "nuvem ".repeat(16000));
        let saved = manager.store_memory(
            MemoryType::Procedural, "execution.success", &legacy, vec!["verified".into()],
            6, MemorySource::Learned, None, None, None, None, 0.8, vec![],
            json!({"old_result":"private payload"}),
        ).unwrap();
        let prompt = manager.memories_for_prompt("localizar", None, 8).unwrap();
        let lesson = prompt.iter().find(|m| m.id == saved.id).unwrap();
        assert_eq!(lesson.content, "success pattern: localizar | Tools: browser");
        assert!(lesson.metadata.is_null());
        let original: String = db.with_conn(|conn| Ok(conn.query_row(
            "SELECT content FROM cognitive_memories WHERE id=?1", params![saved.id], |row| row.get(0),
        )?)).unwrap();
        // store_memory trims surrounding whitespace at insertion time.
        assert!(original == saved.content && original == legacy.trim_end());
        let failed = manager.learn_from_execution(
            "ler página", &["browser".into()], Some(&NubiError::Provider("private payload".into())),
            None, None,
        ).unwrap();
        assert!(!serde_json::to_string(&failed).unwrap().contains("private payload"));
        assert!(failed.tags.iter().any(|t| t == "avoid"));
    }

    #[test]
    fn store_memory_writes_one_fts_row_and_skips_duplicate_facts() {
        let tmp = tempdir().unwrap();
        let workspaces = crate::workspace::WorkspaceManager::new(tmp.path()).unwrap();
        let db = std::sync::Arc::new(crate::storage::Database::open(&tmp.path().join("nubi.sqlite"), &workspaces).unwrap());
        let manager = CognitiveMemoryManager::new(db.clone(), None);
        manager
            .store_memory(
                MemoryType::Semantic,
                "preference",
                "Preference observed: Prefiro respostas curtas no chat",
                vec!["preference".into()],
                4,
                MemorySource::Automatic,
                None,
                None,
                None,
                None,
                0.7,
                vec![],
                json!({}),
            )
            .unwrap();
        let (rows, fts): (i64, i64) = db
            .with_conn(|conn| {
                Ok((
                    conn.query_row("SELECT COUNT(*) FROM cognitive_memories", [], |r| r.get(0))?,
                    conn.query_row("SELECT COUNT(*) FROM cognitive_memories_fts", [], |r| r.get(0))?,
                ))
            })
            .unwrap();
        assert_eq!(rows, 1);
        assert_eq!(fts, 1);
        assert!(manager
            .has_similar_memory("Preference observed: Prefiro respostas curtas no chat", None)
            .unwrap());
        let prompt = manager.memories_for_prompt("respostas curtas", None, 6).unwrap();
        assert!(prompt.iter().any(|m| m.content.contains("respostas curtas")));
    }

    #[test]
    fn parse_model_memories_keeps_facts_and_drops_secrets() {
        let raw = r#"```json
        {"memories":[
          {"type":"semantic","category":"preference.language","content":"Prefers replies in Portuguese","importance":6,"confidence":0.9},
          {"type":"semantic","category":"secret","content":"api_key=sk-proj-secret","importance":9,"confidence":0.9}
        ]}
        ```"#;
        let memories = parse_model_memories(raw, None, Some("room"), Some("room"));
        assert_eq!(memories.len(), 1);
        assert_eq!(memories[0].content, "Prefers replies in Portuguese");
        assert_eq!(memories[0].metadata["extractor"], "model");
    }
}
