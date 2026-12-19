// Additions to the generated Env (worker/worker-configuration.d.ts, from `npm run cf-typegen`).

interface Secrets {
  /** Claude API key: .dev.vars locally, a Worker secret once deployed. */
  ANTHROPIC_API_KEY: string;
  /** "true" swaps Claude for canned offline replies (local testing only). */
  FAKE_CLAUDE?: string;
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
