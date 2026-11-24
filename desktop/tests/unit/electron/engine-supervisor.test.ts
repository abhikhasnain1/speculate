// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EngineSupervisor,
  isCompatible,
  isLoopbackUrl,
  isSafeRelative,
  resolveEngineMode,
  validManifestHeader,
} from '../../../electron/engine-supervisor';
import { isAlive, makePackage, packagedSupervisor, sha256, tempDir, waitFor } from './helpers';

const running: EngineSupervisor[] = [];
afterEach(async () => {
  for (const s of running.splice(0)) await s.shutdown();
});
function track(s: EngineSupervisor): EngineSupervisor {
  running.push(s);
  return s;
}

describe('packaged launch and handshake', () => {
  it('verifies the handshake, initializes the workspace and serves an endpoint', async () => {
    const { supervisor, pids } = packagedSupervisor(makePackage(), 'ok');
    track(supervisor);
    const status = await supervisor.start();
    expect(status.phase).toBe('running');
    expect(status.ready).toBe(true);
    expect(status.workspaceIdentity).toMatch(/^workspace-[a]{64}$/);
    const endpoint = supervisor.endpoint();
    expect(endpoint?.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(endpoint?.token).toMatch(/^[0-9a-f]{64}$/);
    // The token is never part of the public status.
    expect(JSON.stringify(supervisor.status())).not.toContain(endpoint!.token);
    expect(isAlive(pids[0])).toBe(true);
  });

  it.each([
    ['bad-build', /different build|launch identity/],
    ['bad-pid', /launch identity/],
    ['bad-parent', /launch identity/],
    ['bad-port', /invalid startup response/],
    ['bad-token', /invalid startup response/],
    ['bad-schema', /launch identity/],
  ])('refuses a bad handshake (%s) and kills the engine', async (mode, message) => {
    const { supervisor, pids } = packagedSupervisor(makePackage(), mode);
    track(supervisor);
    const status = await supervisor.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(message);
    expect(supervisor.endpoint()).toBeNull();
    await waitFor(() => !isAlive(pids[0]));
  });

  it('hands the app version to the engine it starts', async () => {
    let seen: NodeJS.ProcessEnv | undefined;
    const { supervisor } = packagedSupervisor(makePackage(), 'ok', {
      appVersion: '1.2.3',
      spawnEngine: (_exe, _args, options) => {
        seen = options.env;
        throw new Error('stop here');
      },
    });
    track(supervisor);
    await supervisor.start();
    expect(seen?.SPECULATE_APP_VERSION).toBe('1.2.3');
  });

  it('surfaces the engine failure file', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'failure-file');
    track(supervisor);
    const status = await supervisor.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toBe('Another Speculate window is using this workspace.');
  });

  it('fails when the engine dies during startup', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'exit-early');
    track(supervisor);
    const status = await supervisor.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(/closed during startup/);
  });

  it('fails when the engine never answers within the timeout', async () => {
    const { supervisor, pids } = packagedSupervisor(makePackage(), 'hang', { startTimeoutMs: 400 });
    track(supervisor);
    const status = await supervisor.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(/did not start in time/);
    await waitFor(() => !isAlive(pids[0]));
  });

  it('rejects a health response from another launch', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'bad-health-nonce');
    track(supervisor);
    const status = await supervisor.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(/different build or launch/);
  });

  it('fails when the workspace does not reach READY', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'not-ready');
    track(supervisor);
    const status = await supervisor.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(/workspace did not finish opening/);
  });
});

describe('health polling', () => {
  it('detects an engine that dies after it was ready', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'die-after-ready');
    track(supervisor);
    await supervisor.start();
    expect(supervisor.status().ready).toBe(true);
    await waitFor(() => supervisor.status().phase === 'failed');
    expect(supervisor.status().message).toMatch(/engine stopped|connection failed/);
    expect(supervisor.status().message).toMatch(/Restart the engine to recover your last draft/);
    expect(supervisor.endpoint()).toBeNull();
  });

  it('fails after three consecutive failed health checks', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'health-fails');
    track(supervisor);
    await supervisor.start();
    await waitFor(() => supervisor.status().phase === 'failed');
    expect(supervisor.status().message).toMatch(/connection failed/);
  });

  it('emits status events', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'ok');
    track(supervisor);
    const phases: string[] = [];
    supervisor.on('status', (s: { phase: string }) => phases.push(s.phase));
    await supervisor.start();
    expect(phases).toEqual(['verifying', 'waiting', 'checking', 'initializing', 'running']);
  });
});

describe('restart and shutdown', () => {
  it('restarts into a new engine process with a new token', async () => {
    const { supervisor, pids } = packagedSupervisor(makePackage(), 'ok');
    track(supervisor);
    await supervisor.start();
    const first = supervisor.endpoint()!;
    const status = await supervisor.restart();
    expect(status.phase).toBe('running');
    const second = supervisor.endpoint()!;
    expect(second.token).not.toBe(first.token);
    expect(second.baseUrl).not.toBe(first.baseUrl);
    expect(pids).toHaveLength(2);
    await waitFor(() => !isAlive(pids[0]));
    expect(isAlive(pids[1])).toBe(true);
  });

  it('recovers with a restart after a failure', async () => {
    const { supervisor } = packagedSupervisor(makePackage(), 'exit-early');
    track(supervisor);
    expect((await supervisor.start()).phase).toBe('failed');
    expect((await supervisor.restart()).phase).toBe('failed'); // still broken, but the restart path runs cleanly
  });

  it('asks the engine to stop, then waits for it to exit', async () => {
    const { supervisor, pids } = packagedSupervisor(makePackage(), 'ok');
    await supervisor.start();
    await supervisor.shutdown();
    expect(isAlive(pids[0])).toBe(false);
    expect(supervisor.status().phase).toBe('stopped');
    expect(supervisor.endpoint()).toBeNull();
  });

  it('kills an engine that ignores the shutdown request', async () => {
    const { supervisor, pids } = packagedSupervisor(makePackage(), 'ignore-shutdown', {
      shutdownGraceMs: 300,
    });
    await supervisor.start();
    const started = Date.now();
    await supervisor.shutdown();
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
    await waitFor(() => !isAlive(pids[0]));
  });

  it('a window closed while the engine is still starting ends it at once, without the shutdown grace', async () => {
    const lines: string[] = [];
    const logger = {
      info: (m: string) => lines.push(m),
      warn: (m: string) => lines.push(m),
      error: (m: string) => lines.push(m),
    };
    const { supervisor, pids } = packagedSupervisor(makePackage(), 'slow-start', {
      shutdownGraceMs: 4000,
      logger,
    });
    track(supervisor);
    const starting = supervisor.start();
    await waitFor(() => supervisor.status().phase === 'waiting');
    await new Promise((r) => setTimeout(r, 300)); // the engine is running but not listening: there is no token to ask with
    const began = Date.now();
    await supervisor.shutdown();
    expect(Date.now() - began).toBeLessThan(2000);
    expect(supervisor.status().phase).toBe('stopped');
    await starting;
    await waitFor(() => !isAlive(pids[0]), 2000);
    expect(lines.some((l) => /ignored the shutdown/.test(l))).toBe(false);
    expect(lines.some((l) => /before it was ready/.test(l))).toBe(true);
    expect(supervisor.endpoint()).toBeNull();
  });

  it('removes the run directory', async () => {
    const tempRoot = tempDir('speculate-run-');
    const { supervisor } = packagedSupervisor(makePackage(), 'ok', { tempRoot });
    await supervisor.start();
    expect(fs.readdirSync(tempRoot).filter((n) => n.startsWith('wisp-launch-'))).toHaveLength(1);
    await supervisor.shutdown();
    expect(fs.readdirSync(tempRoot).filter((n) => n.startsWith('wisp-launch-'))).toHaveLength(0);
  });
});

describe('manifest verification', () => {
  it('fails without a manifest', async () => {
    const pkg = makePackage();
    fs.rmSync(pkg.manifestPath);
    const { supervisor } = packagedSupervisor(pkg, 'ok');
    expect((await supervisor.start()).message).toMatch(/build is incomplete/);
  });

  it('fails when an installed file was changed', async () => {
    const pkg = makePackage();
    fs.writeFileSync(`${pkg.root}/engine/wisp-engine.exe`, 'tampered');
    const { supervisor, pids } = packagedSupervisor(pkg, 'ok');
    const status = await supervisor.start();
    expect(status.message).toMatch(/missing or changed/);
    expect(pids).toHaveLength(0);
  });

  it('fails on a version mismatch in the header', async () => {
    const pkg = makePackage((m) => (m.protocol_version = '9.9'));
    const { supervisor } = packagedSupervisor(pkg, 'ok');
    expect((await supervisor.start()).message).toMatch(/versions do not match/);
  });

  it('fails on unsafe or duplicate file paths', async () => {
    const hash = sha256('x');
    for (const entries of [
      [{ path: '../evil.dll', sha256: hash }],
      [{ path: 'C:/evil.dll', sha256: hash }],
      [
        { path: 'engine/wisp-engine.exe', sha256: hash },
        { path: 'ENGINE/wisp-engine.exe', sha256: hash },
      ],
    ]) {
      const pkg = makePackage((m) => (m.files = entries));
      const { supervisor } = packagedSupervisor(pkg, 'ok');
      expect((await supervisor.start()).phase).toBe('failed');
    }
  });

  it('fails when the engine is not in the file list', async () => {
    const pkg = makePackage();
    fs.writeFileSync(`${pkg.root}/other.txt`, 'x');
    const m = { ...pkg.manifest, files: [{ path: 'other.txt', sha256: sha256('x') }] };
    fs.writeFileSync(pkg.manifestPath, JSON.stringify(m));
    const { supervisor } = packagedSupervisor(pkg, 'ok');
    expect((await supervisor.start()).message).toMatch(/engine is missing/);
  });

  it('validates headers, relative paths and loopback URLs', () => {
    expect(isSafeRelative('engine/wisp-engine.exe')).toBe(true);
    for (const bad of ['', '/abs', 'a/../b', 'a\\b', 'c:/x', './x', 'a//b'])
      expect(isSafeRelative(bad)).toBe(false);
    expect(isLoopbackUrl('http://127.0.0.1:8765')).toBe(true);
    expect(isLoopbackUrl('http://localhost:1')).toBe(true);
    for (const bad of [
      'http://example.com',
      'http://127.0.0.1.evil.com',
      'ftp://127.0.0.1',
      'http://u:p@127.0.0.1',
      'nonsense',
    ])
      expect(isLoopbackUrl(bad)).toBe(false);
    expect(isCompatible({})).toBe(false);
    expect(validManifestHeader({})).toBe(false);
  });
});

describe('development and external engines', () => {
  function startHealthServer(
    port = 0,
  ): Promise<{ url: string; close: () => Promise<void>; port: number }> {
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
      server.listen(port, '127.0.0.1', () => {
        const p = (server.address() as AddressInfo).port;
        resolve({
          url: `http://127.0.0.1:${p}`,
          port: p,
          close: () => new Promise((r) => server.close(() => r())),
        });
      });
    });
  }

  it('attaches to a reachable dev engine without a token', async () => {
    const engine = await startHealthServer();
    const s = track(
      new EngineSupervisor({ mode: 'development', engineUrl: engine.url, healthIntervalMs: 50 }),
    );
    expect((await s.start()).phase).toBe('running');
    expect(s.endpoint()).toEqual({ baseUrl: engine.url, token: '' });
    await engine.close();
  });

  it('reports an unreachable dev engine and recovers when it appears', async () => {
    const probe = await startHealthServer();
    await probe.close();
    const s = track(
      new EngineSupervisor({
        mode: 'development',
        engineUrl: probe.url,
        healthIntervalMs: 50,
        requestTimeoutMs: 300,
      }),
    );
    const status = await s.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(/could not reach the engine/);
    const back = await startHealthServer(probe.port);
    await waitFor(() => s.status().phase === 'running', 6000);
    expect(s.endpoint()?.baseUrl).toBe(back.url);
    await back.close();
  });

  it('refuses a non-loopback engine URL', async () => {
    const s = track(
      new EngineSupervisor({ mode: 'external', engineUrl: 'http://example.com:8765' }),
    );
    const status = await s.start();
    expect(status.phase).toBe('failed');
    expect(status.message).toMatch(/loopback/);
  });

  it('mock mode needs no engine', async () => {
    const s = track(new EngineSupervisor({ mode: 'mock' }));
    expect((await s.start()).phase).toBe('running');
    expect(s.endpoint()?.token).toBe('');
  });
});

describe('resolveEngineMode', () => {
  const base = { packaged: false, packageRoot: tempDir('speculate-nomanifest-') };
  it('defaults to the dev engine on 8765', () => {
    expect(resolveEngineMode({ env: {}, ...base })).toEqual({
      mode: 'development',
      engineUrl: 'http://127.0.0.1:8765',
    });
  });
  it('honours SPECULATE_ENGINE_URL (loopback only) and SPECULATE_MOCK in source builds', () => {
    expect(
      resolveEngineMode({ env: { SPECULATE_ENGINE_URL: 'http://127.0.0.1:9' }, ...base }).mode,
    ).toBe('external');
    expect(
      resolveEngineMode({ env: { SPECULATE_ENGINE_URL: 'http://evil.example' }, ...base }).error,
    ).toMatch(/loopback/);
    expect(resolveEngineMode({ env: { SPECULATE_MOCK: '1' }, ...base }).mode).toBe('mock');
  });
  it('uses the packaged engine when a manifest exists, and ignores overrides when packaged', () => {
    const pkg = makePackage();
    expect(resolveEngineMode({ env: {}, packaged: false, packageRoot: pkg.root }).mode).toBe(
      'packaged',
    );
    const packaged = resolveEngineMode({
      env: { SPECULATE_ENGINE_URL: 'http://127.0.0.1:9', SPECULATE_MOCK: '1' },
      packaged: true,
      packageRoot: pkg.root,
    });
    expect(packaged.mode).toBe('packaged');
  });
});
