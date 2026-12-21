// Lets server features (AI assistant, SMS commands, IVR) call the REST API as a given user,
// so they go through exactly the same validation and permission checks as the dashboards.
let router = null;
export const setRouter = (r) => { router = r; };
export async function invoke(user, method, path, body = {}, query = {}) {
  const m = router.match(method, path);
  if (!m) throw new Error('Unknown route ' + path);
  const ctx = { req: { method, headers: {}, url: path }, res: null, params: m.params, query, lang: user?.lang || 'en', body, user, via: 'internal', ip: 'internal' };
  let out;
  for (const h of m.route.handlers) out = await h(ctx);
  return out;
}
