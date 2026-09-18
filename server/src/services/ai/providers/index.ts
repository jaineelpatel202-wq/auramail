/**
 * Provider selection per user settings. The built-in local engine is always available; when the chosen LLM
 * provider is unreachable we fall back to it and say so.
 */
import type { AIStatus } from '@shared/types';
import { getSettings } from '../../settings';
import { cacheCount } from '../cache';
import type { AIProvider, GenerateOptions } from './types';
import { chooseModel, createOllamaProvider, probeOllama } from './ollama';
import { createCompatibleProvider, probeCompatible } from './openaiCompatible';
import { localProvider } from './local';
import { chatRuntimeInstalled, createGemmaProvider, gemmaUnavailableReason, runtimeInstalled } from './gemma';
import { allDownloads, CHAT_MODELS, chatBackend, EMBED_MODEL, fitsMachine, isInstalled, memoryLimitAssumed, MODELS, specFor, totalMemoryMB } from '../runtime/models';
import { runtimeStatus } from '../runtime/host';
import { auraStats } from '../aura/memory';
import type { GemmaStatus } from '@shared/types';

export type { AIProvider, GenerateOptions } from './types';

export interface ResolvedProvider {
  provider: AIProvider;
  /** true when using an LLM (ollama / openai_compatible) */
  isLLM: boolean;
  /** Label reported to the client, e.g. "ollama:llama3.2:3b" or "local (Ollama unavailable)" */
  label: string;
  note?: string;
}

const NAMES = { gemma: 'Gemma', ollama: 'Ollama', openai_compatible: 'the local OpenAI-compatible endpoint', local: 'local' } as const;

export async function resolveProvider(userId: string): Promise<ResolvedProvider> {
  const ai = getSettings(userId).ai;
  if (ai.provider === 'local') return { provider: localProvider, isLLM: false, label: 'local' };
  if (ai.provider === 'gemma') {
    const why = gemmaUnavailableReason(ai.gemmaModel);
    if (!why) return { provider: createGemmaProvider(ai.gemmaModel), isLLM: true, label: `gemma:${ai.gemmaModel}` };
    return { provider: localProvider, isLLM: false, label: 'local (Gemma unavailable)', note: `Gemma isn't ready — ${why}. Used the built-in engine.` };
  }
  const llm = ai.provider === 'ollama' ? createOllamaProvider(ai.ollamaUrl, ai.ollamaModel) : createCompatibleProvider(ai.compatibleUrl, ai.compatibleModel, ai.compatibleApiKey);
  let ok = false;
  try {
    ok = await llm.available();
  } catch {
    ok = false;
  }
  if (ok) return { provider: llm, isLLM: true, label: `${llm.id}:${llm.model}` };
  const note = `${NAMES[ai.provider]} is not reachable — used the built-in local engine`;
  return { provider: localProvider, isLLM: false, label: `local (${ai.provider === 'ollama' ? 'Ollama' : 'endpoint'} unavailable)`, note };
}

/**
 * Run with the user's provider: `llm` when an LLM is available (falls back to `local` if it throws), else `local`.
 * `cacheable` is false for fallback results after an LLM failure so a later retry can use the LLM.
 */
export async function runAI<T>(
  resolved: ResolvedProvider,
  fns: { llm: (p: AIProvider) => Promise<T>; local: () => T | Promise<T> },
): Promise<{ value: T; label: string; cacheable: boolean; note?: string }> {
  if (resolved.isLLM) {
    try {
      return { value: await fns.llm(resolved.provider), label: resolved.label, cacheable: true };
    } catch (err) {
      console.warn('[ai] LLM failed, falling back to local engine:', (err as Error).message);
      return { value: await fns.local(), label: `local (${resolved.provider.id} error)`, cacheable: false, note: (err as Error).message };
    }
  }
  return { value: await fns.local(), label: resolved.label, cacheable: true, note: resolved.note };
}

export async function getAIStatus(userId: string): Promise<AIStatus> {
  const ai = getSettings(userId).ai;
  const ollama = await probeOllama(ai.ollamaUrl);
  const resolved = await resolveProvider(userId);
  let models: string[] = [];
  let note = resolved.note;
  if (ai.provider === 'ollama') {
    models = ollama.models;
    if (ollama.reachable && !chooseModel(ai.ollamaModel, ollama.models)) {
      note = ollama.models.length
        ? `Model "${ai.ollamaModel}" is not pulled — run: ollama pull ${ai.ollamaModel}`
        : `Ollama has no models — run: ollama pull ${ai.ollamaModel || 'llama3.2:3b'}`;
    } else if (!ollama.reachable && ollama.error) note = `${note ?? ''} (${ollama.error})`.trim();
  } else if (ai.provider === 'gemma') {
    models = CHAT_MODELS.filter(isInstalled);
    note = resolved.note ?? `Private Gemma running inside this server — nothing leaves it.`;
  } else if (ai.provider === 'openai_compatible') {
    const p = await probeCompatible(ai.compatibleUrl, ai.compatibleApiKey);
    models = p.models;
    if (!p.reachable && p.error) note = `${note ?? ''} (${p.error})`.trim();
  } else {
    models = ollama.models;
    note = ollama.reachable
      ? 'Built-in private engine active. Ollama was detected — switch the provider to Ollama for richer drafts.'
      : 'Built-in private engine active — nothing leaves this server.';
  }
  return {
    provider: ai.provider,
    available: true,
    model: resolved.isLLM ? resolved.provider.model : 'auramail-local',
    ollamaDetected: ollama.reachable,
    models,
    cacheEntries: cacheCount(userId),
    note,
    gemma: gemmaStatus(),
    aura: auraStats(userId),
  };
}

export function gemmaStatus(): GemmaStatus {
  const rt = runtimeStatus();
  const downloads = new Map(allDownloads().map((d) => [d.model, d]));
  return {
    backend: chatBackend(),
    runtimeInstalled: { chat: chatRuntimeInstalled(), embed: runtimeInstalled('@huggingface/transformers') },
    models: [...CHAT_MODELS, EMBED_MODEL].map((id) => {
      const spec = specFor(id) ?? MODELS[id];
      const available = !!specFor(id);
      const d = downloads.get(id);
      return {
        id,
        label: spec.label,
        kind: spec.kind,
        sizeMB: Math.round(spec.files.reduce((n, f) => n + f.size, 0) / 1_048_576),
        ramMB: spec.ramMB,
        installed: isInstalled(id),
        fits: fitsMachine(id),
        ...(available ? {} : { unavailable: 'Not available for this server’s operating system' }),
        ...(d ? { download: { state: d.state, received: d.received, total: d.total, ...(d.error ? { error: d.error } : {}) } } : {}),
      };
    }),
    running: rt.running,
    loaded: rt.loaded,
    totalMemoryMB: totalMemoryMB(),
    memoryAssumed: memoryLimitAssumed(),
    ...(rt.lastError ? { lastError: rt.lastError } : {}),
    cooldownMinutes: rt.cooldownMinutes,
  };
}
