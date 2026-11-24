// Port of godot/scripts/backend_supervisor.gd: launches (packaged) or attaches to (development) the Python engine,
// verifies the launch handshake, polls health, restarts on request, and stops the engine on exit.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EngineMode, EngineStatus } from '../src/lib/platform';

export const FRONTEND_VERSION = '0.2.0-candidate.1';
export const PROTOCOL_VERSION = '1.0';
export const SCHEMA_VERSIONS: Readonly<Record<string, number>> = {
  workspace: 3,
  library: 2,
  retrievals: 1,
  candidate: 1,
};
export const MANIFEST_NAME = 'speculate-build.json';
export const ENGINE_RELATIVE_PATH = 'engine/wisp-engine.exe';
export const DEV_ENGINE_URL = 'http://127.0.0.1:8765';

export interface EngineEndpoint {
  baseUrl: string;
  token: string;
}

export interface SupervisorLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export type SpawnEngine = (exe: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface SupervisorOptions {
  mode: EngineMode;
  /** Folder holding the manifest and engine/ (the folder of the executable). Packaged mode only. */
  packageRoot?: string;
  /** Development / external engine URL. Must be loopback. Defaults to the dev engine on 8765. */
  engineUrl?: string;
  /** Absolute workspace folder passed as --data-root. */
  dataRoot?: string;
  /** PID the engine must see as its owner (this process). */
  parentPid?: number;
  tempRoot?: string;
  spawnEngine?: SpawnEngine;
  /** The app's version (app.getVersion()), passed to the engine as SPECULATE_APP_VERSION. */
  appVersion?: string;
  fetchImpl?: typeof fetch;
  logger?: SupervisorLogger;
  healthIntervalMs?: number;
  startTimeoutMs?: number;
  shutdownGraceMs?: number;
  requestTimeoutMs?: number;
  pollIntervalMs?: number;
}

type Json = Record<string, unknown>;

const HEX64 = /^[0-9a-f]{64}$/;
const BUILD_ID = /^[A-Za-z0-9._-]{1,100}$/;

export function isHexToken(value: unknown): boolean {
  return typeof value === 'string' && HEX64.test(value);
}

export function isLoopbackUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
      u.username === '' &&
      u.password === ''
    );
  } catch {
    return false;
  }
}

/** Same contract as WispBackendSupervisor._compatible. */
export function isCompatible(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const v = value as Json;
  if (
    v.frontend_version !== FRONTEND_VERSION ||
    v.engine_version !== FRONTEND_VERSION ||
    v.protocol_version !== PROTOCOL_VERSION
  )
    return false;
  const schemas = v.schema_versions;
  if (!schemas || typeof schemas !== 'object' || Array.isArray(schemas)) return false;
  const keys = Object.keys(schemas);
  if (keys.length !== Object.keys(SCHEMA_VERSIONS).length) return false;
  for (const [key, expected] of Object.entries(SCHEMA_VERSIONS)) {
    const got = (schemas as Json)[key];
    if (typeof got !== 'number' || got !== expected) return false;
  }
  return true;
}

export function isSafeRelative(rel: string): boolean {
  if (!rel || rel.includes(':') || rel.includes('\\') || rel.startsWith('/')) return false;
  const parts = rel.split('/');
  return !parts.includes('..') && !parts.includes('.') && !parts.includes('');
}

export function validManifestHeader(m: Json): boolean {
  if (!isCompatible(m)) return false;
  if (m.format_version !== 1) return false;
  if (typeof m.build_id !== 'string' || !BUILD_ID.test(m.build_id)) return false;
  return (
    m.engine_path === ENGINE_RELATIVE_PATH &&
    isHexToken(m.engine_source_sha256) &&
    isHexToken(m.engine_environment_sha256)
  );
}

function readJson(file: string, maxBytes = 4 * 1024 * 1024): Json | null {
  try {
    const stat = fs.statSync(file);
    if (stat.size > maxBytes) return null;
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Json) : null;
  } catch {
    return null;
  }
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve())
      .on('error', reject);
  });
  return hash.digest('hex');
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class EngineSupervisor extends EventEmitter {
  private readonly o: Required<
    Pick<
      SupervisorOptions,
      | 'healthIntervalMs'
      | 'startTimeoutMs'
      | 'shutdownGraceMs'
      | 'requestTimeoutMs'
      | 'pollIntervalMs'
      | 'mode'
    >
  > &
    SupervisorOptions;
  private state: EngineStatus;
  private child: ChildProcess | null = null;
  private exited = true;
  private manifest: Json = {};
  private handshake: Json = {};
  private runDir = '';
  private token = '';
  private baseUrl = '';
  private generation = 0;
  private timer: NodeJS.Timeout | null = null;
  private healthFailures = 0;
  private starting: Promise<EngineStatus> | null = null;

  constructor(options: SupervisorOptions) {
    super();
    this.o = {
      healthIntervalMs: 5000,
      startTimeoutMs: 90_000,
      shutdownGraceMs: 12_000,
      requestTimeoutMs: 5000,
      pollIntervalMs: 50,
      ...options,
    };
    this.state = { phase: 'idle', mode: options.mode, message: '', ready: false };
  }

  status(): EngineStatus {
    return { ...this.state };
  }

  /** The loopback endpoint and token for the API bridge, or null when no engine is ready. */
  endpoint(): EngineEndpoint | null {
    return this.state.ready && this.baseUrl ? { baseUrl: this.baseUrl, token: this.token } : null;
  }

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    this.o.logger?.[level](`engine: ${message}`);
  }

  private set(patch: Partial<EngineStatus>): void {
    this.state = { ...this.state, ...patch };
    this.emit('status', this.status());
  }

  /** Starts (or attaches to) the engine. Resolves with the final status; never rejects. */
  start(): Promise<EngineStatus> {
    if (this.starting) return this.starting;
    if (!['idle', 'stopped', 'failed', 'restarting'].includes(this.state.phase))
      return Promise.resolve(this.status());
    const generation = ++this.generation;
    this.starting = this.launch(generation)
      .catch((error: unknown) => {
        if (generation === this.generation) this.fail(`Unexpected engine error: ${String(error)}`);
      })
      .then(() => this.status())
      .finally(() => {
        this.starting = null;
      });
    return this.starting;
  }

  private async launch(generation: number): Promise<void> {
    this.healthFailures = 0;
    this.handshake = {};
    this.token = '';
    this.baseUrl = '';
    if (this.o.mode === 'mock') {
      // Any loopback address: MSW answers /v2/* in this process. (Port 1 is on fetch's bad-port list.)
      this.baseUrl = 'http://127.0.0.1:65500';
      this.set({
        phase: 'running',
        ready: true,
        message: 'Using the built-in mock engine.',
        baseUrl: this.baseUrl,
      });
      return;
    }
    if (this.o.mode === 'development' || this.o.mode === 'external') {
      await this.attach(generation);
      return;
    }
    await this.launchPackaged(generation);
  }

  // ---------------------------------------------------------------- development / external
  private async attach(generation: number): Promise<void> {
    const url = (this.o.engineUrl ?? DEV_ENGINE_URL).replace(/\/+$/, '');
    if (!isLoopbackUrl(url)) {
      this.fail('The engine URL must be a loopback address (127.0.0.1 or localhost).');
      return;
    }
    this.baseUrl = url;
    this.set({
      phase: 'checking',
      ready: false,
      message: 'Connecting to the development engine...',
      baseUrl: url,
    });
    const r = await this.http('GET', '/health');
    if (generation !== this.generation) return;
    if (!r.ok) {
      this.fail(
        `Speculate could not reach the engine at ${url}. Start it with scripts/start_engine.ps1.`,
        false,
      );
      this.scheduleHealth(generation, 2000);
      return;
    }
    this.set({ phase: 'running', ready: true, message: 'Connected to the development engine.' });
    this.scheduleHealth(generation);
  }

  // ---------------------------------------------------------------- packaged
  private async launchPackaged(generation: number): Promise<void> {
    const root = this.o.packageRoot;
    if (!root)
      return this.fail(
        'The Speculate build is incomplete. Extract the complete package into one folder.',
      );
    const manifestPath = path.join(root, MANIFEST_NAME);
    this.set({ phase: 'verifying', ready: false, message: 'Checking the installed files...' });
    const manifest = readJson(manifestPath);
    if (!manifest)
      return this.fail(
        'The Speculate build is incomplete. Extract the complete package into one folder.',
      );
    if (!validManifestHeader(manifest))
      return this.fail(
        'The launcher and engine versions do not match. Extract a complete copy of this build.',
      );
    this.manifest = manifest;
    const entries = manifest.files;
    if (!Array.isArray(entries) || entries.length === 0)
      return this.fail("The build's file list is missing. Extract the complete package again.");
    const enginePath = String(manifest.engine_path);
    const seen = new Set<string>();
    let foundEngine = false;
    for (const entry of entries as unknown[]) {
      if (!entry || typeof entry !== 'object')
        return this.fail("The build's file list is invalid.");
      const rel = String((entry as Json).path ?? '');
      if (!isSafeRelative(rel) || seen.has(rel.toLowerCase()))
        return this.fail("The build's file list contains an invalid path.");
      seen.add(rel.toLowerCase());
      const abs = path.join(root, ...rel.split('/'));
      const actual = await sha256File(abs).catch(() => '');
      if (actual === '' || actual !== String((entry as Json).sha256 ?? ''))
        return this.fail(
          'An installed file is missing or changed. Extract the complete package again.',
        );
      foundEngine = foundEngine || rel === enginePath;
      if (generation !== this.generation) return;
    }
    if (!foundEngine)
      return this.fail("The packaged engine is missing from the build's file list.");

    const tempRoot = this.o.tempRoot ?? process.env.TEMP ?? process.cwd();
    this.runDir = path.join(tempRoot, `wisp-launch-${randomBytes(24).toString('hex')}`);
    const parentPid = this.o.parentPid ?? process.pid;
    const args = [
      '--run-dir',
      this.runDir,
      '--parent-pid',
      String(parentPid),
      '--build-id',
      String(manifest.build_id),
    ];
    if (this.o.dataRoot) {
      if (!path.isAbsolute(this.o.dataRoot))
        return this.fail('The saved workspace location is unreadable. Choose its folder again.');
      args.push('--data-root', this.o.dataRoot);
    }
    const spawnEngine = this.o.spawnEngine ?? ((exe, a, opts) => nodeSpawn(exe, a, opts));
    let child: ChildProcess;
    try {
      child = spawnEngine(path.join(root, ...enginePath.split('/')), args, {
        stdio: 'ignore',
        windowsHide: true,
        detached: false,
        // The engine writes the app's version into project files (it cannot know it itself).
        ...(this.o.appVersion
          ? { env: { ...process.env, SPECULATE_APP_VERSION: this.o.appVersion } }
          : {}),
      });
    } catch {
      return this.fail(
        'The local engine could not start. Check that the complete package was extracted.',
      );
    }
    if (!child.pid) {
      child.once('error', () => undefined);
      return this.fail(
        'The local engine could not start. Check that the complete package was extracted.',
      );
    }
    this.child = child;
    this.exited = false;
    child.once('exit', (code) => {
      if (this.child === child) this.exited = true;
      this.log('info', `engine process ${child.pid} exited (${String(code)})`);
    });
    child.once('error', (error) => this.log('error', `engine process error: ${error.message}`));
    this.log('info', `engine started pid=${child.pid} build=${String(manifest.build_id)}`);
    this.set({ phase: 'waiting', message: 'Starting the local engine...' });

    const deadline = Date.now() + this.o.startTimeoutMs;
    const handshakePath = path.join(this.runDir, 'handshake.json');
    const failurePath = path.join(this.runDir, 'failure.json');
    for (;;) {
      if (generation !== this.generation) return;
      const failure = readJson(failurePath);
      if (failure) return this.fail(String(failure.message ?? 'The local engine could not start.'));
      const hs = readJson(handshakePath);
      if (hs) {
        this.handshake = hs;
        if (
          !isCompatible(hs) ||
          hs.pid !== child.pid ||
          hs.parent_pid !== parentPid ||
          String(hs.build_id ?? '') !== String(manifest.build_id)
        )
          return this.fail(
            'The engine launch identity does not match this window. Restart Speculate.',
          );
        const port = hs.port;
        if (
          typeof port !== 'number' ||
          !Number.isInteger(port) ||
          port < 1 ||
          port > 65535 ||
          !isHexToken(hs.token) ||
          !isHexToken(hs.instance_nonce)
        )
          return this.fail('The engine returned an invalid startup response. Restart Speculate.');
        fs.rmSync(handshakePath, { force: true });
        this.baseUrl = `http://127.0.0.1:${port}`;
        this.token = String(hs.token);
        break;
      }
      if (this.exited)
        return this.fail(
          'The engine closed during startup. Extract the complete build and try again.',
        );
      if (Date.now() > deadline)
        return this.fail('The engine did not start in time. Close Speculate and try again.');
      await sleep(this.o.pollIntervalMs);
    }

    this.set({ phase: 'checking', message: 'Checking the engine...' });
    const health = await this.http('GET', '/v1/health');
    if (generation !== this.generation) return;
    if (!this.validHealth(health)) return;
    this.set({ phase: 'initializing', message: 'Opening your workspace...' });
    const init = await this.http('POST', '/v1/bootstrap/initialize', {
      instance_nonce: this.handshake.instance_nonce,
      frontend_version: FRONTEND_VERSION,
      engine_version: FRONTEND_VERSION,
      protocol_version: PROTOCOL_VERSION,
      build_id: manifest.build_id,
      schema_versions: SCHEMA_VERSIONS,
      client_request_id: randomBytes(24).toString('hex'),
    });
    if (generation !== this.generation) return;
    if (!this.validHealth(init)) return;
    const body = init.json as Json;
    if (body.state !== 'READY')
      return this.fail('The workspace did not finish opening. Restart Speculate.');
    const identity = String(body.workspace_identity ?? '');
    if (!identity.startsWith('workspace-') || identity.length !== 74)
      return this.fail(
        'The workspace identity is missing. Restart Speculate using the complete build.',
      );
    this.set({
      phase: 'running',
      ready: true,
      message: 'Workspace ready.',
      baseUrl: this.baseUrl,
      workspaceIdentity: identity,
    });
    this.scheduleHealth(generation);
  }

  /** Mirrors the shared checks of _on_response for the checking/initializing phases. Returns false after failing. */
  private validHealth(r: HttpResult): boolean {
    const payload = r.json;
    if (!r.ok || !payload || typeof payload !== 'object') {
      let message = 'The engine connection failed. Restart the engine to recover your last draft.';
      const detail = (payload as Json | null)?.detail;
      if (detail && typeof detail === 'object' && typeof (detail as Json).message === 'string')
        message = String((detail as Json).message);
      this.fail(message);
      return false;
    }
    const p = payload as Json;
    if (
      !isCompatible(p) ||
      p.instance_nonce !== this.handshake.instance_nonce ||
      p.build_id !== this.manifest.build_id
    ) {
      this.fail('The engine connection belongs to a different build or launch. Restart Speculate.');
      return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- health polling
  private scheduleHealth(generation: number, delay = this.o.healthIntervalMs): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.healthTick(generation), delay);
    this.timer.unref?.();
  }

  private async healthTick(generation: number): Promise<void> {
    if (generation !== this.generation) return;
    const packaged = this.o.mode === 'packaged';
    if (packaged && this.exited) {
      this.fail('The local engine stopped. Restart the engine to recover your last draft.');
      return;
    }
    const r = await this.http('GET', packaged ? '/v1/health' : '/health');
    if (generation !== this.generation) return;
    if (!packaged) {
      // Development engines can come and go: recover without a restart.
      if (r.ok) {
        if (this.state.phase !== 'running')
          this.set({
            phase: 'running',
            ready: true,
            message: 'Connected to the development engine.',
          });
      } else if (this.state.phase === 'running') {
        this.fail(`Lost the engine at ${this.baseUrl}.`, false);
      }
      this.scheduleHealth(generation, this.state.phase === 'running' ? undefined : 2000);
      return;
    }
    const p = r.json as Json | null;
    if (!r.ok || !p) {
      this.healthFailures += 1;
      if (this.healthFailures >= 3)
        return this.fail(
          'The engine connection failed. Restart the engine to recover your last draft.',
        );
      this.scheduleHealth(generation);
      return;
    }
    if (
      !isCompatible(p) ||
      p.instance_nonce !== this.handshake.instance_nonce ||
      p.build_id !== this.manifest.build_id
    )
      return this.fail(
        'The engine connection belongs to a different build or launch. Restart Speculate.',
      );
    this.healthFailures = 0;
    if (p.state !== 'READY') return this.fail('The engine is no longer ready. Restart Speculate.');
    this.scheduleHealth(generation);
  }

  // ---------------------------------------------------------------- http
  private async http(method: string, route: string, body?: unknown): Promise<HttpResult> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let payload: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    try {
      const f = this.o.fetchImpl ?? fetch;
      const res = await f(this.baseUrl + route, {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(this.o.requestTimeoutMs),
      });
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      return {
        ok: res.status >= 200 && res.status < 300 && json !== null,
        status: res.status,
        json,
      };
    } catch {
      return { ok: false, status: 0, json: null };
    }
  }

  // ---------------------------------------------------------------- failure, restart, shutdown
  private fail(message: string, killChild = true): void {
    this.log('error', message);
    if (this.timer && killChild) clearTimeout(this.timer);
    if (killChild) this.killChild();
    this.handshake = {};
    if (killChild) this.token = '';
    this.set({ phase: 'failed', ready: false, message });
  }

  private killChild(): void {
    const child = this.child;
    if (child && !this.exited) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
  }

  private async waitForExit(timeoutMs: number): Promise<boolean> {
    const end = Date.now() + timeoutMs;
    while (!this.exited && this.child && Date.now() < end) await sleep(25);
    return this.exited || !this.child;
  }

  /** Graceful shutdown request, wait, then kill. Safe to call more than once. */
  async shutdown(): Promise<void> {
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    if (this.starting) await this.starting.catch(() => undefined);
    this.generation++;
    const child = this.child;
    if (child && !this.exited && this.o.mode === 'packaged') {
      this.set({ phase: 'stopping', ready: false, message: 'Stopping the engine...' });
      if (this.handshake.instance_nonce || this.token) {
        await this.http('POST', '/v1/shutdown', {
          instance_nonce: this.handshake.instance_nonce ?? '',
        });
        if (!(await this.waitForExit(this.o.shutdownGraceMs))) {
          this.log('warn', 'engine ignored the shutdown request; killing it');
          this.killChild();
          await this.waitForExit(2000);
        }
      } else {
        // Closed while the engine was still starting: it has not listened or written its handshake yet, so there is no
        // address or token to ask with, and nothing is open to close (the workspace opens on the first request after the
        // handshake). Waiting out the grace period would only delay the window closing; end the process now.
        this.log('info', 'engine stopped before it was ready; ending it');
        this.killChild();
        await this.waitForExit(2000);
      }
    }
    if (this.runDir) fs.rmSync(this.runDir, { recursive: true, force: true });
    this.runDir = '';
    this.child = null;
    this.exited = true;
    this.token = '';
    this.handshake = {};
    this.set({ phase: 'stopped', ready: false, message: 'Stopped.', baseUrl: undefined });
  }

  async restart(): Promise<EngineStatus> {
    this.log('info', 'restart requested');
    await this.shutdown();
    this.set({ phase: 'restarting', message: 'Restarting the engine...' });
    return this.start();
  }
}

interface HttpResult {
  ok: boolean;
  status: number;
  json: unknown;
}

/** Decides how the engine is provided. Pure: used by main and tested. */
export function resolveEngineMode(input: {
  env: NodeJS.ProcessEnv;
  packaged: boolean;
  packageRoot: string;
}): { mode: EngineMode; engineUrl?: string; error?: string } {
  const { env, packaged, packageRoot } = input;
  if (!packaged && env.SPECULATE_MOCK === '1') return { mode: 'mock' };
  // Overrides are for source checkouts only: a packaged build always runs its own verified engine.
  if (!packaged && env.SPECULATE_ENGINE_URL) {
    if (!isLoopbackUrl(env.SPECULATE_ENGINE_URL))
      return { mode: 'external', error: 'SPECULATE_ENGINE_URL must be a loopback address.' };
    return { mode: 'external', engineUrl: env.SPECULATE_ENGINE_URL };
  }
  if (fs.existsSync(path.join(packageRoot, MANIFEST_NAME))) return { mode: 'packaged' };
  if (packaged) return { mode: 'packaged' }; // launch reports "build incomplete"
  return { mode: 'development', engineUrl: DEV_ENGINE_URL };
}
