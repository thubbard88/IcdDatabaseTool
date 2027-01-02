/// <reference types="vite/client" />

/** The sample aircraft, for `npm run dev` only: see vite.config.ts. */
declare module 'virtual:sample-aircraft' {
  const stored: import('../core/stored/storedProject').StoredProject;
  export default stored;
}
