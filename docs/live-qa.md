# Nubi Live QA

A separate acceptance runner checks the actual Rust daemon, not a mocked RPC or model reply. It creates a fresh temporary profile, authenticates through a random local token, and deletes the profile after execution. It verifies file bytes on disk against the daemon response and reported receipt hash. Report artifacts contain scenario statuses, compact evidence and usage, not raw prompts, API responses, logs, screenshots, credentials or the profile database.

## Offline (no external AI)

The existing Ubuntu CI job runs this automatically after the existing tests. It uses the actual daemon and React UI, tests a clean profile and authentication, verifies local file creation/denial, terminal exit status, a real two-step routine with approval, persisted memory, restart persistence, and zero external inference tokens. Existing Rust, UI, accessibility, security, and browser tests are unchanged. An unavailable sandbox is **blocked**, never bypassed or counted as success. Offline mode cannot prove model inference.

For a local run with built daemon, Node 22+, npm dependencies, and Playwright Chromium:

```sh
cargo build --locked --manifest-path src-tauri/Cargo.toml --bin nubi-daemon
npx playwright install chromium
export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"
node e2e/live-qa.mjs
```

On Linux the runner requires a working Chromium sandbox and Landlock. `--backend-only` explicitly skips the UI and may be used with `NUBI_QA_DAEMON=/path/to/nubi-daemon`. It cannot substitute for UI validation.

## Live (explicit authorization only)

1. In GitHub repository **Settings → Environments**, create `nubi-live-qa`. Restrict deployment branches to trusted branches reviewed by the owner; require manual approval if supported. Do not enable untrusted fork branches. The workflow will run the selected branch's code with the provider credential, so review that commit before approving.
2. Add environment secret `NUBI_LIVE_API_KEY` (a dedicated, limited NVIDIA API token) and environment variable `NUBI_LIVE_MODEL` (the exact currently available chat model ID, no automatic fallback). Do not place credentials in repository files, workflow inputs, or chat. Configure a provider-side rate/billing limit or only a free authorized key before running; the Nubi economy budget is not an external billing guarantee.
3. From **Actions → Nubi Live QA (real provider)** select the trusted branch and Run workflow. For an unmerged branch while the new workflow is not registered on the default branch, try **Actions → Nubi CI** on that branch with the `live_qa` checkbox, or `gh workflow run ci.yml --ref feat/alxia-nubi-core-and-studio-rebuild -f live_qa=true`. If GitHub still exposes only the default branch's input schema, the new input will not be dispatchable until registered; do not merge solely to run it.
4. Review the Actions summary and download `nubi-live-qa-provider`. The live mode validates an actual provider response, configured agent model, Home UI real chat, and a bounded public HTTPS research task using the Nubi browser with a goal-scoped observed source and matching file receipt. Only exact synthetic targets are approved; unexpected actions are denied. The endpoint is fixed to NVIDIA, and only the real-provider step receives the secret. No paid provider runs automatically.

## Reading the results

- **passed**: evidence passed all assertions for the named scenario.
- **failed**: a contract/evidence assertion did not pass.
- **blocked**: missing credential/provider or sandbox capability prevented validation (also fails the job).
- **skipped**: intentionally untested in the mode. No implication of success.

The UI driver is Chromium against the real React frontend and backend (not Windows native WebView). Direct RPC is used where the test is labeled backend. This first suite does not establish native Windows/macOS GUI, authenticated external connectors, every provider, general web search, collaboration/consolidation across multiple live agents, or long-running automation/cron behavior. Those remain separate acceptance scenarios. The runner stops on setup failures and reports partial evidence; CI build failures may occur before a report exists. The workflow never releases or merges code.
