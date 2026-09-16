import type { AIProvider, GenerateOptions } from './types';
import { ProviderError } from './types';
import { fetchJson, isLocalEndpoint, trimSlash } from './net';

interface Probe {
  at: number;
  reachable: boolean;
  models: string[];
  error?: string;
}

const probes = new Map<string, Probe>();
const PROBE_TTL = 30_000;

function headers(apiKey: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) h.Authorization = `Bearer ${apiKey}`;
  return h;
}

/** GET {base}/models (LM Studio, llama.cpp server, vLLM, LocalAI…) — 1.5s timeout, cached 30s. */
export async function probeCompatible(baseUrl: string, apiKey: string): Promise<Probe> {
  const url = trimSlash(baseUrl);
  const cacheKey = url + '|' + (apiKey ? 'k' : '');
  const cached = probes.get(cacheKey);
  if (cached && Date.now() - cached.at < PROBE_TTL) return cached;
  let probe: Probe;
  if (!url || !(await isLocalEndpoint(url))) {
    probe = { at: Date.now(), reachable: false, models: [], error: 'Only local/private network endpoints are allowed' };
  } else {
    try {
      const res = await fetchJson<{ data?: { id: string }[] }>(`${url}/models`, { headers: headers(apiKey), timeoutMs: 1500 });
      probe = { at: Date.now(), reachable: true, models: (res.data ?? []).map((m) => m.id) };
    } catch (err) {
      probe = { at: Date.now(), reachable: false, models: [], error: (err as Error).message };
    }
  }
  probes.set(cacheKey, probe);
  return probe;
}

export function createCompatibleProvider(baseUrl: string, model: string, apiKey: string): AIProvider {
  const url = trimSlash(baseUrl);
  const provider: AIProvider = {
    id: 'openai_compatible',
    model,
    async available() {
      const p = await probeCompatible(url, apiKey);
      if (!p.reachable) return false;
      if (!provider.model) provider.model = p.models[0] ?? '';
      return true;
    },
    async listModels() {
      return (await probeCompatible(url, apiKey)).models;
    },
    async generate(opts: GenerateOptions) {
      const messages = [
        { role: 'system', content: opts.system },
        ...(opts.history ?? []).map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: opts.prompt },
      ];
      try {
        const res = await fetchJson<{ choices?: { message?: { content?: string } }[]; error?: { message?: string } | string }>(`${url}/chat/completions`, {
          method: 'POST',
          headers: headers(apiKey),
          body: JSON.stringify({
            model: provider.model || undefined,
            messages,
            temperature: opts.temperature ?? 0.4,
            max_tokens: opts.maxTokens ?? 512,
            stream: false,
          }),
          timeoutMs: 120_000,
          signal: opts.signal,
        });
        if (res.error) throw new Error(typeof res.error === 'string' ? res.error : (res.error.message ?? 'error'));
        const text = res.choices?.[0]?.message?.content ?? '';
        if (!text.trim()) throw new Error('empty response');
        return text;
      } catch (err) {
        probes.clear();
        throw new ProviderError(`Local endpoint request failed: ${(err as Error).message}`, 'openai_compatible');
      }
    },
  };
  return provider;
}
