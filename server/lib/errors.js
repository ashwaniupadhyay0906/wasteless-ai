// Keeps the most recent server errors in memory for Admin → System health
export const recentErrors = [];
export const startedAt = new Date().toISOString();
export function recordError(method, url, err) {
  recentErrors.push({ time: new Date().toISOString(), route: `${method} ${url}`, message: String(err?.message || err).slice(0, 300) });
  if (recentErrors.length > 200) recentErrors.shift();
}
