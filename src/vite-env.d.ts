/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_UNKERNEL_DISTRO_URL?: string;
  readonly VITE_UNKERNEL_WISP_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
