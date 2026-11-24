import { navigate } from '../app/router';
import { resetTrackedJobs } from './jobs';
import { forgetViews } from '../ui/library/viewMemory';
import { resetSessionState } from '../lib/sessionState';
import { prefsStore } from './prefs';
import { shellStore } from './shellState';

/**
 * After a backup has replaced the library, nothing the app remembered about the old one is true any more: the active
 * project, the last route and Compose text, recent commands and tracked jobs all point at items that may not exist.
 * Forget them and start again at Welcome.
 */
export function resetAfterRestore(): void {
  prefsStore.set({
    activeProjectId: null,
    lastRoute: null,
    lastCompose: null,
    spaceRoutes: {},
    recentCommandIds: [],
  });
  resetTrackedJobs();
  forgetViews();
  resetSessionState();
  shellStore.set({ jobsOpen: false });
  navigate('/');
}
