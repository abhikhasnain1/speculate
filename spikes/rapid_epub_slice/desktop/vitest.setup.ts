import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { resetSessionState } from './src/lib/sessionState';
import { forgetViews } from './src/ui/library/viewMemory';

afterEach(() => {
  cleanup();
  // Screens remember their search, sort and selection for the session; each test starts with none of it.
  resetSessionState();
  forgetViews();
});
