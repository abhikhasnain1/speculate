import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { ApiProvider } from '../../../src/api/provider';
import { clearToasts, Toaster } from '../../../src/ui';
import { stubLayout } from '../ui/dom';
import { directMockApi } from '../../contract/helpers';
import type { MockOptions } from '../../../src/mock/engine';

export function setup(ui: ReactElement, options: MockOptions = {}) {
  window.location.hash = '';
  clearToasts();
  const restore = stubLayout(1100, 700);
  const { api, engine } = directMockApi({ jobDurationMs: 60, ...options });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  const view = render(
    <ApiProvider api={api} queryClient={queryClient}>
      <Toaster />
      {ui}
    </ApiProvider>,
  );
  return { ...view, engine, api, queryClient, restore };
}

export const names = (
  engine: { requests: { method: string; path: string }[] },
  method: string,
  re: RegExp,
) => engine.requests.filter((r) => r.method === method && re.test(r.path));
