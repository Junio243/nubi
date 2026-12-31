// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Intelligent Browser System for Nubi Beta 7
//!
//! Advanced web navigation with multi-engine search, visual analysis,
//! dynamic content handling, and verified citations.

use crate::models::*;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::Path;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

/// Rejects credentials in URLs, non-HTTPS schemes and destinations that resolve to
/// loopback, private, link-local or otherwise non-public addresses.
pub fn validate_navigation_url(raw: &str) -> NubiResult<url::Url> {
    let parsed = url::Url::parse(raw.trim())
        .map_err(|e| NubiError::Validation(format!("Invalid URL: {e}")))?;
    if parsed.scheme() != "https" {
        return Err(NubiError::Validation(
            "Intelligent browser navigation requires HTTPS.".into(),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(NubiError::Validation(
            "URLs with embedded credentials are not allowed.".into(),
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| NubiError::Validation("URL is missing a host.".into()))?;
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost") {
        return Err(NubiError::Validation(
            "Loopback destinations are not allowed.".into(),
        ));
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if !is_public_ip(ip) {
            return Err(NubiError::Validation(
                "Private or local network destinations are not allowed.".into(),
            ));
        }
    }
    Ok(parsed)
}

/// Resolves the host and rejects any destination that is not a public address.
pub async fn assert_public_https(raw: &str) -> NubiResult<url::Url> {
    let parsed = validate_navigation_url(raw)?;
    if parsed.host_str().and_then(|host| host.parse::<IpAddr>().ok()).is_some() {
        return Ok(parsed);
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| NubiError::Validation("URL is missing a host.".into()))?;
    let port = parsed.port_or_known_default().unwrap_or(443);
    let mut resolved = false;
    let addrs = tokio::net::lookup_host((host, port))
        .await
        .map_err(|e| NubiError::Validation(format!("Could not resolve host: {e}")))?;
    for addr in addrs {
        resolved = true;
        if !is_public_ip(addr.ip()) {
            return Err(NubiError::Validation(
                "Host resolves to a private or local network address.".into(),
            ));
        }
    }
    if !resolved {
        return Err(NubiError::Validation("Host did not resolve.".into()));
    }
    Ok(parsed)
}

fn normalize_citation_url(raw: &str) -> String {
    raw.trim().trim_end_matches('/').to_ascii_lowercase()
}

pub fn safe_css_selector(raw: &str) -> NubiResult<String> {
    let selector = raw.trim();
    if selector.is_empty() || selector.len() > 180 {
        return Err(NubiError::Validation("Invalid selector".into()));
    }
    if !selector
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || " #.:[]=\"'>-(),+~*^$|".contains(c))
    {
        return Err(NubiError::Validation("Invalid selector".into()));
    }
    Ok(selector.to_string())
}

/// Bing encodes the real target in the `u` parameter, prefixed with `a1`.
fn decode_bing_target(encoded: &str) -> Option<String> {
    use base64::Engine as _;
    let payload = encoded.strip_prefix("a1").unwrap_or(encoded);
    let padded = match payload.len() % 4 {
        2 => format!("{payload}=="),
        3 => format!("{payload}="),
        _ => payload.to_string(),
    };
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(&padded))
        .ok()?;
    let text = String::from_utf8(bytes).ok()?;
    text.starts_with("http").then_some(text)
}

/// Plain request used when the headless browser is refused by an engine.
async fn fetch_search_html(url: &str) -> NubiResult<String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
        .build()?;
    let response = client
        .get(url)
        .header("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8")
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(NubiError::NotFound(format!(
            "Search engine answered {}",
            response.status()
        )));
    }
    Ok(response.text().await?)
}

/// Last-resort result extraction: every engine's results are anchors with a title.
fn generic_results(html: &str, engine: &SearchEngine, page: u32) -> Vec<SearchResult> {
    let document = Html::parse_document(html);
    let anchor = Selector::parse("a[href]").expect("static selector");
    let mut results: Vec<SearchResult> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for element in document.select(&anchor) {
        if results.len() >= 10 {
            break;
        }
        let text = element.text().collect::<String>().trim().to_string();
        if text.len() < 12 || text.len() > 200 {
            continue;
        }
        let Some(url) = element.value().attr("href").and_then(normalize_result_url) else {
            continue;
        };
        if !seen.insert(url.clone()) {
            continue;
        }
        let snippet = element
            .parent()
            .and_then(scraper::ElementRef::wrap)
            .map(|parent| {
                let raw = parent.text().collect::<String>();
                let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
                collapsed.chars().take(280).collect::<String>()
            })
            .unwrap_or_default();
        results.push(SearchResult {
            engine: engine.as_str().to_string(),
            title: text,
            url,
            snippet,
            position: page * 10 + results.len() as u32 + 1,
            page,
            timestamp: chrono::Utc::now().to_rfc3339(),
        });
    }
    results
}

/// Turns whatever a result page links to into the URL a citation can point at.
///
/// DuckDuckGo answers with protocol-relative redirect links (`//duckduckgo.com/l/?uddg=…`)
/// and every engine links back into itself; neither is a usable source, and the old
/// `starts_with("http")` check silently dropped every DuckDuckGo result.
pub fn normalize_result_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let absolute = if trimmed.starts_with("//") {
        format!("https:{trimmed}")
    } else {
        trimmed.to_string()
    };
    let parsed = url::Url::parse(&absolute).ok()?;
    // DuckDuckGo: /l/?uddg=<url>, Google: /url?q=<url>.
    if let Some((_, target)) = parsed
        .query_pairs()
        .find(|(key, _)| key == "uddg" || key == "q")
    {
        if target.starts_with("http") {
            return normalize_result_url(&target);
        }
    }
    let host = parsed.host_str()?.to_lowercase();
    // Bing: /ck/a?…&u=a1<base64url of the target>.
    if parsed.path().starts_with("/ck/a") {
        if let Some((_, encoded)) = parsed.query_pairs().find(|(key, _)| key == "u") {
            if let Some(decoded) = decode_bing_target(&encoded) {
                return normalize_result_url(&decoded);
            }
        }
    }
    const ENGINE_HOSTS: &[&str] = &[
        "duckduckgo.com",
        "google.com",
        "bing.com",
        "search.brave.com",
        "startpage.com",
    ];
    if ENGINE_HOSTS
        .iter()
        .any(|engine| host == *engine || host.ends_with(&format!(".{engine}")))
    {
        return None;
    }
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return None;
    }
    Some(parsed.to_string())
}

pub fn match_follow_target(
    analysis: &PageAnalysis,
    href: Option<&str>,
    text: Option<&str>,
) -> NubiResult<String> {
    if let Some(href) = href.map(str::trim).filter(|s| !s.is_empty()) {
        let resolved = url::Url::parse(&analysis.url)
            .ok()
            .and_then(|base| base.join(href).ok())
            .map(|u| u.to_string())
            .unwrap_or_else(|| href.to_string());
        validate_navigation_url(&resolved)?;
        return Ok(resolved);
    }
    let needle = text
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| NubiError::Validation("Provide a link href or visible text.".into()))?
        .to_lowercase();
    analysis
        .links
        .iter()
        .find(|link| {
            validate_navigation_url(&link.url).is_ok()
                && (link.text.to_lowercase().contains(&needle)
                    || link
                        .title
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains(&needle))
        })
        .map(|link| link.url.clone())
        .ok_or_else(|| NubiError::NotFound("No matching public link on the current page.".into()))
}

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.octets()[0] == 0
        || ip.octets() == [169, 254, 169, 254])
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_unique_local()
        || ip.is_unicast_link_local())
}

/// Supported search engines
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchEngine {
    Google,
    Bing,
    DuckDuckGo,
    Brave,
    Startpage,
}

impl SearchEngine {
    pub fn as_str(&self) -> &'static str {
        match self {
            SearchEngine::Google => "google",
            SearchEngine::Bing => "bing",
            SearchEngine::DuckDuckGo => "duckduckgo",
            SearchEngine::Brave => "brave",
            SearchEngine::Startpage => "startpage",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s.to_lowercase().as_str() {
            "google" => Some(SearchEngine::Google),
            "bing" => Some(SearchEngine::Bing),
            "duckduckgo" | "ddg" => Some(SearchEngine::DuckDuckGo),
            "brave" => Some(SearchEngine::Brave),
            "startpage" => Some(SearchEngine::Startpage),
            _ => None,
        }
    }

    pub fn search_url(&self, query: &str, page: u32) -> String {
        let encoded = urlencoding::encode(query);
        match self {
            SearchEngine::Google => format!("https://www.google.com/search?q={}&start={}", encoded, page * 10),
            SearchEngine::Bing => format!("https://www.bing.com/search?q={}&first={}", encoded, page * 10 + 1),
            SearchEngine::DuckDuckGo => {
                // The bare /html/ path answers with an empty page; the html. host is
                // the one that still serves server-rendered results.
                format!("https://html.duckduckgo.com/html/?q={}&s={}", encoded, page * 50)
            }
            SearchEngine::Brave => format!("https://search.brave.com/search?q={}&offset={}", encoded, page * 10),
            SearchEngine::Startpage => format!("https://www.startpage.com/sp/search?q={}&page={}", encoded, page + 1),
        }
    }

    pub fn result_selectors(&self) -> SearchSelectors {
        match self {
            SearchEngine::Google => SearchSelectors {
                container: "div.g, div[data-hveid]".to_string(),
                title: "h3, h3 a".to_string(),
                link: "a[href^='http']".to_string(),
                snippet: "div.VwiC3b, div.yXK7lf, span.aCOpRe".to_string(),
                next_page: "a#pnnext, a[aria-label='Next']".to_string(),
            },
            SearchEngine::Bing => SearchSelectors {
                container: "li.b_algo, .b_result".to_string(),
                title: "h2 a".to_string(),
                link: "h2 a".to_string(),
                snippet: ".b_caption p, .b_snippet".to_string(),
                next_page: "a.sb_pagN, a[aria-label='Next page']".to_string(),
            },
            SearchEngine::DuckDuckGo => SearchSelectors {
                container: ".result, .web-result, article".to_string(),
                title: ".result__title, h2 a".to_string(),
                link: ".result__url, h2 a".to_string(),
                snippet: ".result__snippet, .snippet".to_string(),
                next_page: ".nav-link--next, a[rel='next']".to_string(),
            },
            SearchEngine::Brave => SearchSelectors {
                container: ".snippet, .result".to_string(),
                title: ".snippet-title, h3 a".to_string(),
                link: ".snippet-title a, h3 a".to_string(),
                snippet: ".snippet-description, .description".to_string(),
                next_page: "a.pagination-next, button[aria-label='Next']".to_string(),
            },
            SearchEngine::Startpage => SearchSelectors {
                container: ".w-gl__result, .result".to_string(),
                title: ".w-gl__result-title, h3 a".to_string(),
                link: ".w-gl__result-url, h3 a".to_string(),
                snippet: ".w-gl__result-snippet, .snippet".to_string(),
                next_page: ".pagination__next, a[rel='next']".to_string(),
            },
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchSelectors {
    pub container: String,
    pub title: String,
    pub link: String,
    pub snippet: String,
    pub next_page: String,
}

/// Search result from a single engine
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub engine: String,
    pub title: String,
    pub url: String,
    pub snippet: String,
    pub position: u32,
    pub page: u32,
    pub timestamp: String,
}

/// Aggregated search results from multiple engines
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AggregatedSearchResults {
    pub query: String,
    pub engines_used: Vec<String>,
    pub results: Vec<SearchResult>,
    pub total_results: u32,
    pub search_time_ms: u64,
    pub timestamp: String,
}

/// Configuration for intelligent browser
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntelligentBrowserConfig {
    pub default_engines: Vec<SearchEngine>,
    pub max_results_per_engine: u32,
    pub max_total_results: u32,
    pub request_timeout_ms: u64,
    pub enable_visual_analysis: bool,
    pub visual_model_endpoint: Option<String>,
    pub cache_results: bool,
    pub cache_ttl_seconds: u64,
    pub user_agent: String,
    pub respect_robots_txt: bool,
    pub follow_redirects: bool,
    pub max_pages_per_query: u32,
}

impl Default for IntelligentBrowserConfig {
    fn default() -> Self {
        Self {
            default_engines: vec![
                SearchEngine::DuckDuckGo,
                SearchEngine::Bing,
                SearchEngine::Brave,
            ],
            max_results_per_engine: 10,
            max_total_results: 30,
            request_timeout_ms: 30000,
            enable_visual_analysis: false,
            visual_model_endpoint: None,
            cache_results: true,
            cache_ttl_seconds: 3600,
            user_agent: "Mozilla/5.0 (compatible; Nubi/0.1.0-beta.7; +https://nubi.app/bot)".to_string(),
            respect_robots_txt: true,
            follow_redirects: true,
            max_pages_per_query: 3,
        }
    }
}

/// Page analysis result (can be enhanced with multimodal models)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageAnalysis {
    pub url: String,
    pub title: String,
    pub content_type: String,
    pub main_content: String,
    pub structured_data: Option<Value>,
    pub links: Vec<LinkInfo>,
    pub images: Vec<ImageInfo>,
    pub tables: Vec<TableInfo>,
    pub metadata: PageMetadata,
    pub visual_analysis: Option<VisualAnalysis>,
    pub timestamp: String,
    pub content_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkInfo {
    pub url: String,
    pub text: String,
    pub title: Option<String>,
    pub is_internal: bool,
    pub rel: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInfo {
    pub url: String,
    pub alt: Option<String>,
    pub title: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub caption: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageMetadata {
    pub description: Option<String>,
    pub keywords: Option<String>,
    pub author: Option<String>,
    pub published_time: Option<String>,
    pub modified_time: Option<String>,
    pub og_title: Option<String>,
    pub og_description: Option<String>,
    pub og_image: Option<String>,
    pub twitter_card: Option<String>,
    pub canonical_url: Option<String>,
    pub language: Option<String>,
    pub viewport: Option<String>,
    pub charset: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualAnalysis {
    pub summary: String,
    pub detected_elements: Vec<DetectedElement>,
    pub layout_description: String,
    pub accessibility_notes: Vec<String>,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedElement {
    pub element_type: String,
    pub description: String,
    pub bounding_box: Option<BoundingBox>,
    pub text_content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoundingBox {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// Citation with verified source
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Citation {
    pub id: String,
    pub source_url: String,
    pub source_title: String,
    pub snippet: String,
    pub access_date: String,
    pub relevance_score: f32,
    pub verification_status: VerificationStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VerificationStatus {
    Verified,
    Pending,
    Failed,
    Unverified,
}

/// Browser session with intelligent features
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntelligentBrowserSession {
    pub id: String,
    pub workspace_root: String,
    pub created_at: String,
    pub last_activity: String,
    pub tabs: Vec<BrowserTab>,
    pub active_tab_index: usize,
    pub search_history: Vec<SearchQueryRecord>,
    pub visited_urls: Vec<VisitedUrlRecord>,
    pub citations: Vec<Citation>,
    pub config: IntelligentBrowserConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTab {
    pub id: String,
    pub url: String,
    pub title: String,
    pub favicon: Option<String>,
    pub created_at: String,
    pub last_accessed: String,
    pub scroll_position: u32,
    pub page_analysis: Option<PageAnalysis>,
    pub screenshot: Option<String>, // base64
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQueryRecord {
    pub query: String,
    pub engines: Vec<String>,
    pub results_count: u32,
    pub timestamp: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisitedUrlRecord {
    pub url: String,
    pub title: String,
    pub visit_count: u32,
    pub first_visit: String,
    pub last_visit: String,
    pub time_spent_ms: u64,
}

/// Intelligent browser engine
pub struct IntelligentBrowser {
    config: Arc<RwLock<IntelligentBrowserConfig>>,
    sessions: Arc<RwLock<HashMap<String, IntelligentBrowserSession>>>,
    http_client: reqwest::Client,
    search_cache: Arc<RwLock<HashMap<String, CachedSearchResult>>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedSearchResult {
    results: AggregatedSearchResults,
    cached_at: String,
}

impl IntelligentBrowser {
    pub fn new(config: Option<IntelligentBrowserConfig>) -> NubiResult<Self> {
        let http_client = reqwest::Client::builder()
            .timeout(Duration::from_millis(30000))
            .redirect(reqwest::redirect::Policy::limited(10))
            .user_agent("Mozilla/5.0 (compatible; Nubi/0.1.0-beta.7; +https://nubi.app/bot)")
            .build()?;

        Ok(Self {
            config: Arc::new(RwLock::new(config.unwrap_or_default())),
            sessions: Arc::new(RwLock::new(HashMap::new())),
            http_client,
            search_cache: Arc::new(RwLock::new(HashMap::new())),
        })
    }

    /// Create a new intelligent browser session
    pub fn create_session(&self, workspace_root: &str, config: Option<IntelligentBrowserConfig>) -> NubiResult<IntelligentBrowserSession> {
        let session = IntelligentBrowserSession {
            id: Uuid::new_v4().to_string(),
            workspace_root: workspace_root.to_string(),
            created_at: chrono::Utc::now().to_rfc3339(),
            last_activity: chrono::Utc::now().to_rfc3339(),
            tabs: Vec::new(),
            active_tab_index: 0,
            search_history: Vec::new(),
            visited_urls: Vec::new(),
            citations: Vec::new(),
            config: config.unwrap_or_default(),
        };

        self.sessions.write().unwrap().insert(session.id.clone(), session.clone());
        Ok(session)
    }

    /// Get session by ID
    pub fn get_session(&self, session_id: &str) -> Option<IntelligentBrowserSession> {
        self.sessions.read().unwrap().get(session_id).cloned()
    }

    /// Update session
    pub fn update_session(&self, session: IntelligentBrowserSession) {
        self.sessions.write().unwrap().insert(session.id.clone(), session);
    }

    /// Delete session
    pub fn delete_session(&self, session_id: &str) -> bool {
        self.sessions.write().unwrap().remove(session_id).is_some()
    }

    /// Multi-engine search with aggregation
    pub async fn search(
        &self,
        query: &str,
        engines: Option<Vec<SearchEngine>>,
        max_results: Option<u32>,
        max_pages: Option<u32>,
    ) -> NubiResult<AggregatedSearchResults> {
        let start = Instant::now();
        // Clone before any `.await`: `std::sync::RwLockReadGuard` is not `Send`.
        let config = self.config.read().unwrap().clone();

        let engines = engines.unwrap_or_else(|| config.default_engines.clone());
        let max_results = max_results.unwrap_or(config.max_total_results);
        let max_pages = max_pages.unwrap_or(config.max_pages_per_query);
        let per_engine = config.max_results_per_engine;

        // Check cache
        let cache_key = format!("{}:{:?}:{}:{}", query, engines, max_results, max_pages);
        if config.cache_results {
            if let Some(cached) = self.search_cache.read().unwrap().get(&cache_key) {
                let cached_at = chrono::DateTime::parse_from_rfc3339(&cached.cached_at).ok();
                if let Some(cached_at) = cached_at {
                    if chrono::Utc::now().signed_duration_since(cached_at.with_timezone(&chrono::Utc)).num_seconds() < config.cache_ttl_seconds as i64 {
                        return Ok(cached.results.clone());
                    }
                }
            }
        }

        // Search each engine in parallel
        let mut all_results = Vec::new();
        let mut handles = Vec::new();

        for engine in &engines {
            let query = query.to_string();
            let engine = *engine;
            let client = self.http_client.clone();
            let timeout = Duration::from_millis(config.request_timeout_ms);
            let user_agent = config.user_agent.clone();
            let per_engine_limit = per_engine;

            handles.push(tokio::spawn(async move {
                Self::search_engine(&client, &engine, &query, per_engine_limit, max_pages, timeout, &user_agent).await
            }));
        }

        for handle in handles {
            if let Ok(Ok(results)) = handle.await {
                all_results.extend(results);
            }
        }

        // Pre-compute engine counts for ranking (to avoid borrow issues)
        let mut url_engine_counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for result in &all_results {
            *url_engine_counts.entry(result.url.clone()).or_insert(0) += 1;
        }

        // Deduplicate and rank
        all_results.sort_by(|a, b| {
            let a_engines = url_engine_counts.get(&a.url).copied().unwrap_or(0);
            let b_engines = url_engine_counts.get(&b.url).copied().unwrap_or(0);
            b_engines.cmp(&a_engines)
                .then_with(|| a.position.cmp(&b.position))
        });

        // Deduplicate by URL
        let mut seen = std::collections::HashSet::new();
        let mut deduped = Vec::new();
        for result in all_results {
            if seen.insert(result.url.clone()) {
                deduped.push(result);
            }
        }

        let total_results = deduped.len() as u32;
        deduped.truncate(max_results as usize);

        let search_time = start.elapsed().as_millis() as u64;

        let aggregated = AggregatedSearchResults {
            query: query.to_string(),
            engines_used: engines.iter().map(|e| e.as_str().to_string()).collect(),
            results: deduped,
            total_results,
            search_time_ms: search_time,
            timestamp: chrono::Utc::now().to_rfc3339(),
        };

        // Cache results
        if config.cache_results {
            self.search_cache.write().unwrap().insert(
                cache_key,
                CachedSearchResult {
                    results: aggregated.clone(),
                    cached_at: chrono::Utc::now().to_rfc3339(),
                },
            );
        }

        Ok(aggregated)
    }

    /// Search a single engine
    async fn search_engine(
        client: &reqwest::Client,
        engine: &SearchEngine,
        query: &str,
        max_results: u32,
        max_pages: u32,
        timeout: Duration,
        user_agent: &str,
    ) -> NubiResult<Vec<SearchResult>> {
        let selectors = engine.result_selectors();
        let mut results = Vec::new();

        for page in 0..max_pages {
            if results.len() >= max_results as usize {
                break;
            }

            let url = engine.search_url(query, page);
            validate_navigation_url(&url)?;
            let response = tokio::time::timeout(timeout, async {
                client
                    .get(&url)
                    .header("User-Agent", user_agent)
                    .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                    .header("Accept-Language", "en-US,en;q=0.9,pt-BR;q=0.8")
                    .send()
                    .await
            }).await;

            let response = match response {
                Ok(Ok(r)) => r,
                _ => break,
            };

            if !response.status().is_success() {
                break;
            }

            let html = match response.text().await {
                Ok(h) => h,
                Err(_) => break,
            };

            let page_results = Self::parse_search_results(&html, engine, &selectors, page)?;
            
            if page_results.is_empty() {
                break;
            }

            results.extend(page_results);

            // Check if there's a next page
            if !Self::has_next_page(&html, &selectors.next_page) {
                break;
            }
        }

        Ok(results)
    }

    /// Parse search results from HTML
    fn parse_search_results(
        html: &str,
        engine: &SearchEngine,
        selectors: &SearchSelectors,
        page: u32,
    ) -> NubiResult<Vec<SearchResult>> {
        let document = Html::parse_document(html);
        
        let mut results = Vec::new();
        let mut position = page * 10 + 1;

        let container_selector = Selector::parse(&selectors.container).unwrap();
        for container in document.select(&container_selector) {
            if results.len() >= 10 { break; }

            let title_selector = Selector::parse(&selectors.title).unwrap();
            let title = container
                .select(&title_selector)
                .next()
                .map(|el| el.text().collect::<String>())
                .unwrap_or_default();

            let link_selector = Selector::parse(&selectors.link).unwrap();
            let url = container
                .select(&link_selector)
                .next()
                .and_then(|el| el.value().attr("href"))
                .map(|s| s.to_string())
                .unwrap_or_default();

            let snippet_selector = Selector::parse(&selectors.snippet).unwrap();
            let snippet = container
                .select(&snippet_selector)
                .next()
                .map(|el| el.text().collect::<String>())
                .unwrap_or_default();

            if !title.is_empty() && !url.is_empty() {
                let url = match normalize_result_url(&url) {
                    Some(url) => url,
                    None => continue,
                };
                results.push(SearchResult {
                    engine: engine.as_str().to_string(),
                    title: title.trim().to_string(),
                    url,
                    snippet: snippet.trim().to_string(),
                    position,
                    page,
                    timestamp: chrono::Utc::now().to_rfc3339(),
                });
                position += 1;
            }
        }

        if results.is_empty() {
            // Result markup changes, and engines that refuse a headless browser
            // still ship plain anchors. Fall back to reading those.
            results = generic_results(html, engine, page);
        }

        Ok(results)
    }

    /// Check if next page exists
    fn has_next_page(html: &str, next_selector: &str) -> bool {
        let document = Html::parse_document(html);
        let next_selector = Selector::parse(next_selector).unwrap();
        document.select(&next_selector).next().is_some()
    }

    /// Navigate to URL and analyze page
    pub async fn navigate_and_analyze(
        &self,
        session_id: &str,
        url: &str,
    ) -> NubiResult<PageAnalysis> {
        let parsed = assert_public_https(url).await?;
        let canonical = parsed.as_str().to_string();
        let session = self.get_session(session_id);
        let workspace = session.as_ref().map(|s| s.workspace_root.clone());
        let (html, screenshot, source, final_url) = self
            .load_page_html(workspace.as_deref(), &canonical)
            .await?;
        let fetched = assert_public_https(&final_url).await?;
        let canonical = fetched.as_str().to_string();
        let mut analysis = Self::analyze_page_content(&canonical, &html)?;
        if source == "playwright" {
            analysis.content_type = "text/html; source=playwright".into();
        }

        if let Some(mut session) = session {
            if session.tabs.is_empty() {
                session.tabs.push(BrowserTab {
                    id: Uuid::new_v4().to_string(),
                    url: canonical.clone(),
                    title: analysis.title.clone(),
                    favicon: None,
                    created_at: chrono::Utc::now().to_rfc3339(),
                    last_accessed: chrono::Utc::now().to_rfc3339(),
                    scroll_position: 0,
                    page_analysis: Some(analysis.clone()),
                    screenshot: screenshot.clone(),
                });
                session.active_tab_index = 0;
            } else if let Some(tab) = session.tabs.get_mut(session.active_tab_index) {
                tab.page_analysis = Some(analysis.clone());
                tab.url = canonical.clone();
                tab.title = analysis.title.clone();
                tab.screenshot = screenshot;
                tab.last_accessed = chrono::Utc::now().to_rfc3339();
            }
            if !session.visited_urls.iter().any(|v| v.url == canonical) {
                session.visited_urls.push(VisitedUrlRecord {
                    url: canonical.clone(),
                    title: analysis.title.clone(),
                    visit_count: 1,
                    first_visit: chrono::Utc::now().to_rfc3339(),
                    last_visit: chrono::Utc::now().to_rfc3339(),
                    time_spent_ms: 0,
                });
            }
            session.last_activity = chrono::Utc::now().to_rfc3339();
            self.verify_session_citations(&mut session, &analysis);
            self.update_session(session);
        }

        Ok(analysis)
    }

    /// Follow a link already present on the current page.
    pub async fn follow_link(
        &self,
        session_id: &str,
        href: Option<&str>,
        text: Option<&str>,
    ) -> NubiResult<PageAnalysis> {
        let session = self
            .get_session(session_id)
            .ok_or_else(|| NubiError::NotFound("Session not found".into()))?;
        let analysis = session
            .tabs
            .get(session.active_tab_index)
            .and_then(|tab| tab.page_analysis.clone())
            .ok_or_else(|| NubiError::Validation("Navigate to a page before following a link.".into()))?;
        let target = match_follow_target(&analysis, href, text)?;
        self.navigate_and_analyze(session_id, &target).await
    }

    /// Click the next-page control and extract the resulting page.
    pub async fn paginate(
        &self,
        session_id: &str,
        selector: Option<&str>,
    ) -> NubiResult<PageAnalysis> {
        if let Some(selector) = selector {
            safe_css_selector(selector)?;
        }
        self.advance_session(
            session_id,
            json!({
                "op": "paginate",
                "selector": selector
            }),
        )
        .await
    }

    /// Scroll the current page to load additional dynamic content.
    pub async fn scroll_page(&self, session_id: &str, steps: Option<u32>) -> NubiResult<PageAnalysis> {
        self.advance_session(
            session_id,
            json!({
                "op": "scroll",
                "steps": steps.unwrap_or(3).clamp(1, 8)
            }),
        )
        .await
    }

    async fn advance_session(&self, session_id: &str, payload: Value) -> NubiResult<PageAnalysis> {
        let session = self
            .get_session(session_id)
            .ok_or_else(|| NubiError::NotFound("Session not found".into()))?;
        let root = session.workspace_root.clone();
        if root.trim().is_empty() {
            return Err(NubiError::Validation(
                "Pagination and scrolling require a Playwright workspace session.".into(),
            ));
        }
        let value = crate::browser::run(Path::new(&root), payload).await?;
        let html = value
            .get("html")
            .and_then(Value::as_str)
            .ok_or_else(|| NubiError::Provider("Browser worker returned no page HTML.".into()))?;
        let final_url = value
            .get("finalUrl")
            .and_then(Value::as_str)
            .or_else(|| value.get("source").and_then(Value::as_str))
            .ok_or_else(|| NubiError::Provider("Browser worker returned no page URL.".into()))?;
        let parsed = assert_public_https(final_url).await?;
        let mut analysis = Self::analyze_page_content(parsed.as_str(), html)?;
        analysis.content_type = "text/html; source=playwright".into();
        let screenshot = value
            .get("screenshotBase64")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        if let Some(mut session) = self.get_session(session_id) {
            if let Some(tab) = session.tabs.get_mut(session.active_tab_index) {
                tab.page_analysis = Some(analysis.clone());
                tab.url = analysis.url.clone();
                tab.title = analysis.title.clone();
                tab.screenshot = screenshot;
                tab.last_accessed = chrono::Utc::now().to_rfc3339();
            }
            session.last_activity = chrono::Utc::now().to_rfc3339();
            self.verify_session_citations(&mut session, &analysis);
            self.update_session(session);
        }
        Ok(analysis)
    }

    fn verify_session_citations(&self, session: &mut IntelligentBrowserSession, analysis: &PageAnalysis) {
        let fetched = normalize_citation_url(&analysis.url);
        let haystack = analysis.main_content.to_lowercase();
        for citation in &mut session.citations {
            if normalize_citation_url(&citation.source_url) != fetched {
                continue;
            }
            let snippet = citation.snippet.trim().to_lowercase();
            let snippet_ok = snippet.len() < 12
                || haystack.contains(&snippet.chars().take(48).collect::<String>());
            citation.verification_status = if snippet_ok {
                VerificationStatus::Verified
            } else {
                VerificationStatus::Unverified
            };
            if !analysis.title.is_empty() {
                citation.source_title = analysis.title.clone();
            }
        }
    }

    async fn load_page_html(
        &self,
        workspace_root: Option<&str>,
        url: &str,
    ) -> NubiResult<(String, Option<String>, &'static str, String)> {
        if let Some(root) = workspace_root.filter(|p| !p.trim().is_empty()) {
            match crate::browser::run(Path::new(root), json!({"op":"extract","url":url})).await {
                Ok(value) => {
                    if let Some(html) = value.get("html").and_then(Value::as_str) {
                        let shot = value
                            .get("screenshotBase64")
                            .and_then(Value::as_str)
                            .map(ToString::to_string);
                        let final_url = value
                            .get("finalUrl")
                            .and_then(Value::as_str)
                            .unwrap_or(url)
                            .to_string();
                        return Ok((html.to_string(), shot, "playwright", final_url));
                    }
                }
                Err(error) => {
                    eprintln!("Playwright extract unavailable, falling back to HTTPS fetch: {error}");
                }
            }
        }

        let user_agent = self.config.read().unwrap().user_agent.clone();
        let response = self
            .http_client
            .get(url)
            .header("User-Agent", user_agent)
            .send()
            .await?;

        if !response.status().is_success() {
            return Err(NubiError::Provider(format!("HTTP {}", response.status())));
        }
        let final_url = response.url().as_str().to_string();
        assert_public_https(&final_url).await?;
        let html = response.text().await?;
        Ok((html, None, "https", final_url))
    }

    /// Analyze page content for structured data
    fn analyze_page_content(url: &str, html: &str) -> NubiResult<PageAnalysis> {
        let document = Html::parse_document(html);

        // Extract title
        let title_selector = Selector::parse("title").unwrap();
        let title = document
            .select(&title_selector)
            .next()
            .map(|el| el.text().collect::<String>())
            .unwrap_or_default();

        // Extract metadata
        let metadata = Self::extract_metadata(&document)?;

        // Extract main content (simplified - would use readability algorithm)
        let main_content = Self::extract_main_content(&document)?;

        // Extract links
        let links = Self::extract_links(&document, url)?;

        // Extract images
        let images = Self::extract_images(&document, url)?;

        // Extract tables
        let tables = Self::extract_tables(&document)?;

        // Calculate content hash
        let content_hash = format!("{:x}", Sha256::digest(main_content.as_bytes()));

        Ok(PageAnalysis {
            url: url.to_string(),
            title,
            content_type: "text/html".to_string(),
            main_content,
            structured_data: None, // Would extract JSON-LD, microdata, etc.
            links,
            images,
            tables,
            metadata,
            visual_analysis: None, // Would use multimodal model
            timestamp: chrono::Utc::now().to_rfc3339(),
            content_hash,
        })
    }

    fn extract_metadata(document: &Html) -> NubiResult<PageMetadata> {
        let mut metadata = PageMetadata {
            description: None,
            keywords: None,
            author: None,
            published_time: None,
            modified_time: None,
            og_title: None,
            og_description: None,
            og_image: None,
            twitter_card: None,
            canonical_url: None,
            language: None,
            viewport: None,
            charset: None,
        };

        // Meta tags
        let meta_selector = Selector::parse("meta").unwrap();
        for meta in document.select(&meta_selector) {
            let name = meta.value().attr("name")
                .or_else(|| meta.value().attr("property"))
                .map(|s| s.to_string());
            let content = meta.value().attr("content").map(|s| s.to_string());

            if let (Some(name), Some(content)) = (name, content) {
                match name.as_str() {
                    "description" => metadata.description = Some(content),
                    "keywords" => metadata.keywords = Some(content),
                    "author" => metadata.author = Some(content),
                    "article:published_time" => metadata.published_time = Some(content),
                    "article:modified_time" => metadata.modified_time = Some(content),
                    "og:title" => metadata.og_title = Some(content),
                    "og:description" => metadata.og_description = Some(content),
                    "og:image" => metadata.og_image = Some(content),
                    "twitter:card" => metadata.twitter_card = Some(content),
                    _ => {}
                }
            }
        }

        // Canonical link
        let canonical_selector = Selector::parse("link[rel='canonical']").unwrap();
        if let Some(canonical) = document.select(&canonical_selector).next() {
            metadata.canonical_url = canonical.value().attr("href").map(|s| s.to_string());
        }

        // Language
        let html_selector = Selector::parse("html").unwrap();
        if let Some(html_el) = document.select(&html_selector).next() {
            metadata.language = html_el.value().attr("lang").map(|s| s.to_string());
        }

        // Viewport
        let viewport_selector = Selector::parse("meta[name='viewport']").unwrap();
        if let Some(vp) = document.select(&viewport_selector).next() {
            metadata.viewport = vp.value().attr("content").map(|s| s.to_string());
        }

        // Charset
        let charset_selector = Selector::parse("meta[charset]").unwrap();
        if let Some(charset) = document.select(&charset_selector).next() {
            metadata.charset = charset.value().attr("charset").map(|s| s.to_string());
        }

        Ok(metadata)
    }

    fn extract_main_content(document: &Html) -> NubiResult<String> {
        // Try common content containers
        let content_selectors = [
            "main",
            "article",
            "[role='main']",
            ".content",
            "#content",
            ".post-content",
            ".entry-content",
            ".article-body",
        ];

        for selector in &content_selectors {
            let sel = Selector::parse(selector).unwrap();
            if let Some(el) = document.select(&sel).next() {
                let content = el.text().collect::<String>();
                if content.len() > 200 {
                    return Ok(content);
                }
            }
        }

        // Fallback to body
        let body_selector = Selector::parse("body").unwrap();
        if let Some(body) = document.select(&body_selector).next() {
            return Ok(body.text().collect::<String>());
        }

        Ok(String::new())
    }

    fn extract_links(document: &Html, base_url: &str) -> NubiResult<Vec<LinkInfo>> {
        let base = url::Url::parse(base_url).ok();
        let mut links = Vec::new();

        let link_selector = Selector::parse("a[href]").unwrap();
        for link in document.select(&link_selector) {
            let href = link.value().attr("href").map(|s| s.to_string());
            let text = link.text().collect::<String>().trim().to_string();
            let title = link.value().attr("title").map(|s| s.to_string());
            let rel = link.value().attr("rel").map(|s| s.to_string());

            if let Some(href) = href {
                let url = if let Some(base) = &base {
                    base.join(&href).map(|u| u.to_string()).unwrap_or(href.clone())
                } else {
                    href.clone()
                };
                if validate_navigation_url(&url).is_err() {
                    continue;
                }

                let is_internal = if let Some(base) = &base {
                    base.join(&href).map(|u| u.domain() == base.domain()).unwrap_or(false)
                } else {
                    false
                };

                links.push(LinkInfo {
                    url,
                    text: text.trim().to_string(),
                    title,
                    is_internal,
                    rel,
                });
            }
        }

        // Deduplicate
        let mut seen = std::collections::HashSet::new();
        links.retain(|l| seen.insert(l.url.clone()));

        Ok(links)
    }

    fn extract_images(document: &Html, base_url: &str) -> NubiResult<Vec<ImageInfo>> {
        let base = url::Url::parse(base_url).ok();
        let mut images = Vec::new();

        let img_selector = Selector::parse("img[src]").unwrap();
        for img in document.select(&img_selector) {
            let src = img.value().attr("src").map(|s| s.to_string());
            let alt = img.value().attr("alt").map(|s| s.to_string());
            let title = img.value().attr("title").map(|s| s.to_string());
            let width = img.value().attr("width").and_then(|s| s.parse().ok());
            let height = img.value().attr("height").and_then(|s| s.parse().ok());

            if let Some(src) = src {
                let url = if let Some(base) = &base {
                    base.join(&src).map(|u| u.to_string()).unwrap_or(src.clone())
                } else {
                    src.clone()
                };

                images.push(ImageInfo {
                    url,
                    alt,
                    title,
                    width,
                    height,
                });
            }
        }

        Ok(images)
    }

    fn extract_tables(document: &Html) -> NubiResult<Vec<TableInfo>> {
        let mut tables = Vec::new();

        let table_selector = Selector::parse("table").unwrap();
        for table in document.select(&table_selector) {
            let mut headers = Vec::new();
            let mut rows = Vec::new();

            let caption_selector = Selector::parse("caption").unwrap();
            let caption = table.select(&caption_selector).next().map(|c| c.text().collect::<String>());

            // Extract headers
            let th_selector = Selector::parse("th").unwrap();
            for th in table.select(&th_selector) {
                headers.push(th.text().collect::<String>().trim().to_string());
            }

            // Extract rows
            let tr_selector = Selector::parse("tr").unwrap();
            for tr in table.select(&tr_selector) {
                let mut row = Vec::new();
                let td_selector = Selector::parse("td").unwrap();
                for td in tr.select(&td_selector) {
                    row.push(td.text().collect::<String>().trim().to_string());
                }
                if !row.is_empty() {
                    rows.push(row);
                }
            }

            if !headers.is_empty() || !rows.is_empty() {
                tables.push(TableInfo {
                    headers,
                    rows,
                    caption,
                });
            }
        }

        Ok(tables)
    }

    /// Add citation to session
    pub fn add_citation(&self, session_id: &str, citation: Citation) -> NubiResult<()> {
        if let Some(mut session) = self.get_session(session_id) {
            session.citations.push(citation);
            session.last_activity = chrono::Utc::now().to_rfc3339();
            self.update_session(session);
            Ok(())
        } else {
            Err(NubiError::NotFound("Session not found".into()))
        }
    }

    /// Generate citations from search results
    pub fn generate_citations(&self, results: &AggregatedSearchResults, max_citations: usize) -> Vec<Citation> {
        results.results.iter()
            .take(max_citations)
            .enumerate()
            .map(|(i, r)| Citation {
                id: Uuid::new_v4().to_string(),
                source_url: r.url.clone(),
                source_title: r.title.clone(),
                snippet: r.snippet.clone(),
                access_date: chrono::Utc::now().to_rfc3339(),
                relevance_score: 1.0 - (i as f32 * 0.1),
                verification_status: VerificationStatus::Pending,
            })
            .collect()
    }
}

/// One-shot search used by the goal executor and the gateway: every engine is read
/// through the live Playwright session so the user watches the same pages the agent reads.
pub async fn intelligent_search(
    workspace: &Path,
    query: &str,
    engines: &[String],
) -> NubiResult<Value> {
    if query.trim().is_empty() {
        return Err(NubiError::Validation("Search query cannot be empty".into()));
    }
    let selected: Vec<SearchEngine> = if engines.is_empty() {
        // Bing keeps serving server-rendered results to a plain request, which
        // makes it the dependable first engine; the others add consensus.
        vec![
            SearchEngine::Bing,
            SearchEngine::DuckDuckGo,
            SearchEngine::Brave,
        ]
    } else {
        engines
            .iter()
            .filter_map(|name| SearchEngine::from_str(name))
            .collect()
    };
    let consulted = selected.len();
    let mut merged: Vec<Value> = Vec::new();
    let mut consensus: HashMap<String, (usize, Value)> = HashMap::new();
    for engine in selected {
        let url = engine.search_url(query, 0);
        if validate_navigation_url(&url).is_err() {
            continue;
        }
        let mut html = match crate::browser::run(workspace, json!({"op":"extract","url":url})).await {
            Ok(page) => page
                .get("html")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            Err(_) => String::new(),
        };
        // Some engines answer a headless browser with an empty stub but serve the
        // same query to a plain request. Try both before giving up on an engine.
        if html.len() < 2000 {
            if let Ok(response) = fetch_search_html(&url).await {
                if response.len() > html.len() {
                    html = response;
                }
            }
        }
        if html.trim().is_empty() {
            continue;
        }
        let selectors = engine.result_selectors();
        let hits = IntelligentBrowser::parse_search_results(&html, &engine, &selectors, 0)
            .unwrap_or_default();
        for hit in hits {
            let entry = consensus.entry(hit.url.clone()).or_insert_with(|| {
                (
                    0,
                    json!({
                        "title": hit.title,
                        "url": hit.url,
                        "snippet": hit.snippet,
                        "engines": Vec::<String>::new(),
                        "position": hit.position,
                        "page": hit.page,
                    }),
                )
            });
            entry.0 += 1;
            if let Some(list) = entry.1["engines"].as_array_mut() {
                list.push(json!(hit.engine));
            }
        }
    }
    let mut ranked: Vec<(usize, Value)> = consensus.into_values().collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0));
    for (score, value) in ranked.into_iter().take(20) {
        let mut value = value;
        value["consensus"] = json!(score);
        merged.push(value);
    }
    let citations: Vec<Value> = merged
        .iter()
        .filter_map(|r| r.get("url").cloned())
        .take(10)
        .map(|url| {
            json!({
                "url": url,
                "title": merged.iter().find(|r| r["url"] == url).map(|r| r["title"].clone()).unwrap_or(Value::Null),
                "verification_status": "pending",
                "accessed_at": chrono::Utc::now().to_rfc3339(),
            })
        })
        .collect();
    Ok(json!({
        "query": query,
        "results": merged,
        "citations": citations,
        "engines_consulted": consulted,
    }))
}

/// Analyzes extracted HTML into structured citations, tables, headings, and live screenshot fields.
pub(crate) fn analyze_html_for_url(
    url: &str,
    html: &str,
    page: Option<&Value>,
) -> NubiResult<Value> {
    let analysis = IntelligentBrowser::analyze_page_content(url, html)?;
    let doc = Html::parse_document(html);
    let heading_sel = Selector::parse("h1, h2, h3").expect("static selector");
    let headings: Vec<String> = doc
        .select(&heading_sel)
        .map(|el| el.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|s| !s.is_empty())
        .take(12)
        .collect();
    let main_text = analysis
        .main_content
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut value = serde_json::to_value(&analysis)?;
    value["main_text"] = json!(main_text.chars().take(6000).collect::<String>());
    value["headings"] = json!(headings);
    if let Some(p) = page {
        if let Some(shot) = p.get("screenshotBase64").and_then(Value::as_str) {
            value["screenshotBase64"] = json!(shot);
            value["screenshotMimeType"] = json!(p
                .get("screenshotMimeType")
                .and_then(Value::as_str)
                .unwrap_or("image/jpeg"));
        }
        if let Some(status) = p.get("status").and_then(Value::as_i64) {
            value["status"] = json!(status);
        }
        if let Some(final_url) = p.get("finalUrl").and_then(Value::as_str) {
            value["finalUrl"] = json!(final_url);
        }
    }
    value["citation"] = json!({
        "url": url,
        "title": analysis.title,
        "verification_status": "verified",
        "accessed_at": chrono::Utc::now().to_rfc3339(),
    });
    Ok(value)
}

pub(crate) fn successful_page(page: &Value) -> bool {
    matches!(page["status"].as_u64(), Some(200..=299))
}

pub(crate) fn readable_page(title: &str, content: &str) -> bool {
    let title = title.to_lowercase();
    content.split_whitespace().take(3).count() >= 3
        && ![
            "just a moment",
            "access denied",
            "verify you are human",
            "captcha",
            "robot check",
            "security verification",
            "acesso negado",
        ]
        .iter()
        .any(|s| title.contains(s))
}

/// Opens a URL in the live Playwright session and returns structured, citable content.
pub async fn intelligent_navigate(workspace: &Path, url: &str) -> NubiResult<Value> {
    let parsed = validate_navigation_url(url)?;
    assert_public_https(parsed.as_str()).await?;
    let page = crate::browser::run(workspace, json!({"op":"extract","url":url})).await?;
    if page.get("status").is_some_and(|s| !s.is_null()) && !successful_page(&page) {
        return Err(NubiError::Validation(format!(
            "Unable to read source (HTTP {})",
            page["status"]
        )));
    }
    let effective_url = page
        .get("finalUrl")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(url);
    validate_navigation_url(effective_url)?;
    let html = page
        .get("html")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let result = analyze_html_for_url(effective_url, &html, Some(&page))?;
    let title = result["title"].as_str().unwrap_or_default();
    let main_text = result["main_text"].as_str().unwrap_or_default();
    if !readable_page(title, main_text) {
        return Err(NubiError::Validation(
            "Source returned no readable content. Try another source.".into(),
        ));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_search_engine_urls() {
        let query = "test query";
        assert!(SearchEngine::Google.search_url(query, 0).contains("google.com"));
        assert!(SearchEngine::Bing.search_url(query, 0).contains("bing.com"));
        assert!(SearchEngine::DuckDuckGo.search_url(query, 0).contains("duckduckgo.com"));
        assert!(SearchEngine::Brave.search_url(query, 0).contains("search.brave.com"));
    }

    #[test]
    fn test_search_selectors() {
        let google = SearchEngine::Google.result_selectors();
        assert!(!google.container.is_empty());
        assert!(!google.title.is_empty());
        assert!(!google.link.is_empty());
        assert!(!google.snippet.is_empty());
        assert!(!google.next_page.is_empty());
    }

    #[test]
    fn test_browser_creation() {
        let browser = IntelligentBrowser::new(None).unwrap();
        let session = browser.create_session("/tmp/test", None).unwrap();
        assert!(!session.id.is_empty());
    }

    #[test]
    fn rejects_unsafe_navigation_targets() {
        assert!(validate_navigation_url("https://example.com/docs").is_ok());
        assert!(validate_navigation_url("http://example.com").is_err());
        assert!(validate_navigation_url("https://user:pass@example.com").is_err());
        assert!(validate_navigation_url("https://127.0.0.1/admin").is_err());
        assert!(validate_navigation_url("https://192.168.0.10/").is_err());
        assert!(validate_navigation_url("https://localhost/secret").is_err());
        assert!(validate_navigation_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn citations_start_pending_until_a_page_is_fetched() {
        let browser = IntelligentBrowser::new(None).unwrap();
        let results = AggregatedSearchResults {
            query: "nubi".into(),
            engines_used: vec!["duckduckgo".into()],
            results: vec![SearchResult {
                engine: "duckduckgo".into(),
                title: "Example".into(),
                url: "https://example.com".into(),
                snippet: "Example site".into(),
                position: 1,
                page: 0,
                timestamp: chrono::Utc::now().to_rfc3339(),
            }],
            total_results: 1,
            search_time_ms: 1,
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let citations = browser.generate_citations(&results, 1);
        assert_eq!(citations[0].verification_status, VerificationStatus::Pending);
    }

    #[ignore = "reaches the public internet"]
    #[tokio::test]
    async fn live_engine_html_parses_into_sources() {
        // The fast half of a search: fetch the engine and parse it with the same
        // code the goal executor uses, without waiting on a headless browser.
        let engine = SearchEngine::Bing;
        let url = engine.search_url("nubi autonomous agent", 0);
        let html = fetch_search_html(&url).await.expect("live engine reachable");
        let results = IntelligentBrowser::parse_search_results(
            &html,
            &engine,
            &engine.result_selectors(),
            0,
        )
        .unwrap();
        assert!(
            results.len() >= 3,
            "a live search must return sources, got {}",
            results.len()
        );
        assert!(results[0].url.starts_with("http"));
    }

    #[test]
    fn real_bing_markup_yields_usable_results() {
        // Captured from a live bing.com/search response with three organic results.
        let html = include_str!("../tests/fixtures/bing-sample.html");
        let engine = SearchEngine::Bing;
        let results = IntelligentBrowser::parse_search_results(
            html,
            &engine,
            &engine.result_selectors(),
            0,
        )
        .unwrap();
        assert!(
            results.len() >= 3,
            "expected at least three results, got {results:?}"
        );
        for result in &results {
            assert!(result.url.starts_with("http"));
            assert!(!result.title.trim().is_empty());
            assert!(!result.url.contains("bing.com/search"));
        }
    }

    #[test]
    fn duckduckgo_redirect_links_become_citable_urls() {
        // Exactly the shape html.duckduckgo.com returns today.
        let html = r#"
        <div class="result results_links">
          <h2><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs&amp;rut=aa">Example docs</a></h2>
          <a class="result__snippet">A page about examples.</a>
        </div>
        <div class="result results_links">
          <h2><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fduckduckgo.com%2Fsettings">Settings</a></h2>
        </div>"#;
        let engine = SearchEngine::DuckDuckGo;
        let results = IntelligentBrowser::parse_search_results(
            html,
            &engine,
            &engine.result_selectors(),
            0,
        )
        .unwrap();
        assert_eq!(results.len(), 1, "engine-internal links are not sources");
        assert_eq!(results[0].url, "https://example.com/docs");
        assert_eq!(results[0].title, "Example docs");
        assert_eq!(results[0].snippet, "A page about examples.");
        assert!(engine.search_url("nubi", 0).contains("html.duckduckgo.com"));
    }

    #[test]
    fn follow_targets_must_be_public_https_links() {
        let analysis = PageAnalysis {
            url: "https://example.com/docs".into(),
            title: "Docs".into(),
            content_type: "text/html".into(),
            main_content: "Read the guide".into(),
            structured_data: None,
            links: vec![
                LinkInfo {
                    url: "https://example.com/guide".into(),
                    text: "Guide".into(),
                    title: None,
                    is_internal: true,
                    rel: None,
                },
                LinkInfo {
                    url: "javascript:alert(1)".into(),
                    text: "Nope".into(),
                    title: None,
                    is_internal: false,
                    rel: None,
                },
            ],
            images: vec![],
            tables: vec![],
            metadata: PageMetadata {
                description: None,
                keywords: None,
                author: None,
                published_time: None,
                modified_time: None,
                og_title: None,
                og_description: None,
                og_image: None,
                twitter_card: None,
                canonical_url: None,
                language: None,
                viewport: None,
                charset: None,
            },
            visual_analysis: None,
            timestamp: chrono::Utc::now().to_rfc3339(),
            content_hash: "abc".into(),
        };
        assert_eq!(
            match_follow_target(&analysis, None, Some("guide")).unwrap(),
            "https://example.com/guide"
        );
        assert!(match_follow_target(&analysis, Some("javascript:alert(1)"), None).is_err());
        assert!(safe_css_selector("a[rel='next']").is_ok());
        assert!(safe_css_selector("a;alert(1)").is_err());
    }
}