export type ProviderId = 'local' | 'gemma' | 'ollama' | 'openai_compatible';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface GenerateOptions {
  system: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  /** Ask the model for a JSON object */
  json?: boolean;
  /** Earlier turns (Ask AI follow-ups) placed between system and prompt */
  history?: ChatTurn[];
  signal?: AbortSignal;
}

export interface AIProvider {
  id: ProviderId;
  model: string;
  available(): Promise<boolean>;
  generate(opts: GenerateOptions): Promise<string>;
  listModels?(): Promise<string[]>;
}

export class ProviderError extends Error {
  constructor(message: string, public provider: ProviderId) {
    super(message);
  }
}
