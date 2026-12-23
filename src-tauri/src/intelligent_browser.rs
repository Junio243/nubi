// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Intelligent browsing on top of the real Playwright session.
//! Search, extraction and citations all read the same live page the user sees.

use crate::models::*;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub title: String,
    pub url: String,
    pub snippet: String,
    pub engines: Vec<String>,
    pub score: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Citation {
    pub url: String,
    pub title: String,
    pub accessed_at: String,
    pub excerpt: String,
    pub verified: bool,
}

pub fn search_url(engine: &str, query: &str) -> NubiResult<String> {
    let q = urlencoding_lite(query);
    Ok(match engine {
        "google" => format!("https://www.google.com/search?q={q}&hl=en"),
        "bing" => format!("https://www.bing.com/search?q={q}"),
        "brave" => format!("https://search.brave.com/search?q={q}"),
        "startpage" => format!("https://www.startpage.com/sp/search?q={q}"),
        _ => format!("https://html.duckduckgo.com/html/?q={q}"),
    })
}

fn urlencoding_lite(value: &str) -> String {
    let mut out = String::new();
    for byte in value.as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

pub fn extract_hits(engine: &str, html: &str) -> Vec<SearchHit> {
    let document = Html::parse_document(html);
    let selector = Selector::parse("a").unwrap();
    let mut hits = Vec::new();
    for node in document.select(&selector) {
        let href = node.value().attr("href").unwrap_or("").trim();
        let title = node.text().collect::<String>().trim().to_string();
        if title.len() < 8 || href.is_empty() {
            continue;
        }
        let url = normalize_result_url(engine, href);
        if !url.starts_with("https://") {
            continue;
        }
        if hits.iter().any(|hit: &SearchHit| hit.url == url) {
            continue;
        }
        hits.push(SearchHit {
            title: title.chars().take(180).collect(),
            url,
            snippet: String::new(),
            engines: vec![engine.to_string()],
            score: 1.0,
        });
        if hits.len() >= 8 {
            break;
        }
    }
    hits
}

fn normalize_result_url(engine: &str, href: &str) -> String {
    if href.starts_with("https://") {
        return href.split('#').next().unwrap_or(href).to_string();
    }
    if engine == "duckduckgo" {
        if let Some(encoded) = href.split("uddg=").nth(1) {
            let decoded = urlencoding_decode(encoded.split('&').next().unwrap_or(encoded));
            if decoded.starts_with("https://") {
                return decoded;
            }
        }
    }
    String::new()
}

fn urlencoding_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = u8::from_str_radix(&value[i + 1..i + 3], 16) {
                out.push(hex);
                i += 3;
                continue;
            }
        }
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub fn merge_hits(groups: Vec<Vec<SearchHit>>) -> Vec<SearchHit> {
    let mut by_url: HashMap<String, SearchHit> = HashMap::new();
    for group in groups {
        for hit in group {
            by_url
                .entry(hit.url.clone())
                .and_modify(|existing| {
                    for engine in &hit.engines {
                        if !existing.engines.contains(engine) {
                            existing.engines.push(engine.clone());
                        }
                    }
                    existing.score = existing.engines.len() as f32;
                })
                .or_insert(hit);
        }
    }
    let mut hits: Vec<_> = by_url.into_values().collect();
    hits.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    hits
}

pub fn extract_page(html: &str, url: &str) -> Value {
    let document = Html::parse_document(html);
    let title = Selector::parse("title")
        .ok()
        .and_then(|sel| document.select(&sel).next())
        .map(|n| n.text().collect::<String>())
        .unwrap_or_default();
    let text = document.root_element().text().collect::<Vec<_>>().join(" ");
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    json!({
        "url": url,
        "title": title.trim(),
        "text": collapsed.chars().take(8000).collect::<String>(),
        "citation": Citation {
            url: url.to_string(),
            title: title.trim().to_string(),
            accessed_at: chrono::Utc::now().to_rfc3339(),
            excerpt: collapsed.chars().take(280).collect(),
            verified: !collapsed.is_empty(),
        }
    })
}

pub async fn intelligent_search(
    workspace: &Path,
    query: &str,
    engines: &[String],
) -> NubiResult<Value> {
    if query.trim().is_empty() {
        return Err(NubiError::Validation("Search query cannot be empty".into()));
    }
    let engines = if engines.is_empty() {
        vec![
            "duckduckgo".into(),
            "bing".into(),
            "brave".into(),
        ]
    } else {
        engines.to_vec()
    };
    let mut groups = Vec::new();
    for engine in engines {
        let url = search_url(&engine, query)?;
        let parsed = reqwest::Url::parse(&url)
            .map_err(|_| NubiError::Validation("Invalid search URL".into()))?;
        if !crate::orchestrator::browser_url_allowed(&parsed) {
            continue;
        }
        let page = crate::browser::run(
            workspace,
            json!({"op":"extract","url": url}),
        )
        .await?;
        let html = page.get("html").and_then(Value::as_str).unwrap_or("");
        groups.push(extract_hits(&engine, html));
    }
    Ok(json!({ "query": query, "results": merge_hits(groups) }))
}

pub async fn intelligent_navigate(workspace: &Path, url: &str) -> NubiResult<Value> {
    let parsed = reqwest::Url::parse(url)
        .map_err(|_| NubiError::Validation("Invalid browser URL".into()))?;
    if !crate::orchestrator::browser_url_allowed(&parsed) {
        return Err(NubiError::Validation(
            "Open an HTTPS address, or HTTP only for localhost.".into(),
        ));
    }
    let page = crate::browser::run(workspace, json!({"op":"extract","url": url})).await?;
    let html = page.get("html").and_then(Value::as_str).unwrap_or("");
    let mut extracted = extract_page(html, url);
    extracted["session"] = page;
    Ok(extracted)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_urls_and_consensus_ranking() {
        assert!(search_url("duckduckgo", "nubi agents").unwrap().contains("duckduckgo"));
        let a = extract_hits(
            "duckduckgo",
            r#"<a href="https://example.com/nubi">Nubi agents desktop workspace</a>"#,
        );
        let b = extract_hits(
            "bing",
            r#"<a href="https://example.com/nubi">Nubi agents desktop workspace</a>
               <a href="https://example.org/other">Other interesting page title</a>"#,
        );
        let merged = merge_hits(vec![a, b]);
        assert_eq!(merged[0].url, "https://example.com/nubi");
        assert!(merged[0].engines.len() >= 2);
    }

    #[test]
    fn extract_page_builds_verified_citation() {
        let page = extract_page(
            "<html><title>Docs</title><body>Nubi keeps a live Playwright session.</body></html>",
            "https://example.com/docs",
        );
        assert_eq!(page["title"], "Docs");
        assert_eq!(page["citation"]["verified"], true);
    }
}
