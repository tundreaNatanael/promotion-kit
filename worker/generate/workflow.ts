// Cloudflare Workflow that generates a kit (binding GENERATE_KIT).

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { inlineStep, runGeneration, type StepRunner } from './run';

export interface GenerateKitParams {
  kitId: number;
}

export class GenerateKitWorkflow extends WorkflowEntrypoint<Env, GenerateKitParams> {
  async run(event: WorkflowEvent<GenerateKitParams>, step: WorkflowStep): Promise<void> {
    const durableStep: StepRunner = (name, fn) =>
      // Step results are plain JSON values; the cast bridges the generic signature.
      step.do(name, { retries: { limit: 1, delay: '5 seconds', backoff: 'constant' }, timeout: '10 minutes' }, fn as never) as never;
    await runGeneration(this.env, event.payload.kitId, durableStep);
  }
}

/** Start generation: as a Workflow when the binding works, otherwise inline. */
export async function startGeneration(env: Env, exec: ExecutionContext, kitId: number): Promise<{ mode: 'workflow' | 'inline'; id: string | null }> {
  if (env.GENERATE_KIT) {
    try {
      const instance = await env.GENERATE_KIT.create({ id: `kit-${kitId}-${crypto.randomUUID()}`, params: { kitId } });
      return { mode: 'workflow', id: instance.id };
    } catch (err) {
      console.warn('GENERATE_KIT Workflow unavailable; generating inline instead.', err);
    }
  }
  exec.waitUntil(runGeneration(env, kitId, inlineStep));
  return { mode: 'inline', id: null };
}
