# Changelog

## Unreleased

- Start empty and design the first team from a goal. Existing data stays in place.
- Run bounded tool turns with chat approvals, workspace verification and an activity history. Add opt-in connectors, team creation, workflow drafts and scheduling.
- Reject incomplete tool blocks, surface failed tasks and start interval jobs without a manual first run.

## 0.1.0-beta.3

- **Open-source launch readiness:** added bilingual documentation (`README.md` in English and `README.pt-BR.md` in Portuguese), `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), issue and pull request templates, Dependabot configuration, and Alxia website (`https://alxia.me`) / contact (`contato@alxia.me`) details.
- **Security hardening:** upgraded `rusqlite` to `0.41.1` (bundled `libsqlite3-sys` `0.39.1`, fixing `RUSTSEC-2026-0459` / CVE-2026-119375), restricted embedded browser URLs (`nubi_browser_dock`) to `http` and `https`, enforced shared `owner/repo` validation across GitHub API calls, and blocked `\r`/`\n` control newlines in Windows script shim arguments. Added `.gitleaks.toml`, `src-tauri/.cargo/audit.toml`, and a blocking CI security audit job.
- **Release pipeline:** added automated `SHA256SUMS.txt` generation and upload to the GitHub Actions release workflow, bumped Windows WiX version to `0.1.0.3`, and added bilingual release notes in `docs/releases/v0.1.0-beta.3.md`.
- **Documentation consistency:** updated `SECURITY.md`, `CONTRIBUTING.md`, and `ROADMAP.md` to document unsigned beta installers, checksum verification, DCO/Apache-2.0 contributions, and reproducible test commands.

## 0.1.0-beta.2

- Ten configurable 3D companions share a WebGL 2 renderer. The launcher tracks activity, supports pointer and keyboard reordering, and stores preferences locally.
- Vector portraits remain available without WebGL. Active animations respect reduced motion.
- Windows, Linux and macOS downloads are also distributed in a private installer bundle.

## 0.1.0-beta.1 (draft)

- Browser sign-in replaces gateway links. Configure allowed origins before upgrading remote clients. Rotate tokens exposed in old URLs or daemon logs.
- Windows terminal jobs have process and memory limits. Agent directives check tool grants and shell approval. Unreadable encrypted vaults reject updates.
- Team previews use supervised agents and keep the selected model. Weekly, daily and hourly phrases in English and Portuguese suggest intervals. Review and opt in to scheduling before activation.
- New desktop icons, mascot charms, a launcher interaction and live group chat reactions. The launcher supports keyboard activation and reduced motion.
