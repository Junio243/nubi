## Summary

Beta 6 introduces the foundational architecture for Nubi as a genuine intelligent companion that learns, remembers, and evolves with the user.

## Major Features

### Advanced Cognitive Memory System (memory.rs - ~2000 lines)
- Three memory types: Episodic (events), Semantic (facts), Procedural (skills)
- Automatic fact extraction during conversations (no keyword triggers)
- Periodic consolidation (hourly): deduplication, archival, pattern learning
- Hybrid search: FTS5 + future vector embedding support
- Cross-conversation retrieval with relevance scoring
- Learning from execution: Records success/failure patterns per tool combination
- Full transparency and control: View, edit, delete; privacy modes; never stores credentials
- Auto-export to MEMORY.md, SOUL.md, USER.md, AGENTS.md, HEARTBEAT.md, TOOLS.md

### Persistent Identity and Personality (identity.rs - ~800 lines)
- SOUL.md: Core values, personality traits, communication style, evolution log
- HEARTBEAT.md: Active goals, recurring tasks, monitoring, milestones, reviews
- Proactive heartbeat: Runs every 5 min, executes schedules, checks monitors, detects stalled goals
- Personality evolution: Tracked with triggers, confidence, before/after state

### Integration Points
- orchestrator.rs: Memory/Identity managers integrated, scheduler runs heartbeat + consolidation
- gateway.rs: 8 new RPC commands for cognitive memory operations
- goals.rs: Learning from execution patterns stored in procedural memory
- storage.rs: New cognitive_memories + cognitive_memories_fts tables with indexes

## Testing
- 81 tests passing (80 unit + 1 integration)
- All existing Beta 5 tests pass
- New tests: test_cognitive_memory_schema, test_memory_type_serialization, test_identity_schema, test_soul_profile_serialization

## Files Changed
- New: src-tauri/src/memory.rs, src-tauri/src/identity.rs, docs/releases/v0.1.0-beta.6.md
- Modified: src-tauri/src/orchestrator.rs, src-tauri/src/gateway.rs, src-tauri/src/goals.rs, src-tauri/src/storage.rs, src-tauri/src/lib.rs, src-tauri/Cargo.toml, package.json, src-tauri/tauri.conf.json, CHANGELOG.md, DEVELOPMENT_PROGRESS.md

## Version Bump
0.1.0-beta.5 to 0.1.0-beta.6