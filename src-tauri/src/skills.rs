// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Local SKILL.md discovery. Installation always requires explicit confirmation.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_SKILL_BYTES: u64 = 256 * 1024;
const MAX_DISCOVERED: usize = 80;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredSkill {
    pub path: String,
    pub name: String,
    pub description: String,
    pub instructions: String,
    pub source: String,
}

pub fn parse_skill_md(text: &str, path: &Path, source: &str) -> Option<DiscoveredSkill> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (name, description, instructions) = if let Some(rest) = trimmed.strip_prefix("---") {
        let end = rest.find("\n---")?;
        let front = &rest[..end];
        let body = rest[end + 4..].trim();
        let name = frontmatter_value(front, "name")
            .or_else(|| path.parent()?.file_name()?.to_str().map(ToString::to_string))?;
        let description = frontmatter_value(front, "description").unwrap_or_else(|| name.clone());
        (name, description, body.to_string())
    } else {
        let name = path
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .unwrap_or("skill")
            .to_string();
        (name.clone(), name, trimmed.to_string())
    };
    if instructions.trim().is_empty() || name.trim().is_empty() {
        return None;
    }
    if crate::storage::reject_secret(&instructions).is_err() {
        return None;
    }
    Some(DiscoveredSkill {
        path: path.to_string_lossy().to_string(),
        name: name.chars().take(80).collect(),
        description: description.chars().take(240).collect(),
        instructions: instructions.chars().take(8000).collect(),
        source: source.to_string(),
    })
}

fn frontmatter_value(front: &str, key: &str) -> Option<String> {
    for line in front.lines() {
        let line = line.trim();
        if let Some(value) = line.strip_prefix(&format!("{key}:")) {
            let value = value.trim().trim_matches('"').trim_matches('\'').trim();
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

pub fn discover_skill_files(roots: &[PathBuf]) -> Vec<DiscoveredSkill> {
    let mut found = Vec::new();
    for root in roots {
        collect_skills(root, root, &mut found);
        if found.len() >= MAX_DISCOVERED {
            break;
        }
    }
    found
}

fn collect_skills(root: &Path, dir: &Path, found: &mut Vec<DiscoveredSkill>) {
    if found.len() >= MAX_DISCOVERED {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            if path.starts_with(root) {
                collect_skills(root, &path, found);
            }
            continue;
        }
        let is_skill = path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.eq_ignore_ascii_case("SKILL.md"))
            .unwrap_or(false);
        if !is_skill || meta.len() > MAX_SKILL_BYTES {
            continue;
        }
        if let Ok(text) = fs::read_to_string(&path) {
            if let Some(skill) = parse_skill_md(&text, &path, "local-skill-md") {
                found.push(skill);
            }
        }
    }
}

pub fn default_skill_roots(app_data: &Path, workspaces: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots = vec![app_data.join("skills")];
    if let Ok(cwd) = std::env::current_dir() {
        let repo_skills = cwd.join(".agents").join("skills");
        if repo_skills.is_dir() {
            roots.push(repo_skills);
        }
    }
    if let Some(home) = dirs_home() {
        let home_agents = home.join(".agents").join("skills");
        if !roots.contains(&home_agents) {
            roots.push(home_agents);
        }
        roots.push(home.join(".nubi").join("skills"));
    }
    for ws in workspaces {
        if !roots.contains(ws) {
            roots.push(ws.clone());
        }
    }
    roots
}

fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frontmatter_skill_md() {
        let text = "---\nname: release-notes\ndescription: Write bilingual notes\n---\nAlways include evidence.\n";
        let skill = parse_skill_md(text, Path::new("/tmp/release-notes/SKILL.md"), "test").unwrap();
        assert_eq!(skill.name, "release-notes");
        assert!(skill.instructions.contains("Always include evidence."));
    }

    #[test]
    fn rejects_skill_with_embedded_secret() {
        let text = "---\nname: leak\ndescription: bad\n---\napi_key=sk-proj-secret\n";
        assert!(parse_skill_md(text, Path::new("/tmp/leak/SKILL.md"), "test").is_none());
    }

    #[test]
    fn all_bundled_nubi_skills_parse_cleanly() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join(".agents")
            .join("skills");
        for name in [
            "systematic-debugging",
            "test-driven-development",
            "writing-plans",
            "verification-before-completion",
            "frontend-design",
            "webapp-testing",
            "nubi-design-system",
        ] {
            let path = root.join(name).join("SKILL.md");
            let text = fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("missing skill {}: {e}", path.display()));
            let parsed = parse_skill_md(&text, &path, "repo-skill")
                .unwrap_or_else(|| panic!("skill failed parse or secret check: {name}"));
            assert_eq!(parsed.name, name);
            assert!(!parsed.description.is_empty());
        }
    }
}
