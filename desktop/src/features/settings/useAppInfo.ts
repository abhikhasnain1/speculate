import { useEffect, useState } from 'react';
import type { AppInfo } from '../../lib/platform';

export function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void window.speculate
      ?.appInfo()
      .then(setInfo)
      .catch(() => undefined);
  }, []);
  return info;
}
