export function isRead(req, source) {
  if (req.scope === 'goal.intelligent_navigate' || req.scope === 'goal.browser_inspect') return req.target === source;
  if (req.scope !== 'goal.browser') return false;
  try {
    const args = JSON.parse(req.target);
    return args.url === source && Object.keys(args).every(k => ['url', 'steps'].includes(k)) &&
      (args.steps === undefined || (Array.isArray(args.steps) && args.steps.length === 1 &&
        args.steps[0].op === 'read' && Object.keys(args.steps[0]).length === 1));
  } catch { return false; }
}
