/**
 * Child process that hosts the private models, so an out-of-memory kill or native crash never takes down mail sync.
 *   generate → llama.cpp (node-llama-cpp) running a Gemma GGUF
 *   embed    → transformers.js (ONNX Runtime) running EmbeddingGemma
 * It has no network access of its own: remote model loading is disabled and every file is read from disk.
 * Requests are served one at a time (a small shared CPU can't run two generations usefully anyway).
 */
import type { WorkerRequest, WorkerResponse } from './protocol';

type Llama = import('node-llama-cpp').Llama;
type LlamaModel = import('node-llama-cpp').LlamaModel;
type LlamaContext = import('node-llama-cpp').LlamaContext;
type ChatHistoryItem = import('node-llama-cpp').ChatHistoryItem;

let llama: Llama | null = null;
let chat: { path: string; model: LlamaModel; context: LlamaContext } | null = null;
let embedder: { dir: string; run: (texts: string[]) => Promise<number[][]> } | null = null;
const aborts = new Map<string, AbortController>();

function send(msg: WorkerResponse) {
  process.send?.(msg);
}

async function loadChat(modelPath: string, threads: number) {
  if (chat?.path === modelPath) return chat;
  if (chat) {
    await chat.context.dispose();
    await chat.model.dispose();
    chat = null;
  }
  const { getLlama, LlamaLogLevel } = await import('node-llama-cpp');
  // Prebuilt binaries only (never compile on the host); GPU only on Macs — shared Linux hosts have none.
  llama ??= await getLlama({ build: 'never', gpu: process.platform === 'darwin' ? 'auto' : false, logLevel: LlamaLogLevel.error, progressLogs: false });
  const model = await llama.loadModel({ modelPath, useMmap: true });
  const context = await model.createContext({ contextSize: 4096, sequences: 1, threads: Math.max(1, threads) });
  chat = { path: modelPath, model, context };
  return chat;
}

async function loadEmbedder(dir: string) {
  if (embedder?.dir === dir) return embedder;
  const path = await import('node:path');
  const tf = await import('@huggingface/transformers');
  tf.env.allowRemoteModels = false;
  tf.env.allowLocalModels = true;
  tf.env.localModelPath = path.dirname(dir) + path.sep;
  tf.env.useBrowserCache = false;
  const extractor = await tf.pipeline('feature-extraction', path.basename(dir), { dtype: 'q4', device: 'cpu' });
  embedder = {
    dir,
    run: async (texts) => {
      const out = await extractor(texts, { pooling: 'mean', normalize: true });
      return out.tolist() as number[][];
    },
  };
  return embedder;
}

async function handle(req: Extract<WorkerRequest, { op: 'generate' | 'embed' }>): Promise<unknown> {
  if (req.op === 'embed') {
    const e = await loadEmbedder(req.modelDir);
    const out: number[][] = [];
    // Small batches keep peak memory flat on tiny hosts
    for (let i = 0; i < req.texts.length; i += 8) out.push(...(await e.run(req.texts.slice(i, i + 8))));
    return out;
  }
  const c = await loadChat(req.modelPath, req.threads);
  const { LlamaChatSession } = await import('node-llama-cpp');
  const sequence = c.context.getSequence();
  const controller = new AbortController();
  aborts.set(req.id, controller);
  const session = new LlamaChatSession({ contextSequence: sequence, autoDisposeSequence: false });
  try {
    const history: ChatHistoryItem[] = [{ type: 'system', text: req.system }];
    for (const turn of req.history ?? []) history.push(turn.role === 'user' ? { type: 'user', text: turn.content } : { type: 'model', response: [turn.content] });
    session.setChatHistory(history);
    const grammar = req.json ? await llama!.getGrammarFor('json') : undefined;
    return await session.prompt(req.prompt, {
      maxTokens: req.maxTokens,
      temperature: req.temperature,
      signal: controller.signal,
      stopOnAbortSignal: false,
      ...(grammar ? { grammar } : {}),
    });
  } finally {
    aborts.delete(req.id);
    session.dispose({ disposeSequence: false });
    sequence.dispose();
  }
}

let queue = Promise.resolve();

process.on('message', (msg: WorkerRequest) => {
  if (msg.op === 'cancel') {
    aborts.get(msg.target)?.abort();
    return;
  }
  queue = queue.then(async () => {
    const started = Date.now();
    try {
      const result = await handle(msg);
      send({ id: msg.id, ok: true, result, ms: Date.now() - started });
    } catch (err) {
      send({ id: msg.id, ok: false, error: (err as Error).message || String(err) });
    }
  });
});

process.on('disconnect', () => process.exit(0));
send({ id: '', ok: true, result: 'ready' });
