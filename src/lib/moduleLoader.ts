import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_STORAGE_KEY = 'sa-module-reload-ts';

export function isDynamicImportFetchError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|loading chunk \d+ failed|chunkloaderror/i.test(
    msg
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function importWithRetry<T>(
  importer: () => Promise<T>,
  retries = 2,
  allowAutoReload = true
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await importer();
    } catch (err) {
      lastErr = err;
      if (!isDynamicImportFetchError(err) || attempt === retries) {
        break;
      }
      await waitMs(250 * (attempt + 1));
    }
  }

  if (
    allowAutoReload &&
    isDynamicImportFetchError(lastErr) &&
    typeof window !== 'undefined' &&
    typeof window.sessionStorage !== 'undefined'
  ) {
    try {
      const now = Date.now();
      const prev = Number(window.sessionStorage.getItem(RELOAD_STORAGE_KEY) || '0');
      if (!Number.isFinite(prev) || now - prev > 12000) {
        window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(now));
        window.location.reload();
        // Keep promise pending briefly while browser reloads
        await waitMs(5000);
      }
    } catch {
      // Fall through and throw original error if sessionStorage or reload is blocked
    }
  }

  throw lastErr;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
  return lazy(() => importWithRetry(importer));
}
