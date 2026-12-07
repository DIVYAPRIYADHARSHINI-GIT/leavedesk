// The single entry point the UI uses for data. Swap the backend here (or with VITE_API_BASE_URL)
// without touching any page or component.
//
//   VITE_API_BASE_URL unset        built-in demo data, kept in this browser (localStorage)
//   VITE_API_BASE_URL=/api         the shared demo API on the same site (server/handler.ts on Vercel)
//   VITE_API_BASE_URL=https://...  any server that implements the REST contract in the README
//
// VITE_SHARED_DEMO=true marks the data as shared by everyone, which shows the shared-data notice.

import type { LeaveDeskApi } from './api';
import { createHttpBackend } from './http/httpBackend';
import { createMockBackend } from './mock/mockBackend';
import { createBrowserStorage } from './mock/storage';

function createApi(): LeaveDeskApi {
  const baseUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (baseUrl) return createHttpBackend(baseUrl, { shared: import.meta.env.VITE_SHARED_DEMO === 'true' });
  return createMockBackend({ storage: createBrowserStorage() });
}

export const api: LeaveDeskApi = createApi();

export type * from './api';
export { ApiError, errorMessage, isApiError, isUnavailable } from './errors';
