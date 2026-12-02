/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of a REST backend. Unset = use the built-in localStorage mock backend. */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
