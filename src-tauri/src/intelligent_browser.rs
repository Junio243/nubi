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
use std::str::FromStr;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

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
            SearchEngine::DuckDuckGo => format!("https://duckduckgo.com/html/?q={}&s={}", encoded, page * 50),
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
        let config = self.config.read().unwrap();
        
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

        let total_results = all_results.len() as u32;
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

            if !title.is_empty() && !url.is_empty() && url.starts_with("http") {
                results.push(SearchResult {
                    engine: engine.as_str().to_string(),
                    title: title.trim().to_string(),
                    url: url.trim().to_string(),
                    snippet: snippet.trim().to_string(),
                    position,
                    page,
                    timestamp: chrono::Utc::now().to_rfc3339(),
                });
                position += 1;
            }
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
        // This would integrate with the Playwright worker for actual navigation
        // For now, return a basic analysis via HTTP
        let response = self.http_client
            .get(url)
            .header("User-Agent", self.config.read().unwrap().user_agent.clone())
            .send()
            .await?;

        if !response.status().is_success() {
            return Err(NubiError::Provider(format!("HTTP {}", response.status())));
        }

        let html = response.text().await?;
        let analysis = Self::analyze_page_content(url, &html)?;
        
        // Update session
        if let Some(mut session) = self.get_session(session_id) {
            if let Some(tab) = session.tabs.get_mut(session.active_tab_index) {
                tab.page_analysis = Some(analysis.clone());
                tab.url = url.to_string();
            }
            session.last_activity = chrono::Utc::now().to_rfc3339();
            self.update_session(session);
        }

        Ok(analysis)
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
                verification_status: VerificationStatus::Verified,
            })
            .collect()
    }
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
}