export const desktopDir: string;
export const engineDir: string;
export function pythonExe(explicit?: string): string;
export function freePort(): Promise<number>;
export function startFakeEngine(options?: {
  python?: string;
  port?: number;
  timeoutMs?: number;
}): Promise<{ url: string; work: string; stop: () => void }>;
