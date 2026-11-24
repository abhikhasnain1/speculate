import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ENGINE_RELATIVE_PATH,
  FRONTEND_VERSION,
  MANIFEST_NAME,
  PROTOCOL_VERSION,
  SCHEMA_VERSIONS,
  EngineSupervisor,
  type SupervisorOptions,
} from '../../../electron/engine-supervisor';

export const FAKE_ENGINE = path.resolve(__dirname, 'fixtures', 'fake-engine.mjs');

export function tempDir(prefix = 'speculate-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface FakePackage {
  root: string;
  manifestPath: string;
  manifest: Record<string, unknown>;
}

/** A package folder with a manifest and a (dummy) engine file, as the packaged app expects. */
export function makePackage(mutate?: (manifest: Record<string, unknown>) => void): FakePackage {
  const root = tempDir('speculate-pkg-');
  fs.mkdirSync(path.join(root, 'engine'), { recursive: true });
  const engineBytes = Buffer.from('fake engine binary');
  fs.writeFileSync(path.join(root, ENGINE_RELATIVE_PATH), engineBytes);
  const manifest: Record<string, unknown> = {
    format_version: 1,
    build_id: 'test-build.1',
    frontend_version: FRONTEND_VERSION,
    engine_version: FRONTEND_VERSION,
    protocol_version: PROTOCOL_VERSION,
    schema_versions: { ...SCHEMA_VERSIONS },
    engine_path: ENGINE_RELATIVE_PATH,
    engine_source_sha256: randomBytes(32).toString('hex'),
    engine_environment_sha256: randomBytes(32).toString('hex'),
    files: [{ path: ENGINE_RELATIVE_PATH, sha256: sha256(engineBytes) }],
  };
  mutate?.(manifest);
  const manifestPath = path.join(root, MANIFEST_NAME);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  return { root, manifestPath, manifest };
}

export function isAlive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function waitFor(check: () => boolean, timeoutMs = 5000, stepMs = 25): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** Supervisor wired to spawn the Node fake engine instead of engine/wisp-engine.exe. */
export function packagedSupervisor(
  pkg: FakePackage,
  mode: string,
  extra: Partial<SupervisorOptions> = {},
): { supervisor: EngineSupervisor; pids: number[] } {
  const pids: number[] = [];
  const supervisor = new EngineSupervisor({
    mode: 'packaged',
    packageRoot: pkg.root,
    parentPid: process.pid,
    tempRoot: tempDir('speculate-run-'),
    healthIntervalMs: 60,
    startTimeoutMs: 8000,
    shutdownGraceMs: 3000,
    requestTimeoutMs: 2000,
    pollIntervalMs: 20,
    spawnEngine: (_exe, args) => {
      const child = spawn(process.execPath, [FAKE_ENGINE, ...args], {
        env: { ...process.env, FAKE_ENGINE_MODE: mode },
        stdio: 'ignore',
        windowsHide: true,
      });
      if (child.pid) pids.push(child.pid);
      return child;
    },
    ...extra,
  });
  return { supervisor, pids };
}
