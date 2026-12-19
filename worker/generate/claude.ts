// The real Claude caller: one Messages API request per format, with a structured
// output (the format's JSON schema). The stop reason is checked before the reply
// is read, so refused and cut-off replies are reported instead of parsed.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { ClaudeCaller, ClaudeOutcome, ClaudeRequest } from './generator';

export const DEFAULT_MODEL = 'claude-haiku-5-5';

// Haiku has no server-side refusal fallback: a declined request stays declined, so the
// fallback options are only sent for the other models.
const hasServerSideFallback = (model: string) => !model.startsWith('claude-haiku');

export function makeClaudeCaller(apiKey: string, model: string = DEFAULT_MODEL): ClaudeCaller {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 5 * 60 * 1000 });

  return async <T>(req: ClaudeRequest<T>): Promise<ClaudeOutcome<T>> => {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      // If Claude declines for policy reasons, the API retries on Anthropic's
      // recommended fallback model inside the same request (not for Haiku).
      ...(hasServerSideFallback(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: betaZodOutputFormat(req.schema) },
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
    });

    switch (response.stop_reason) {
      case 'end_turn':
        break;
      case 'refusal': {
        const category = response.stop_details?.category ?? 'no category given';
        return { kind: 'refused', detail: `Claude declined to write this (${category}).` };
      }
      case 'max_tokens':
      case 'model_context_window_exceeded':
        return { kind: 'cut_off', detail: `Claude's reply was cut off (${response.stop_reason}).` };
      default:
        return { kind: 'invalid', detail: `Unexpected stop reason: ${response.stop_reason}.` };
    }

    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { kind: 'invalid', detail: 'The reply was not valid JSON.' };
    }
    const parsed = req.schema.safeParse(json);
    if (!parsed.success) return { kind: 'invalid', detail: parsed.error.message };
    return { kind: 'ok', data: parsed.data };
  };
}
