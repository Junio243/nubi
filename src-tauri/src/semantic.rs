// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Provider-backed semantic memory: embeddings and fact extraction when the
//! configured adapter can do it, with a deterministic local fallback.

use crate::models::*;
use crate::providers::{execute_provider_turn, ChatTurn};
use crate::security::CredentialVault;
use serde_json::{json, Value};
use std::path::Path;

pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0;
    let mut na = 0.0;
    let mut nb = 0.0;
    for (x, y) in a.iter().zip(b) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    if na == 0.0 || nb == 0.0 {
        0.0
    } else {
        dot / (na.sqrt() * nb.sqrt())
    }
}

pub fn local_embedding(text: &str) -> Vec<f32> {
    let mut vec = vec![0.0f32; 64];
    for token in text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.len() > 1)
    {
        let mut hash = 2166136261u32;
        for byte in token.as_bytes() {
            hash ^= *byte as u32;
            hash = hash.wrapping_mul(16777619);
        }
        vec[(hash as usize) % 64] += 1.0;
    }
    let norm = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 0.0 {
        for value in &mut vec {
            *value /= norm;
        }
    }
    vec
}

pub async fn embed_text(
    provider: &ProviderConfig,
    vault: &CredentialVault,
    text: &str,
) -> (Vec<f32>, &'static str) {
    match embed_with_provider(provider, vault, text).await {
        Ok(vector) if !vector.is_empty() => (vector, "provider"),
        _ => (local_embedding(text), "local-fallback"),
    }
}

async fn embed_with_provider(
    provider: &ProviderConfig,
    vault: &CredentialVault,
    text: &str,
) -> NubiResult<Vec<f32>> {
    let secret = vault
        .get_secret(&format!("provider:{}", provider.id))?
        .filter(|s| !s.trim().is_empty());
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| NubiError::Network(e))?;
    let base = provider.base_url.trim().trim_end_matches('/');
    match provider.id.as_str() {
        "ollama" => {
            let body = client
                .post(format!("{base}/api/embeddings"))
                .json(&json!({"model": provider.default_model, "prompt": text}))
                .send()
                .await?
                .error_for_status()?
                .json::<Value>()
                .await?;
            parse_embedding(body.get("embedding"))
        }
        "openai-codex" | "openai-compatible" | "grok" | "lm-studio" | "github-copilot" => {
            let mut request = client
                .post(format!("{base}/embeddings"))
                .json(&json!({"model": embedding_model(provider), "input": text}));
            if let Some(key) = secret.as_deref() {
                request = request.bearer_auth(key);
            }
            let body = request.send().await?.error_for_status()?.json::<Value>().await?;
            parse_embedding(body.pointer("/data/0/embedding"))
        }
        "gemini" => {
            let key = secret.ok_or_else(|| NubiError::Provider("Gemini key missing".into()))?;
            let model = if provider.default_model.contains("embed") {
                provider.default_model.clone()
            } else {
                "text-embedding-004".into()
            };
            let body = client
                .post(format!(
                    "{base}/models/{model}:embedContent?key={key}"
                ))
                .json(&json!({"content": {"parts": [{"text": text}]}}))
                .send()
                .await?
                .error_for_status()?
                .json::<Value>()
                .await?;
            parse_embedding(body.pointer("/embedding/values"))
        }
        _ => Err(NubiError::Provider(
            "This provider has no documented embeddings API".into(),
        )),
    }
}

fn embedding_model(provider: &ProviderConfig) -> String {
    match provider.id.as_str() {
        "openai-codex" | "openai-compatible" => "text-embedding-3-small".into(),
        _ => provider.default_model.clone(),
    }
}

fn parse_embedding(value: Option<&Value>) -> NubiResult<Vec<f32>> {
    let array = value
        .and_then(Value::as_array)
        .ok_or_else(|| NubiError::Provider("Embedding response was empty".into()))?;
    Ok(array
        .iter()
        .filter_map(|v| v.as_f64().map(|n| n as f32))
        .collect())
}

pub async fn extract_facts_with_provider(
    provider: &ProviderConfig,
    vault: &CredentialVault,
    workspace: &Path,
    conversation: &str,
) -> NubiResult<Vec<ExtractedFact>> {
    let prompt = format!(
        "Extract durable facts, preferences and decisions from the conversation. \
         Return ONLY JSON: {{\"facts\":[{{\"category\":\"preference|profile|decision|knowledge\",\"content\":\"...\",\"importance\":1-10}}]}}. \
         Skip secrets, credentials and ephemeral small talk. Conversation:\n{conversation}"
    );
    let turns = vec![
        ChatTurn {
            role: "system".into(),
            content: "You extract structured memory. Reply with JSON only.".into(),
        },
        ChatTurn {
            role: "user".into(),
            content: prompt,
        },
    ];
    let output = execute_provider_turn(
        provider,
        &provider.default_model,
        &turns,
        workspace,
        vault,
        &crate::providers::CancelToken::default(),
        &|_| {},
    )
    .await?;
    parse_facts(&output.content)
}

#[derive(Debug, Clone)]
pub struct ExtractedFact {
    pub category: String,
    pub content: String,
    pub importance: i32,
}

fn parse_facts(raw: &str) -> NubiResult<Vec<ExtractedFact>> {
    let json_text = raw
        .find('{')
        .and_then(|start| raw.rfind('}').map(|end| &raw[start..=end]))
        .unwrap_or(raw);
    let value: Value = serde_json::from_str(json_text).unwrap_or(json!({}));
    let mut facts = Vec::new();
    if let Some(items) = value.get("facts").and_then(Value::as_array) {
        for item in items {
            let content = item
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if content.len() < 8 {
                continue;
            }
            if crate::storage::reject_secret(&content).is_err() {
                continue;
            }
            facts.push(ExtractedFact {
                category: item
                    .get("category")
                    .and_then(Value::as_str)
                    .unwrap_or("knowledge")
                    .to_string(),
                content,
                importance: item
                    .get("importance")
                    .and_then(Value::as_i64)
                    .unwrap_or(5) as i32,
            });
        }
    }
    Ok(facts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_embeddings_rank_related_text_higher() {
        let a = local_embedding("the user prefers short answers in Portuguese");
        let b = local_embedding("prefers short answers");
        let c = local_embedding("compile the rust crate with cargo");
        assert!(cosine(&a, &b) > cosine(&a, &c));
    }

    #[test]
    fn parse_facts_skips_secrets() {
        let facts = parse_facts(
            r#"{"facts":[{"category":"profile","content":"User name is Ada Lovelace","importance":7},{"category":"profile","content":"password=secret","importance":9}]}"#,
        )
        .unwrap();
        assert_eq!(facts.len(), 1);
        assert!(facts[0].content.contains("Ada"));
    }
}
