import { ApiProvider } from '../api/provider';
import { EmptyState } from '../ui';
import { Shell, ScreenFrame } from '../shell';
import { AppErrorBoundary } from './ErrorBoundary';
import { HashRouter, useRoute } from './router';
import { matchRoute } from './routes';

function Screen() {
  const route = useRoute();
  const matched = matchRoute(route.path);
  const content = matched ? (
    matched.def.element(matched.params)
  ) : (
    <ScreenFrame header={{ title: 'Not found' }}>
      <section data-testid="screen-not-found">
        <EmptyState
          title="This page does not exist"
          description={`Nothing lives at ${route.path}.`}
          actions={<a href="#/">Go to Welcome</a>}
        />
      </section>
    </ScreenFrame>
  );
  // The print window renders a bare page: no rail, banners or overlays.
  if (route.path.startsWith('/print/')) return <>{content}</>;
  return <Shell>{content}</Shell>;
}

export function App() {
  return (
    <AppErrorBoundary>
      <ApiProvider>
        <HashRouter>
          <Screen />
        </HashRouter>
      </ApiProvider>
    </AppErrorBoundary>
  );
}
