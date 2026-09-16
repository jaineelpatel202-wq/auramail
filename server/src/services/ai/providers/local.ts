/**
 * The built-in engine as a provider. It is not an LLM: feature modules call the dedicated engine functions
 * (engine/compose, engine/summarize, engine/rewrite…) directly. `generate` is a generic extractive fallback.
 */
import type { AIProvider, GenerateOptions } from './types';
import { topSentences } from '../engine/analyze';
import { splitSentences } from '../text';

export const localProvider: AIProvider = {
  id: 'local',
  model: 'auramail-local',
  async available() {
    return true;
  },
  async generate(opts: GenerateOptions) {
    const sentences = splitSentences(opts.prompt);
    const n = Math.max(1, Math.min(5, Math.round((opts.maxTokens ?? 200) / 60)));
    const text = topSentences(sentences, n).join(' ');
    return opts.json ? JSON.stringify({ text }) : text;
  },
  async listModels() {
    return ['auramail-local'];
  },
};
