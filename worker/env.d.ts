// Additions to the generated Env (worker/worker-configuration.d.ts, from `npm run cf-typegen`).

interface Secrets {
  /** Claude API key: .dev.vars locally, a Worker secret once deployed. */
  ANTHROPIC_API_KEY: string;
  /** "true" swaps Claude for canned offline replies (local testing only). */
  FAKE_CLAUDE?: string;

  /** 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts members' social tokens. */
  TOKEN_KEY?: string;
  /** Meta app for Facebook Pages and Instagram (Facebook Login). */
  FACEBOOK_APP_ID?: string;
  FACEBOOK_APP_SECRET?: string;
  /** Threads app (the Threads use case of a Meta app has its own id and secret). */
  THREADS_APP_ID?: string;
  THREADS_APP_SECRET?: string;
  /** X app, OAuth 2.0 (confidential client). */
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  /** "true" swaps the four networks for an offline stand-in (local testing only). */
  FAKE_SOCIAL?: string;
  /**
   * The address the networks reach this app at, e.g. https://kit.example.org. Used for
   * OAuth redirect URIs and for the image and video URLs Meta fetches. Defaults to the
   * address of the request.
   */
  PUBLIC_URL?: string;
}

interface Env extends Secrets {}

declare namespace Cloudflare {
  interface Env extends Secrets {}
}

declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}

declare module '*.ttf' {
  const data: ArrayBuffer;
  export default data;
}
