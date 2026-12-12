/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `true` for the build published on GitHub Pages, see src/config/hosting.ts */
  readonly VITE_DEMO_ONLY?: string;
}
