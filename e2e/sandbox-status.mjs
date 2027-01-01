// Only diagnose the daemon's refusal. A failed command includes its sandbox
// name and arbitrary stdout/stderr in the validation error.
export function sandboxUnavailable(run) {
  const error = run.sendError?.detail ?? '';
  return !error.includes('The command did not finish successfully') &&
    /This Linux kernel has no Landlock support|\bsandbox (?:is )?(?:unavailable|not supported)\b/i.test(error);
}
