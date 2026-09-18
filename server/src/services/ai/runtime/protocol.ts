/** IPC messages between the server and the model worker (runtime/modelWorker.ts). */
import type { ChatTurn } from '../providers/types';

export type WorkerRequest =
  | {
      id: string;
      op: 'generate';
      backend: 'llama' | 'onnx';
      /** GGUF file (llama) or model folder (onnx) */
      modelPath: string;
      threads: number;
      system: string;
      prompt: string;
      history?: ChatTurn[];
      maxTokens?: number;
      temperature?: number;
      json?: boolean;
    }
  | { id: string; op: 'embed'; modelDir: string; texts: string[] }
  | { id: string; op: 'cancel'; target: string };

export type WorkerResponse = { id: string; ok: true; result: unknown; ms?: number } | { id: string; ok: false; error: string };
