import type { AIProvider, GenerateOptions } from './types';
import { ProviderError } from './types';
import { fetchJson, isLocalEndpoint, trimSlash } from './net';

interface Probe {
  at: number;
  reachable: boolean;
  local: boolean;
  models: string[];
  error?: string;
}

const probes = new Map<string, Probe>();
const inflight = new Map<string, Promise<Probe>>();
const PROBE_TTL = 30_000;

/** GET /api/tags with a 1.5s timeout, cached for 30s per URL. */
export async function probeOllama(baseUrl: string): Promise<Probe> {
  const url = trimSlash(baseUrl || 'http://127.0.0.1:11434');
  const cached = probes.get(url);
  if (cached && Date.now() - cached.at < PROBE_TTL) return cached;
  const running = inflight.get(url);
  if (running) return running;
  const job = (async (): Promise<Probe> => {
    const local = await isLocalEndpoint(url);
    if (!local) return { at: Date.now(), reachable: false, local, models: [], error: 'Only local/private network Ollama endpoints are allowed' };
    try {
      const tags = await fetchJson<{ models?: { name: string }[] }>(`${url}/api/tags`, { timeoutMs: 1500 });
      return { at: Date.now(), reachable: true, local, models: (tags.models ?? []).map((m) => m.name) };
    } catch (err) {
      return { at: Date.now(), reachable: false, local, models: [], error: (err as Error).message };
    }
  })().then((p) => {
    probes.set(url, p);
    inflight.delete(url);
    return p;
  });
  inflight.set(url, job);
  return job;
}

/** Pick the configured model if pulled (exact or tag-less match), otherwise the first available one. */
export function chooseModel(wanted: string, models: string[]): string | null {
  if (models.length === 0) return null;
  if (!wanted) return models[0];
  if (models.includes(wanted)) return wanted;
  const base = wanted.split(':')[0];
  return models.find((m) => m === `${wanted}:latest`) ?? models.find((m) => m.split(':')[0] === base) ?? null;
}

export function createOllamaProvider(baseUrl: string, model: string): AIProvider {
  const url = trimSlash(baseUrl || 'http://127.0.0.1:11434');
  const provider: AIProvider = {
    id: 'ollama',
    model,
    async available() {
      const p = await probeOllama(url);
      if (!p.reachable) return false;
      const chosen = chooseModel(model, p.models);
      if (chosen) provider.model = chosen;
      return !!chosen;
    },
    async listModels() {
      return (await probeOllama(url)).models;
    },
    async generate(opts: GenerateOptions) {
      const messages = [
        { role: 'system', content: opts.system },
        ...(opts.history ?? []).map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: opts.prompt },
      ];
      try {
        const res = await fetchJson<{ message?: { content?: string }; error?: string }>(`${url}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: provider.model,
            messages,
            stream: false,
            ...(opts.json ? { format: 'json' } : {}),
            options: { temperature: opts.temperature ?? 0.4, num_predict: opts.maxTokens ?? 512 },
            keep_alive: '10m',
          }),
          timeoutMs: 120_000,
          signal: opts.signal,
        });
        if (res.error) throw new Error(res.error);
        const text = res.message?.content ?? '';
        if (!text.trim()) throw new Error('empty response');
        return text;
      } catch (err) {
        probes.delete(url);
        throw new ProviderError(`Ollama request failed: ${(err as Error).message}`, 'ollama');
      }
    },
  };
  return provider;
}
