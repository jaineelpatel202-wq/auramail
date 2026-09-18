/**
 * Gemma running inside this server (runtime/host.ts → child process → llama.cpp). No endpoint to configure and no
 * network use: the only requirement is that the admin downloaded the model under Settings → AI.
 */
import { createRequire } from 'node:module';
import type { AIProvider, GenerateOptions } from './types';
import { ProviderError } from './types';
import { generateWith, runtimeStatus } from '../runtime/host';
import { chatBackend, fitsMachine, isInstalled, MODELS, specFor, type ChatModelId } from '../runtime/models';

const require = createRequire(import.meta.url);
const resolvable = new Map<string, boolean>();

/** Is an optional runtime package installed? (it may be missing when its install failed on the host) */
export function runtimeInstalled(pkg: 'node-llama-cpp' | '@huggingface/transformers'): boolean {
  let ok = resolvable.get(pkg);
  if (ok === undefined) {
    try {
      require.resolve(pkg);
      ok = true;
    } catch {
      ok = false;
    }
    resolvable.set(pkg, ok);
  }
  return ok;
}

/** Why Gemma can't answer right now, or null when it can. */
/** Is the package the chat backend needs on this machine installed? */
export function chatRuntimeInstalled(): boolean {
  return runtimeInstalled(chatBackend() === 'llama' ? 'node-llama-cpp' : '@huggingface/transformers');
}

export function gemmaUnavailableReason(model: ChatModelId): string | null {
  if (!chatRuntimeInstalled()) return `the Gemma runtime (${chatBackend() === 'llama' ? 'node-llama-cpp' : '@huggingface/transformers'}) is not installed on this server`;
  if (!specFor(model)) return `${MODELS[model].label} isn't available on this server — pick Gemma 3 1B`;
  if (!fitsMachine(model)) return `${MODELS[model].label} needs more memory than this server has`;
  if (!isInstalled(model)) return `${MODELS[model].label} hasn't been downloaded yet`;
  const rt = runtimeStatus();
  if (rt.cooldownMinutes) return `Gemma is paused for ${rt.cooldownMinutes} min after crashing (${rt.lastError ?? 'unknown error'})`;
  return null;
}

export function createGemmaProvider(model: ChatModelId): AIProvider {
  return {
    id: 'gemma',
    model,
    async available() {
      return gemmaUnavailableReason(model) === null;
    },
    async listModels() {
      return (['gemma3-1b', 'gemma4-e2b'] as ChatModelId[]).filter(isInstalled);
    },
    async generate(opts: GenerateOptions) {
      try {
        const text = await generateWith(model, {
          system: opts.system,
          prompt: opts.prompt,
          history: opts.history,
          maxTokens: opts.maxTokens ?? 512,
          temperature: opts.temperature ?? 0.4,
          json: opts.json,
          signal: opts.signal,
        });
        if (!text.trim()) throw new Error('empty response');
        return text;
      } catch (err) {
        throw new ProviderError(`Gemma failed: ${(err as Error).message}`, 'gemma');
      }
    },
  };
}
