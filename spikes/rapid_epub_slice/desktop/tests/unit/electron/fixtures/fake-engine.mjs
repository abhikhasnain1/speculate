// A stand-in for engine/wisp-engine.exe. Speaks the launch handshake and the bootstrap endpoints so the supervisor can
// be tested without Python. FAKE_ENGINE_MODE selects a failure to simulate (see switch statements below).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};
const mode = process.env.FAKE_ENGINE_MODE || 'ok';
const runDir = arg('--run-dir');
const parentPid = Number(arg('--parent-pid'));
const buildId = arg('--build-id');
const hex = () => crypto.randomBytes(32).toString('hex');
const token = mode === 'bad-token' ? 'not-hex' : hex();
const nonce = hex();
const compat = {
  frontend_version: '0.2.0-candidate.1',
  engine_version: '0.2.0-candidate.1',
  protocol_version: '1.0',
  schema_versions:
    mode === 'bad-schema'
      ? { workspace: 3, library: 2, retrievals: 1, candidate: 2 }
      : { workspace: 3, library: 2, retrievals: 1, candidate: 1 },
};
let state = 'BOOTSTRAP';
let healthy = true;

fs.mkdirSync(runDir, { recursive: true });
if (mode === 'exit-early') process.exit(1);
if (mode === 'failure-file') {
  fs.writeFileSync(
    path.join(runDir, 'failure.json'),
    JSON.stringify({
      code: 'workspace_locked',
      message: 'Another Speculate window is using this workspace.',
    }),
  );
  process.exit(3);
}

const server = http.createServer((req, res) => {
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  if (req.headers.origin)
    return send(403, {
      detail: { code: 'browser_origin_rejected', message: 'No browser origins.' },
    });
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/health') return send(200, { ok: true });
  if (req.headers.authorization !== `Bearer ${token}`)
    return send(401, { detail: { code: 'unauthorized', message: 'Missing token.' } });
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : null;
    if (url.pathname === '/v1/health') {
      if (!healthy) return send(500, { detail: { message: 'broken' } });
      return send(200, {
        ...compat,
        instance_nonce: mode === 'bad-health-nonce' ? hex() : nonce,
        build_id: buildId,
        state,
        ready: state === 'READY',
      });
    }
    if (url.pathname === '/v1/bootstrap/initialize') {
      if (body.instance_nonce !== nonce) return send(409, { detail: { message: 'wrong nonce' } });
      state = mode === 'not-ready' ? 'BOOTSTRAP' : 'READY';
      if (mode === 'health-fails') setTimeout(() => (healthy = false), 100);
      if (mode === 'die-after-ready') setTimeout(() => process.exit(5), 150);
      return send(200, {
        ...compat,
        instance_nonce: nonce,
        build_id: buildId,
        state,
        workspace_identity: 'workspace-' + 'a'.repeat(64),
      });
    }
    if (url.pathname === '/v1/shutdown') {
      if (mode === 'ignore-shutdown') return send(200, { state: 'STOPPING' });
      send(200, { state: 'STOPPING' });
      setTimeout(() => process.exit(0), 20);
      return;
    }
    if (url.pathname === '/v2/binary') {
      res.writeHead(200, {
        'content-type': 'application/pdf',
        'x-zine-revision': '7',
        'set-cookie': 'a=b',
      });
      return res.end(Buffer.from('%PDF-1.4 fake body'));
    }
    if (url.pathname.startsWith('/v2/')) {
      return send(200, {
        method: req.method,
        path: url.pathname,
        search: url.search,
        authorization: req.headers.authorization ?? null,
        origin: req.headers.origin ?? null,
        cookie: req.headers.cookie ?? null,
        body,
      });
    }
    return send(404, { detail: { message: 'nope' } });
  });
});

// 'slow-start': the real engine spends its first seconds importing libraries before it listens or writes the handshake.
server.listen(0, '127.0.0.1', async () => {
  if (mode === 'slow-start') await new Promise((r) => setTimeout(r, 2500));
  if (mode === 'hang') return;
  const port = server.address().port;
  const handshake = {
    ...compat,
    instance_nonce: nonce,
    build_id: mode === 'bad-build' ? 'other-build' : buildId,
    pid: mode === 'bad-pid' ? process.pid + 1 : process.pid,
    parent_pid: mode === 'bad-parent' ? parentPid + 1 : parentPid,
    port: mode === 'bad-port' ? 70000 : port,
    token,
    state: 'BOOTSTRAP',
  };
  fs.writeFileSync(path.join(runDir, 'handshake.json'), JSON.stringify(handshake));
});

// Like the real engine: leave when the owner is gone.
setInterval(() => {
  try {
    process.kill(parentPid, 0);
  } catch {
    process.exit(0);
  }
}, 500).unref();
