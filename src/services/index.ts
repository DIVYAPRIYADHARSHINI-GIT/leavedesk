// The single entry point the UI uses for data. Swap the backend here (or with VITE_API_BASE_URL)
// without touching any page or component.

import type { LeaveDeskApi } from './api';
import { createHttpBackend } from './http/httpBackend';
import { createMockBackend } from './mock/mockBackend';
import { createBrowserStorage } from './mock/storage';

function createApi(): LeaveDeskApi {
  const baseUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (baseUrl) return createHttpBackend(baseUrl);
  return createMockBackend({ storage: createBrowserStorage() });
}

export const api: LeaveDeskApi = createApi();

export type * from './api';
export { ApiError, errorMessage, isApiError } from './errors';
