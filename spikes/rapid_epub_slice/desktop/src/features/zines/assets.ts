// Pictures come from the engine as bytes (the app's CSP only allows blob: images), so they are fetched once, turned into
// object URLs and decoded; the same URL then serves the canvas, thumbnails and the print route.
import { useEffect, useState } from 'react';
import type { ApiClient } from '../../api/client';
import { useApi } from '../compose/deps';

export interface LoadedAsset {
  url: string;
  width: number;
  height: number;
}
const cache = new Map<string, Promise<LoadedAsset | null>>();
const settled = new Map<string, LoadedAsset | null>();
const pending = { count: 0 };

export function pendingAssets(): number {
  return pending.count;
}

export function loadAsset(client: ApiClient, path: string): Promise<LoadedAsset | null> {
  const key = `${client.baseUrl}${path}`;
  let p = cache.get(key);
  if (!p) {
    pending.count += 1;
    p = (async () => {
      try {
        const r = await client.requestBlob('GET', path);
        if (!r.ok) return null;
        const url = URL.createObjectURL(r.data.blob);
        const img = new Image();
        img.src = url;
        try {
          await img.decode();
        } catch {
          return null;
        }
        return { url, width: img.naturalWidth, height: img.naturalHeight };
      } catch {
        return null;
      } finally {
        pending.count -= 1;
      }
    })().then((v) => {
      settled.set(key, v);
      return v;
    });
    cache.set(key, p);
  }
  return p;
}

export function forgetAssets(): void {
  cache.clear();
  settled.clear();
}

/** null while loading (or when the asset is missing). */
export function useAsset(path: string | null): LoadedAsset | null {
  const { client } = useApi();
  const key = path ? `${client.baseUrl}${path}` : '';
  const [value, setValue] = useState<LoadedAsset | null>(() =>
    key ? (settled.get(key) ?? null) : null,
  );
  useEffect(() => {
    if (!path) {
      setValue(null);
      return;
    }
    let live = true;
    const hit = settled.get(key);
    if (hit !== undefined) setValue(hit);
    void loadAsset(client, path).then((v) => {
      if (live) setValue(v);
    });
    return () => {
      live = false;
    };
  }, [client, path, key]);
  return value;
}
