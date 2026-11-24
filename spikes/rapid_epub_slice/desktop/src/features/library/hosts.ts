import { useEffect, useState } from 'react';

const claims = new Map<string, symbol[]>();
const listeners = new Set<() => void>();

/**
 * Sheets that several screens (and the shell) may mount are rendered by one host at a time: the first mounted instance
 * wins, so a screen and the shell can both include the host without opening two sheets.
 */
export function useHostClaim(key: string): boolean {
  const [, bump] = useState(0);
  const [token] = useState(() => Symbol(key));
  useEffect(() => {
    const list = claims.get(key) ?? [];
    claims.set(key, [...list, token]);
    const update = () => bump((n) => n + 1);
    listeners.add(update);
    listeners.forEach((l) => l());
    return () => {
      claims.set(
        key,
        (claims.get(key) ?? []).filter((t) => t !== token),
      );
      listeners.delete(update);
      listeners.forEach((l) => l());
    };
  }, [key, token]);
  return claims.get(key)?.[0] === token;
}
