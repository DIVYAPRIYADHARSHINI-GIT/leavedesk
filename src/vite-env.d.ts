/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of a REST backend ("/api" for the shared demo). Unset = use the built-in localStorage mock backend. */
  readonly VITE_API_BASE_URL?: string;
  /** "true" when everyone shares the same data (the public demo): shows the shared-data notice. */
  readonly VITE_SHARED_DEMO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
