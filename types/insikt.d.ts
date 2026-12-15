export interface Insikt {
  /** Library version. */
  readonly version: string;
  /** Show or hide the panel. Not available after destroy(). */
  toggle?(): void;
  /** Clear all captured console and network entries. Not available after destroy(). */
  clear?(): void;
  /** Start INSIKT if it is not running (for example after destroy()). No-op when already running. */
  init(): void;
  /** Remove the UI and restore console, fetch, XHR and error handlers. Afterwards only init() remains. */
  destroy?(): void;
}

declare global {
  interface Window {
    insikt?: Insikt;
  }
}
