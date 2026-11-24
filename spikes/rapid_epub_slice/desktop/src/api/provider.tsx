import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import { createApi, type Api } from './index';
import { ApiError } from './client';

const ApiContext = createContext<Api | null>(null);

export function useApi(): Api {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi must be used inside <ApiProvider>.');
  return api;
}

/** The engine is not up yet (or is restarting): the bridge answers 503 and the client reports status 0. */
export function isEngineWait(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'engine_unavailable';
}
/** About a minute and a half of waiting for the engine, one try a second, before a screen shows its error. */
const ENGINE_WAIT_TRIES = 90;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5_000,
        refetchOnWindowFocus: false,
        // Client errors (4xx) will not fix themselves. An engine that is still starting is waited for, quietly: the
        // screen stays on its loading state (F10) instead of showing an error that never clears.
        retry: (failureCount, error) => {
          if (isEngineWait(error)) return failureCount < ENGINE_WAIT_TRIES;
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 2;
        },
        retryDelay: (failureCount, error) =>
          isEngineWait(error) ? 1000 : Math.min(1000 * 2 ** failureCount, 30_000),
      },
      mutations: { retry: false },
    },
  });
}

export interface ApiProviderProps {
  children: ReactNode;
  api?: Api;
  queryClient?: QueryClient;
}

/** Provides the typed API and the TanStack Query client to the tree. Tests pass their own `api`. */
export function ApiProvider({ children, api, queryClient }: ApiProviderProps) {
  const value = useMemo(() => api ?? createApi(), [api]);
  const client = useMemo(() => queryClient ?? createQueryClient(), [queryClient]);
  return (
    <ApiContext.Provider value={value}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </ApiContext.Provider>
  );
}
