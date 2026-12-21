// Minimal SMTP client (STARTTLS / TLS, AUTH LOGIN) — sends plain-text + HTML email without extra packages.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';

function client(socket) {
  let buf = ''; const waiters = [];
  const onData = (d) => {
    buf += d.toString('utf8');
    // a full reply ends with a line "NNN text" (no dash after the code)
    const lines = buf.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i])) {
        const reply = lines.slice(0, i + 1).join('\n'); buf = lines.slice(i + 1).join('\r\n');
        waiters.shift()?.res(reply); return onData('');
      }
    }
  };
  // one error listener for the whole conversation (adding one per command leaked listeners)
  const onError = (e) => { while (waiters.length) waiters.shift().rej(e); };
  socket.on('data', onData);
  socket.on('error', onError);
  const read = () => new Promise((res, rej) => waiters.push({ res, rej }));
  const cmd = async (line, expect) => {
    if (line !== null) socket.write(line + '\r\n');
    const r = await read();
    if (expect && !expect.includes(Number(r.slice(0, 3)))) throw new Error(`SMTP ${line ? line.split(' ')[0] : 'greeting'}: ${r.split('\n').pop()}`);
    return r;
  };
  return { cmd, socket, detach: () => { socket.off('data', onData); socket.off('error', onError); } };
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const encHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export async function sendMail(cfg, { to, subject, text, html }) {
  const { host, port = 587, secure = Number(port) === 465, user, pass, from } = cfg;
  if (!host || !from) throw new Error('Email (SMTP) is not configured');
  let sock = await new Promise((res, rej) => {
    const s = secure ? tls.connect({ host, port, servername: host }, () => res(s)) : net.connect({ host, port }, () => res(s));
    s.setTimeout(20000, () => s.destroy(new Error('SMTP timeout'))); s.once('error', rej);
  });
  let c = client(sock);
  try {
    await c.cmd(null, [220]);
    const name = os.hostname() || 'wasteless';
    let ehlo = await c.cmd(`EHLO ${name}`, [250]);
    if (!secure && /STARTTLS/i.test(ehlo)) {
      await c.cmd('STARTTLS', [220]); c.detach();
      sock = await new Promise((res, rej) => { const s = tls.connect({ socket: sock, servername: host }, () => res(s)); s.once('error', rej); });
      c = client(sock);
      ehlo = await c.cmd(`EHLO ${name}`, [250]);
    }
    if (user) { await c.cmd('AUTH LOGIN', [334]); await c.cmd(b64(user), [334]); await c.cmd(b64(pass || ''), [235]); }
    const fromAddr = (from.match(/<([^>]+)>/) || [null, from])[1];
    await c.cmd(`MAIL FROM:<${fromAddr}>`, [250]);
    for (const r of [].concat(to)) await c.cmd(`RCPT TO:<${r}>`, [250, 251]);
    await c.cmd('DATA', [354]);
    const boundary = 'wl' + Date.now().toString(36);
    const msg = [`From: ${from}`, `To: ${[].concat(to).join(', ')}`, `Subject: ${encHeader(subject)}`, `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
      `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(text || '').replace(/.{76}/g, '$&\r\n'),
      `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(html || `<p>${(text || '').replace(/[&<>]/g, (x) => `&#${x.charCodeAt(0)};`)}</p>`).replace(/.{76}/g, '$&\r\n'),
      `--${boundary}--`, ''].join('\r\n');
    await c.cmd(msg.replace(/^\./gm, '..') + '\r\n.', [250]);
    await c.cmd('QUIT', [221]).catch(() => {});
  } finally { sock.destroy(); }
}
