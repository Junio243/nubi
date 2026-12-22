## Summary

Describe what changed and why.

## Type of change

- [ ] Bug fix (`fix`)
- [ ] Feature (`feat`)
- [ ] Security hardening (`security`)
- [ ] Documentation (`docs`)
- [ ] CI / tooling (`chore` / `ci`)

## Verification checklist

- [ ] `npm run lint` passes
- [ ] `npm test` passes
- [ ] `npm run build` passes
- [ ] `cargo test --locked --all-targets` passes (with `NUBI_DISABLE_OS_KEYCHAIN=1` in headless environments)
- [ ] Playwright E2E passes (if UI/gateway flows changed)
- [ ] Screenshots attached for UI changes (Light & Dark themes, `pt-BR` & `en` if applicable)
- [ ] No secrets, tokens, API keys, or personal data committed
- [ ] Changes follow the Apache-2.0 license and preserve existing security boundaries
