// Tiny HTTP helpers and router for the API.

import { z } from 'zod';
import type { Admin, Member } from './auth/session';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export interface RouteContext {
  request: Request;
  env: Env;
  exec: ExecutionContext;
  url: URL;
  params: Record<string, string>;
  admin: Admin | null;
  /** The signed-in member, on member routes only. */
  member: Member | null;
}

export type Handler = (c: RouteContext) => Promise<Response>;

interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
  /** true: an admin must be logged in. 'member': a member must be signed in. false: open. */
  auth: boolean | 'member';
}

export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, handler: Handler, opts: { auth?: boolean | 'member' } = {}): this {
    const keys: string[] = [];
    const pattern = new RegExp(
      `^${path.replace(/:(\w+)/g, (_, k: string) => {
        keys.push(k);
        return '([^/]+)';
      })}$`,
    );
    this.routes.push({ method, pattern, keys, handler, auth: opts.auth ?? true });
    return this;
  }

  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | 'method' | null {
    let pathMatched = false;
    for (const route of this.routes) {
      const m = route.pattern.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { route, params };
    }
    return pathMatched ? 'method' : null;
  }
}

/** Read and validate a JSON body. Requiring JSON also blocks cross-site form posts. */
export async function readJson<T>(request: Request, parse: (data: unknown) => T): Promise<T> {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
    throw new HttpError(415, 'Send the request body as JSON.');
  }
  let data: unknown;
  try {
    data = await request.json();
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
  return parse(data);
}

export function intParam(value: string | undefined, name = 'id'): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, `Unknown ${name}.`);
  return n;
}

/** Validate with a Zod schema; a mismatch is a 400 with Zod's readable message. */
export const parseWith =
  <T>(schema: z.ZodType<T>) =>
  (data: unknown): T => {
    const r = schema.safeParse(data);
    if (!r.success) throw new HttpError(400, z.prettifyError(r.error));
    return r.data;
  };
