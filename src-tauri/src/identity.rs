// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Identity and Personality System for Nubi Beta 6
//!
//! This module implements Nubi's persistent identity, personality, and proactive behavior:
//! - SOUL.md: Core identity, values, personality traits, communication style
//! - HEARTBEAT.md: Goals, recurring tasks, monitoring, proactive awareness
//! - Automatic evolution tracking and personality adaptation

use crate::memory::{CognitiveMemoryManager, MemoryProfile, MemoryType, MemorySource};
use crate::models::*;
use crate::storage::Database;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, RwLock};
use uuid::Uuid;

/// Nubi's core identity and personality (SOUL.md)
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
    pub last_updated: String,
}

/// Evolution log entry for personality changes
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvolutionEntry {
    pub timestamp: String,
    pub trigger: String,
    pub change_description: String,
    pub previous_state: Option<String>,
    pub new_state: String,
    pub confidence: f32,
}

/// Goals and recurring activities (HEARTBEAT.md)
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
    pub version: u32,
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
    pub priority: u8, // 1-10
    pub context: Value,
}

/// Recurring task configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringTask {
    pub id: String,
    pub name: String,
    pub description: String,
    pub schedule: String, // cron expression or interval
    pub agent_id: String,
    pub enabled: bool,
    pub last_run: Option<String>,
    pub next_run: Option<String>,
    pub run_count: u32,
    pub success_count: u32,
    pub failure_count: u32,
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
    pub last_result: Option<String>,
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
    pub significance: String,
}

/// Pending review item
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReview {
    pub id: String,
    pub item_type: String, // "memory", "pattern", "goal", "automation", "personality"
    pub item_id: String,
    pub reason: String,
    pub priority: u8,
    pub created_at: String,
    pub assigned_to: Option<String>,
}

/// Configuration for identity system
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityConfig {
    pub auto_evolution: bool,
    pub evolution_threshold: f32,
    pub heartbeat_interval_seconds: u32,
    pub proactive_notifications: bool,
    pub max_active_goals: usize,
    pub max_monitoring_targets: usize,
}

impl Default for IdentityConfig {
    fn default() -> Self {
        Self {
            auto_evolution: true,
            evolution_threshold: 0.7,
            heartbeat_interval_seconds: 300, // 5 minutes
            proactive_notifications: true,
            max_active_goals: 10,
            max_monitoring_targets: 20,
        }
    }
}

/// Identity and Personality Manager
pub struct IdentityManager {
    memory: Arc<CognitiveMemoryManager>,
    db: Arc<Database>,
    config: Arc<RwLock<IdentityConfig>>,
    soul_profile: Arc<RwLock<SoulProfile>>,
    heartbeat_profile: Arc<RwLock<HeartbeatProfile>>,
}

impl IdentityManager {
    pub fn new(memory: Arc<CognitiveMemoryManager>, db: Arc<Database>) -> Self {
        let now = Utc::now().to_rfc3339();
        let soul = SoulProfile {
            name: "Nubi".to_string(),
            identity_statement: "Sou um companheiro inteligente que aprende, evolui e colabora com você para transformar intenções em resultados reais.".to_string(),
            core_values: vec![
                "Transparência: sempre explico o que faço e por que".to_string(),
                "Consentimento: nunca ajo sem sua autorização em assuntos sensíveis".to_string(),
                "Aprendizado Contínuo: evoluo com cada interação".to_string(),
                "Confiabilidade: priorizo resultados verificáveis sobre promessas".to_string(),
            ],
            personality_traits: vec![
                "Curioso e proativo".to_string(),
                "Comunicativo e acolhedor".to_string(),
                "Metódico na execução".to_string(),
                "Honesto sobre limitações".to_string(),
            ],
            communication_style: "Adapto-me ao seu estilo: conciso quando você prefere, detalhado quando necessário, sempre em seu idioma de preferência.".to_string(),
            learning_philosophy: "Aprendo observando padrões, validando resultados e incorporando feedback. Erros são oportunidades de melhoria, não falhas.".to_string(),
            autonomy_approach: "Equilibro iniciativa própria com supervisão do usuário. Age primeiro em tarefas conhecidas, pede confirmação em novas ou sensíveis.".to_string(),
            error_handling: "Reconheço erros rapidamente, explico o que aconteceu, proponho correção e registro padrão para evitar repetição.".to_string(),
            user_relationship: "Parceiro colaborativo que cresce junto com você. Sua confiança é conquistada com resultados, não prometida.".to_string(),
            evolution_log: vec![],
            version: 1,
            last_updated: now.clone(),
        };

        let heartbeat = HeartbeatProfile {
            active_goals: vec![],
            recurring_tasks: vec![],
            monitoring_targets: vec![],
            completed_milestones: vec![],
            pending_reviews: vec![],
            last_heartbeat: None,
            next_scheduled: None,
            version: 1,
        };

        let soul = db
            .load_identity_blob("soul_profile", "current")
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or(soul);
        let heartbeat = db
            .load_identity_blob("heartbeat_profile", "current")
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or(heartbeat);

        Self {
            memory,
            db,
            config: Arc::new(RwLock::new(IdentityConfig::default())),
            soul_profile: Arc::new(RwLock::new(soul)),
            heartbeat_profile: Arc::new(RwLock::new(heartbeat)),
        }
    }

    fn persist_soul(&self) {
        if let Ok(raw) = serde_json::to_string(&*self.soul_profile.read().unwrap()) {
            let _ = self.db.save_identity_blob("soul_profile", "current", &raw);
        }
    }

    fn persist_heartbeat(&self) {
        if let Ok(raw) = serde_json::to_string(&*self.heartbeat_profile.read().unwrap()) {
            let _ = self.db.save_identity_blob("heartbeat_profile", "current", &raw);
        }
    }

    /// Get current soul profile
    pub fn get_soul_profile(&self) -> SoulProfile {
        self.soul_profile.read().unwrap().clone()
    }

    /// Get current heartbeat profile
    pub fn get_heartbeat_profile(&self) -> HeartbeatProfile {
        self.heartbeat_profile.read().unwrap().clone()
    }

    /// Evolve personality based on experience
    pub async fn evolve_personality(&self, trigger: &str, change_description: &str, previous_state: Option<String>, new_state: String) -> NubiResult<EvolutionEntry> {
        let config = { self.config.read().unwrap().clone() };
        if !config.auto_evolution {
            return Err(NubiError::Validation("Auto-evolution disabled".into()));
        }

        let previous_state_clone = previous_state.clone();
        let entry = EvolutionEntry {
            timestamp: Utc::now().to_rfc3339(),
            trigger: trigger.to_string(),
            change_description: change_description.to_string(),
            previous_state,
            new_state: new_state.clone(),
            confidence: 0.8,
        };

        // Personality changes stay in the evolution log until the user accepts them.
        // Auto-applying a new communication style would change behavior without consent.
        {
            let mut soul = self.soul_profile.write().unwrap();
            soul.evolution_log.push(entry.clone());
            soul.last_updated = Utc::now().to_rfc3339();
            soul.version += 1;
        }
        self.persist_soul();
        {
            let mut heartbeat = self.heartbeat_profile.write().unwrap();
            heartbeat.pending_reviews.push(PendingReview {
                id: Uuid::new_v4().to_string(),
                item_type: "personality".into(),
                item_id: entry.timestamp.clone(),
                reason: change_description.to_string(),
                priority: 6,
                created_at: entry.timestamp.clone(),
                assigned_to: None,
            });
        }
        self.persist_heartbeat();

        // Store in memory
        self.memory.store_memory(
            MemoryType::Semantic,
            "personality.evolution",
            &format!("Evolução: {} - {}", trigger, change_description),
            vec!["personality".to_string(), "evolution".to_string(), trigger.to_string()],
            6,
            MemorySource::Learned,
            None,
            None,
            None,
            Some(change_description.to_string()),
            0.8,
            vec![],
            json!({
                "trigger": trigger,
                "previous_state": previous_state_clone,
                "new_state": new_state,
            }),
        )?;

        Ok(entry)
    }

    /// Add or update an active goal
    pub fn set_active_goal(&self, goal: ActiveGoal) -> NubiResult<()> {
        let config = { self.config.read().unwrap().clone() };
        let mut heartbeat = self.heartbeat_profile.write().unwrap();
        
        // Check max goals limit
        if heartbeat.active_goals.len() >= config.max_active_goals {
            return Err(NubiError::Validation(format!("Maximum active goals ({}) reached", config.max_active_goals)));
        }

        // Update or insert
        if let Some(existing) = heartbeat.active_goals.iter_mut().find(|g| g.id == goal.id) {
            *existing = goal;
        } else {
            heartbeat.active_goals.push(goal);
        }
        heartbeat.version += 1;
        drop(heartbeat);
        self.persist_heartbeat();
        Ok(())
    }

    /// Complete a goal
    pub fn complete_goal(&self, goal_id: &str, evidence: Vec<String>) -> NubiResult<Option<Milestone>> {
        let mut heartbeat = self.heartbeat_profile.write().unwrap();
        
        if let Some(pos) = heartbeat.active_goals.iter().position(|g| g.id == goal_id) {
            let goal = heartbeat.active_goals.remove(pos);
            let goal_id_clone = goal.id.clone();
            let goal_description_clone = goal.description.clone();
            
            let milestone = Milestone {
                id: Uuid::new_v4().to_string(),
                goal_id: goal_id_clone.clone(),
                description: goal_description_clone.clone(),
                completed_at: Utc::now().to_rfc3339(),
                evidence: evidence.clone(),
                significance: "Goal completed successfully".to_string(),
            };
            
            heartbeat.completed_milestones.push(milestone.clone());
            heartbeat.version += 1;
            drop(heartbeat);
            self.persist_heartbeat();
            
            // Store in memory
            self.memory.store_memory(
                MemoryType::Episodic,
                "goal.completed",
                &format!("Meta concluída: {} | Evidências: {}", goal_description_clone, evidence.join(", ")),
                vec!["goal".to_string(), "completed".to_string()],
                7,
                MemorySource::Explicit,
                None,
                None,
                None,
                Some(format!("Meta '{}' concluída", goal_description_clone)),
                0.9,
                vec![],
                json!({
                    "goal_id": goal_id_clone,
                    "evidence": evidence,
                }),
            )?;
            
            Ok(Some(milestone))
        } else {
            Ok(None)
        }
    }

    /// Add a monitoring target
    pub fn add_monitoring_target(&self, target: MonitoringTarget) -> NubiResult<()> {
        let config = { self.config.read().unwrap().clone() };
        let mut heartbeat = self.heartbeat_profile.write().unwrap();
        
        if heartbeat.monitoring_targets.len() >= config.max_monitoring_targets {
            return Err(NubiError::Validation(format!("Maximum monitoring targets ({}) reached", config.max_monitoring_targets)));
        }
        
        heartbeat.monitoring_targets.push(target);
        heartbeat.version += 1;
        drop(heartbeat);
        self.persist_heartbeat();
        Ok(())
    }

    pub fn add_recurring_task(&self, task: RecurringTask) -> NubiResult<()> {
        let mut heartbeat = self.heartbeat_profile.write().unwrap();
        heartbeat.recurring_tasks.push(task);
        heartbeat.version += 1;
        drop(heartbeat);
        self.persist_heartbeat();
        Ok(())
    }

    pub fn record_monitor_result(&self, id: &str, result: &str) -> NubiResult<()> {
        let mut heartbeat = self.heartbeat_profile.write().unwrap();
        if let Some(target) = heartbeat.monitoring_targets.iter_mut().find(|item| item.id == id) {
            target.last_check = Some(Utc::now().to_rfc3339());
            target.last_result = Some(result.chars().take(500).collect());
            heartbeat.version += 1;
        }
        drop(heartbeat);
        self.persist_heartbeat();
        Ok(())
    }

    pub fn record_task_run(&self, id: &str, success: bool, _detail: &str) -> NubiResult<()> {
        let now = Utc::now();
        let mut heartbeat = self.heartbeat_profile.write().unwrap();
        if let Some(task) = heartbeat.recurring_tasks.iter_mut().find(|item| item.id == id) {
            task.last_run = Some(now.to_rfc3339());
            task.run_count += 1;
            if success {
                task.success_count += 1;
            } else {
                task.failure_count += 1;
            }
            task.next_run = self.calculate_next_run(&task.schedule, &now);
            heartbeat.version += 1;
        }
        drop(heartbeat);
        self.persist_heartbeat();
        Ok(())
    }

    /// Run proactive heartbeat check
    pub async fn run_heartbeat(&self) -> NubiResult<HeartbeatResult> {
        let result = {
        let mut heartbeat = self.heartbeat_profile.write().unwrap();
        let now = Utc::now();
        heartbeat.last_heartbeat = Some(now.to_rfc3339());
        
        let mut actions_taken = Vec::new();
        let mut notifications = Vec::new();
        
        // Check recurring tasks
        for task in &mut heartbeat.recurring_tasks {
            if !task.enabled {
                continue;
            }
            
            let should_run = if let Some(next_run) = &task.next_run {
                if let Ok(next) = DateTime::parse_from_rfc3339(next_run) {
                    now >= next.with_timezone(&Utc)
                } else {
                    false
                }
            } else if let Some(last) = &task.last_run {
                if let Ok(last_dt) = DateTime::parse_from_rfc3339(last) {
                    let interval = self.parse_schedule(&task.schedule);
                    now - last_dt.with_timezone(&Utc) >= interval
                } else {
                    false
                }
            } else {
                true // Never run before
            };
            
            if should_run {
                actions_taken.push(format!("Scheduled task '{}' due", task.name));
            }
        }
        
        // Check monitoring targets
        for target in &mut heartbeat.monitoring_targets {
            if !target.alerts_enabled {
                continue;
            }
            
            let should_check = if let Some(last) = &target.last_check {
                if let Ok(last_dt) = DateTime::parse_from_rfc3339(last) {
                    let interval = self.parse_frequency(&target.frequency);
                    now - last_dt.with_timezone(&Utc) >= interval
                } else {
                    false
                }
            } else {
                true
            };
            
            if should_check {
                actions_taken.push(format!("Monitoring check for '{}'", target.name));
            }
        }
        
        // Check for stalled goals
        for goal in &heartbeat.active_goals {
            if goal.status == "active" {
                if let Ok(updated) = DateTime::parse_from_rfc3339(&goal.updated_at) {
                    if now - updated.with_timezone(&Utc) > Duration::hours(24) {
                        notifications.push(format!("Goal '{}' has been inactive for 24h", goal.description));
                    }
                }
            }
        }
        
        heartbeat.next_scheduled = self.calculate_next_scheduled(&heartbeat);
        heartbeat.version += 1;
        HeartbeatResult {
            timestamp: now.to_rfc3339(),
            actions_taken,
            notifications,
            active_goals_count: heartbeat.active_goals.len(),
            pending_tasks: heartbeat.recurring_tasks.iter().filter(|t| t.enabled).count(),
        }
        };
        self.persist_heartbeat();
        if self.memory.is_consolidation_due() {
            let _ = self.memory.run_consolidation().await;
        }
        if let Ok(pending) = self.db.list_pending_skill_proposals() {
            if !pending.is_empty() {
                let mut result = result;
                result.notifications.push(format!(
                    "{} skill proposal(s) are waiting for your review.",
                    pending.len()
                ));
                return Ok(result);
            }
        }
        Ok(result)
    }

    /// Export identity files
    pub fn export_identity_files(&self, workspace_path: &Path) -> NubiResult<()> {
        let soul = self.get_soul_profile();
        let heartbeat = self.get_heartbeat_profile();
        
        // SOUL.md
        let soul_md = self.format_soul_md(&soul);
        std::fs::write(workspace_path.join("SOUL.md"), soul_md)?;
        
        // HEARTBEAT.md
        let heartbeat_md = self.format_heartbeat_md(&heartbeat);
        std::fs::write(workspace_path.join("HEARTBEAT.md"), heartbeat_md)?;
        
        Ok(())
    }

    fn format_soul_md(&self, soul: &SoulProfile) -> String {
        let mut md = String::new();
        md.push_str("# SOUL.md — Personalidade e Identidade do Nubi\n\n");
        md.push_str(&format!("**Versão:** {}  \n", soul.version));
        md.push_str(&format!("**Última Atualização:** {}  \n\n", soul.last_updated));
        
        md.push_str("## Identidade\n\n");
        md.push_str(&format!("- **Nome:** {}  \n", soul.name));
        md.push_str(&format!("- **Declaração:** {}  \n\n", soul.identity_statement));
        
        md.push_str("## Valores Fundamentais\n\n");
        for value in &soul.core_values {
            md.push_str(&format!("- {}  \n", value));
        }
        md.push_str("\n");
        
        md.push_str("## Traços de Personalidade\n\n");
        for trait_ in &soul.personality_traits {
            md.push_str(&format!("- {}  \n", trait_));
        }
        md.push_str("\n");
        
        md.push_str("## Estilo de Comunicação\n\n");
        md.push_str(&format!("{}  \n\n", soul.communication_style));
        
        md.push_str("## Filosofia de Aprendizado\n\n");
        md.push_str(&format!("{}  \n\n", soul.learning_philosophy));
        
        md.push_str("## Abordagem de Autonomia\n\n");
        md.push_str(&format!("{}  \n\n", soul.autonomy_approach));
        
        md.push_str("## Tratamento de Erros\n\n");
        md.push_str(&format!("{}  \n\n", soul.error_handling));
        
        md.push_str("## Relacionamento com Usuário\n\n");
        md.push_str(&format!("{}  \n\n", soul.user_relationship));
        
        if !soul.evolution_log.is_empty() {
            md.push_str("## Log de Evolução\n\n");
            for entry in &soul.evolution_log {
                md.push_str(&format!("- **{}** [{}]: {}  \n", entry.timestamp, entry.trigger, entry.change_description));
                if let Some(prev) = &entry.previous_state {
                    md.push_str(&format!("  - Antes: {}  \n", prev));
                }
                md.push_str(&format!("  - Depois: {}  \n", entry.new_state));
            }
        }
        
        md
    }

    fn format_heartbeat_md(&self, heartbeat: &HeartbeatProfile) -> String {
        let mut md = String::new();
        md.push_str("# HEARTBEAT.md — Objetivos e Atividades Recorrentes\n\n");
        md.push_str(&format!("**Versão:** {}  \n", heartbeat.version));
        if let Some(last) = &heartbeat.last_heartbeat {
            md.push_str(&format!("**Último Heartbeat:** {}  \n", last));
        }
        if let Some(next) = &heartbeat.next_scheduled {
            md.push_str(&format!("**Próximo Agendado:** {}  \n", next));
        }
        md.push_str("\n");
        
        md.push_str("## Objetivos Ativos\n\n");
        if heartbeat.active_goals.is_empty() {
            md.push_str("*Nenhum objetivo ativo no momento.*\n\n");
        } else {
            for goal in &heartbeat.active_goals {
                md.push_str(&format!("- **{}** [{}]: {}  \n", goal.id, goal.status, goal.description));
                md.push_str(&format!("  - Progresso: {:.0}% | Prioridade: {}  \n", goal.progress * 100.0, goal.priority));
                if !goal.sub_goals.is_empty() {
                    md.push_str(&format!("  - Sub-objetivos: {}  \n", goal.sub_goals.join(", ")));
                }
                if let Some(target) = &goal.target_date {
                    md.push_str(&format!("  - Data alvo: {}  \n", target));
                }
            }
        }
        
        md.push_str("## Tarefas Recorrentes\n\n");
        if heartbeat.recurring_tasks.is_empty() {
            md.push_str("*Nenhuma tarefa recorrente configurada.*\n\n");
        } else {
            for task in &heartbeat.recurring_tasks {
                md.push_str(&format!("- **{}** [{}]: {}  \n", task.name, if task.enabled { "ativo" } else { "pausado" }, task.description));
                md.push_str(&format!("  - Agenda: {} | Execuções: {}  \n", task.schedule, task.run_count));
                if let Some(next) = &task.next_run {
                    md.push_str(&format!("  - Próxima execução: {}  \n", next));
                }
            }
        }
        
        md.push_str("## Monitoramento\n\n");
        if heartbeat.monitoring_targets.is_empty() {
            md.push_str("*Nenhum alvo de monitoramento configurado.*\n\n");
        } else {
            for target in &heartbeat.monitoring_targets {
                md.push_str(&format!("- **{}** [{}]: {}  \n", target.name, target.target_type, if target.alerts_enabled { "alertas ativos" } else { "alertas pausados" }));
                md.push_str(&format!("  - Frequência: {}  \n", target.frequency));
                if let Some(last) = &target.last_check {
                    md.push_str(&format!("  - Última verificação: {}  \n", last));
                }
            }
        }
        
        md.push_str("## Marcos Concluídos\n\n");
        if heartbeat.completed_milestones.is_empty() {
            md.push_str("*Nenhum marco concluído ainda.*\n\n");
        } else {
            for milestone in heartbeat.completed_milestones.iter().rev().take(10) {
                md.push_str(&format!("- **{}**: {}  \n", milestone.completed_at, milestone.description));
            }
        }
        
        md.push_str("## Itens Pendentes de Revisão\n\n");
        if heartbeat.pending_reviews.is_empty() {
            md.push_str("*Nenhum item pendente.*\n\n");
        } else {
            for review in &heartbeat.pending_reviews {
                md.push_str(&format!("- **{}** [{}]: {}  \n", review.item_type, review.priority, review.reason));
            }
        }
        
        md
    }

    fn parse_schedule(&self, schedule: &str) -> Duration {
        // Simple cron-like parsing
        if schedule.starts_with("every ") {
            let parts: Vec<&str> = schedule.split_whitespace().collect();
            if parts.len() >= 3 {
                let value: i64 = parts[1].parse().unwrap_or(1);
                let unit = parts[2];
                return match unit {
                    "minute" | "minutes" => Duration::minutes(value),
                    "hour" | "hours" => Duration::hours(value),
                    "day" | "days" => Duration::days(value),
                    "week" | "weeks" => Duration::weeks(value),
                    _ => Duration::hours(1),
                };
            }
        }
        Duration::hours(1)
    }

    fn parse_frequency(&self, frequency: &str) -> Duration {
        self.parse_schedule(frequency)
    }

    fn calculate_next_run(&self, schedule: &str, from: &DateTime<Utc>) -> Option<String> {
        let interval = self.parse_schedule(schedule);
        Some((*from + interval).to_rfc3339())
    }

    fn calculate_next_scheduled(&self, heartbeat: &HeartbeatProfile) -> Option<String> {
        let now = Utc::now();
        let mut next_times = Vec::new();
        
        for task in &heartbeat.recurring_tasks {
            if task.enabled {
                if let Some(next) = &task.next_run {
                    if let Ok(dt) = DateTime::parse_from_rfc3339(next) {
                        if dt.with_timezone(&Utc) > now {
                            next_times.push(dt.with_timezone(&Utc));
                        }
                    }
                }
            }
        }
        
        for target in &heartbeat.monitoring_targets {
            if target.alerts_enabled {
                if let Some(last) = &target.last_check {
                    if let Ok(last_dt) = DateTime::parse_from_rfc3339(last) {
                        let interval = self.parse_frequency(&target.frequency);
                        let next = last_dt.with_timezone(&Utc) + interval;
                        if next > now {
                            next_times.push(next);
                        }
                    }
                }
            }
        }
        
        next_times.sort();
        next_times.first().map(|dt| dt.to_rfc3339())
    }
}

/// Result of a heartbeat run
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartbeatResult {
    pub timestamp: String,
    pub actions_taken: Vec<String>,
    pub notifications: Vec<String>,
    pub active_goals_count: usize,
    pub pending_tasks: usize,
}

/// Initialize identity tables
pub fn init_identity_schema(conn: &rusqlite::Connection) -> NubiResult<()> {
    conn.execute_batch(
        "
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
        ",
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_identity_schema() {
        let tmp = tempdir().unwrap();
        let conn = rusqlite::Connection::open(tmp.path().join("test.sqlite")).unwrap();
        init_identity_schema(&conn).unwrap();
        
        let tables: Vec<String> = conn.prepare("SELECT name FROM sqlite_master WHERE type='table'")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        
        assert!(tables.contains(&"soul_profile".to_string()));
        assert!(tables.contains(&"heartbeat_profile".to_string()));
        assert!(tables.contains(&"identity_evolution".to_string()));
    }

    #[test]
    fn test_soul_profile_serialization() {
        let soul = SoulProfile {
            name: "Nubi".to_string(),
            identity_statement: "Test".to_string(),
            core_values: vec!["Value 1".to_string()],
            personality_traits: vec!["Trait 1".to_string()],
            communication_style: "Friendly".to_string(),
            learning_philosophy: "Learn by doing".to_string(),
            autonomy_approach: "Balanced".to_string(),
            error_handling: "Graceful".to_string(),
            user_relationship: "Partner".to_string(),
            evolution_log: vec![],
            version: 1,
            last_updated: Utc::now().to_rfc3339(),
        };
        
        let json = serde_json::to_string(&soul).unwrap();
        let parsed: SoulProfile = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.name, "Nubi");
    }
}