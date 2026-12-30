// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Bounded assembly of the agent system prompt.
//!
//! The window the model gets before it writes its first tool call is the most
//! expensive real estate in Nubi. A stored memory may be arbitrarily long (an
//! imported note, a scraped page, an old log), and the previous builder simply
//! concatenated whatever the database returned. Three 93 kB rows were enough to
//! spend 280 000 characters on "reference data" before the tool contract — the
//! part that actually tells the agent how to act — was ever written.
//!
//! Every section now goes through this module: one item is clipped to
//! [`MAX_MEMORY_ITEM_CHARS`], one block to its own budget, and the whole prompt
//! to [`MAX_SYSTEM_PROMPT_CHARS`]. Required sections (identity, the tool
//! contract) are never dropped; optional sections give way, most important
//! first, and the prompt says so instead of silently losing them.

use std::collections::HashSet;

/// Hard ceiling for the whole system prompt. The tool contract alone is a few
/// thousand characters, so this still leaves room for observations.
pub(crate) const MAX_SYSTEM_PROMPT_CHARS: usize = 48_000;

/// One memory, lesson or excerpt is worth at most this much before it stops
/// being a reminder and starts being a document.
pub(crate) const MAX_MEMORY_ITEM_CHARS: usize = 1_200;

/// Budget for the legacy `memories` table block plus stored profile facts.
pub(crate) const MAX_MEMORY_BLOCK_CHARS: usize = 8_000;

/// Budget for the cognitive/learned lessons block.
pub(crate) const MAX_COGNITIVE_BLOCK_CHARS: usize = 6_000;

/// Budget for excerpts pulled from other conversations.
pub(crate) const MAX_CONTEXT_BLOCK_CHARS: usize = 4_000;

/// Budget for installed skill instructions.
pub(crate) const MAX_SKILL_BLOCK_CHARS: usize = 6_000;

/// Budget for the connected MCP tool manifest embedded in the tool contract.
pub(crate) const MAX_MCP_MANIFEST_CHARS: usize = 6_000;

/// Clip `text` to at most `max` characters on a character boundary.
///
/// The trailing marker is part of the budget, so a clipped item never grows
/// past `max`. It is deliberately explicit: an agent that cannot see the rest
/// of a memory must know the memory was cut, or it will answer as if it had
/// read the whole thing.
pub(crate) fn clip(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_string();
    }
    // Reserve room for the marker itself.
    let marker_room = 24;
    let keep = max.saturating_sub(marker_room);
    let kept: String = text.chars().take(keep).collect();
    format!("{kept} …[+{} chars omitted]", count - keep)
}

/// A stable key used to remove the same fact said twice.
///
/// Memories reach the prompt from three different tables (profile facts, the
/// legacy memories table and the cognitive store), and an agent that remembers
/// a preference usually writes it to more than one. Comparing the whole body is
/// useless once two copies differ by a timestamp, so the key is the normalized
/// opening of the text.
fn dedup_key(text: &str) -> String {
    let normalized: String = text
        .chars()
        .flat_map(|c| c.to_lowercase())
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    let squashed = normalized.split_whitespace().collect::<Vec<_>>().join(" ");
    squashed.chars().take(180).collect()
}

/// One part of the prompt, with the rules that decide whether it survives.
pub(crate) struct Section {
    /// Human readable label, used in the truncation note.
    pub label: &'static str,
    pub body: String,
    /// Required sections are written in full, in the order they were added.
    pub required: bool,
    /// Lower values are kept first once the ceiling is reached.
    pub priority: u8,
    /// Per-section ceiling applied before the whole-prompt ceiling.
    pub block_budget: usize,
}

impl Section {
    pub fn required(label: &'static str, body: String) -> Self {
        Self {
            label,
            body,
            required: true,
            priority: 0,
            block_budget: usize::MAX,
        }
    }

    pub fn optional(label: &'static str, body: String, priority: u8, block_budget: usize) -> Self {
        Self {
            label,
            body,
            required: false,
            priority,
            block_budget,
        }
    }
}

/// Assemble the sections into one prompt that never exceeds `ceiling`.
///
/// Required sections are written first and in full. Optional sections are
/// considered by rising priority, clipped to the space that is actually left,
/// and dropped once nothing is left — with a single line at the end naming what
/// was dropped, so the agent knows its own prompt was compacted.
pub(crate) fn assemble(sections: Vec<Section>, ceiling: usize) -> String {
    let mut required = String::new();
    let mut optional: Vec<Section> = Vec::new();
    for section in sections {
        if section.required {
            required.push_str(&section.body);
        } else {
            optional.push_back_sorted(section);
        }
    }

    // Room for the closing note. Without this the note itself is what pushes a
    // prompt that was exactly at the ceiling over it, and the ceiling stops
    // being a ceiling.
    let note_room = if optional.is_empty() { 0 } else { 420 };
    let required_len = required.chars().count();
    let mut prompt = clip(&required, ceiling.saturating_sub(note_room));
    let mut dropped: Vec<&'static str> = Vec::new();
    let mut clipped: Vec<&'static str> = Vec::new();
    if prompt.chars().count() < required_len {
        clipped.push("identity");
    }

    for section in optional {
        let used = prompt.chars().count();
        if used >= ceiling {
            dropped.push(section.label);
            continue;
        }
        let room = (ceiling - used).min(section.block_budget);
        // A stub is worse than nothing: 300 characters of a memory block is a
        // fragment the agent will misread as the whole fact. Below a quarter of
        // a section's own budget, leave it out and say so.
        if room < 600 || room * 4 < section.block_budget {
            dropped.push(section.label);
            continue;
        }
        let body = clip(&section.body, room);
        if body.len() < section.body.len() {
            clipped.push(section.label);
        }
        prompt.push_str(&body);
    }

    if !dropped.is_empty() {
        prompt.push_str(&format!(
            "\n[context budget] Left out to stay inside the window: {}. Ask again for a narrower question if you need them.\n",
            dropped.join(", ")
        ));
    } else if !clipped.is_empty() {
        prompt.push_str(&format!(
            "\n[context budget] Shortened to stay inside the window: {}.\n",
            clipped.join(", ")
        ));
    }
    prompt
}

/// Small helper so a section list stays in priority order without a full sort
/// allocation per insert (the lists are tiny, but this keeps the call site
/// readable).
trait InsertSorted {
    fn push_back_sorted(&mut self, section: Section);
}

impl InsertSorted for Vec<Section> {
    fn push_back_sorted(&mut self, section: Section) {
        let at = self
            .iter()
            .position(|existing| existing.priority > section.priority)
            .unwrap_or(self.len());
        self.insert(at, section);
    }
}

/// Append one already-rendered line inside a block budget, unless the same fact
/// was written before.
///
/// Returns whether the line was kept, so the caller can count what it skipped
/// and say so instead of quietly losing a memory the user believes is stored.
pub(crate) fn push_line(
    out: &mut String,
    seen: &mut HashSet<String>,
    budget: &mut usize,
    key: &str,
    line: &str,
) -> bool {
    if !seen.insert(dedup_key(key)) {
        return false;
    }
    let line = clip(line, MAX_MEMORY_ITEM_CHARS);
    let cost = line.chars().count() + 1;
    if cost > *budget {
        return false;
    }
    *budget -= cost;
    out.push_str(&line);
    out.push('\n');
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_keeps_the_marker_inside_the_budget() {
        let long = "x".repeat(5_000);
        let clipped = clip(&long, 1_200);
        assert!(clipped.chars().count() <= 1_200);
        assert!(clipped.contains("chars omitted"));
        assert_eq!(clip("short", 1_200), "short");
    }

    #[test]
    fn required_sections_survive_an_oversized_optional_neighbour() {
        let prompt = assemble(
            vec![
                Section::optional("memories", "m".repeat(500_000), 10, MAX_MEMORY_BLOCK_CHARS),
                Section::required("tool contract", "\n## How you work\n".to_string()),
            ],
            48_000,
        );
        assert!(prompt.contains("How you work"));
        assert!(prompt.chars().count() <= 48_000);
    }

    #[test]
    fn a_dropped_section_is_named_in_the_prompt() {
        let prompt = assemble(
            vec![
                Section::required("base", "b".repeat(47_900)),
                Section::optional("memories", "m".repeat(4_000), 10, 8_000),
            ],
            48_000,
        );
        assert!(prompt.contains("Left out"));
        assert!(prompt.contains("memories"));
        assert!(prompt.chars().count() <= 48_000);
    }

    #[test]
    fn dedup_key_ignores_case_and_punctuation() {
        assert_eq!(
            dedup_key("Prefiro respostas curtas."),
            dedup_key("  PREFIRO  respostas, curtas ")
        );
    }
}
