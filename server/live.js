// Live updates over WebSocket (/ws). Clients are authenticated with the same session cookie.
// Events: notification, listing, request, location, version — dashboards refresh what they show.
import { WebSocketServer } from './vendor/ws/wrapper.mjs';
import { resolveUser } from './lib/auth.js';
import { setNotifyHook } from './db.js';

const clients = new Set(); // { ws, user }
let wss = null;

export function attachLive(server) {
  wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
    const { user } = resolveUser(req);
    if (!user) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c = { ws, user, alive: true };
      clients.add(c);
      ws.on('pong', () => { c.alive = true; });
      ws.on('message', () => {}); // clients only listen
      ws.on('close', () => clients.delete(c));
      ws.send(JSON.stringify({ type: 'hello' }));
    });
  });
  // drop dead connections
  setInterval(() => { for (const c of clients) { if (!c.alive) { c.ws.terminate(); clients.delete(c); continue; } c.alive = false; try { c.ws.ping(); } catch {} } }, 30e3).unref();
  setNotifyHook((n) => publish({ userIds: n.userId ? [n.userId] : [], orgIds: n.orgId ? [n.orgId] : [] }, { type: 'notification', kind: n.kind, id: n.id, title: n.title, category: n.category, priority: n.priority }));
}

// to: { userIds, orgIds, roles: ['admin','ngo'], all }
export function publish(to, event) {
  if (!wss) return;
  const msg = JSON.stringify(event);
  for (const c of clients) {
    const u = c.user;
    const hit = to.all || to.userIds?.includes(u.id) || (u.org_id && to.orgIds?.includes(u.org_id)) || to.roles?.includes(u.role);
    if (hit && c.ws.readyState === 1) c.ws.send(msg);
  }
}
export const liveCount = () => clients.size;
