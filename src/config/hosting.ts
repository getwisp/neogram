/**
 * `VITE_DEMO_ONLY=true` marks the build published on GitHub Pages. That site lives on
 * getwisp.github.io, an origin shared with every other project page of the account, and script on
 * those pages can read whatever this app keeps in localStorage or IndexedDB. So this build asks
 * for no credentials: sign-in, the Telegram bot token, the GIF search key and the recovery-key form
 * are left out.
 */
export const DEMO_ONLY = import.meta.env.VITE_DEMO_ONLY === 'true';
