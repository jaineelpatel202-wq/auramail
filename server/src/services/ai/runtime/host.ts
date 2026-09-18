/**
 * Server side of the private model runtime. Spawns runtime/modelWorker in a child process on first use, sends it
 * generate/embed requests over IPC, unloads it after IDLE_MS without work, and refuses to load a model when the
 * machine doesn't have the memory for it (the built-in engine takes over instead).
 */
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChatTurn } from '../providers/types';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { availableMemoryMB, EMBED_MODEL, totalMemoryMB, isInstalled, MODELS, modelDir, specFor, type ChatModelId, type ModelId } from './models';

const IDLE_MS = 10 * 60_000;
/** ONNX on a shared CPU can take a minute or two for a long draft */
const GENERATE_TIMEOUT_MS = 240_000;
const EMBED_TIMEOUT_MS = 120_000;
const CRASH_WINDOW_MS = 10 * 60_000;
const COOLDOWN_MS = 30 * 60_000;

export class RuntimeUnavailable extends Error {}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  proc: ChildProcess;
}

let child: ChildProcess | null = null;
let ready: Promise<void> | null = null;
let seq = 0;
const pending = new Map<string, Pending>();
let idleTimer: NodeJS.Timeout | null = null;
const crashes: number[] = [];
let cooldownUntil = 0;
let lastError: string | undefined;
/** Models the current worker has loaded (for the memory guard and status) */
const loaded = new Set<string>();
const stats = { requests: 0, lastMs: 0 };

/** Test hook: replace the worker entry (e.g. with a fake that needs no model files). */
let workerOverride: string | null = null;
export function setWorkerEntryForTests(file: string | null) {
  workerOverride = file;
}

function workerEntry(): string {
  if (workerOverride) return workerOverride;
  const here = fileURLToPath(import.meta.url);
  // Bundled: dist/index.mjs → dist/modelWorker.mjs. Dev (tsx): runtime/host.ts → runtime/modelWorker.ts.
  return here.endsWith('.ts') ? path.join(path.dirname(here), 'modelWorker.ts') : path.join(path.dirname(here), 'modelWorker.mjs');
}

/** The worker only reads model files: never hand it the master key or other secrets. */
function workerEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/MASTER_KEY|SECRET|PASSWORD|TOKEN|VAPID|CLIENT_ID|API_KEY|PRIVATE/i.test(k)) env[k] = v;
  env.NODE_ENV ??= 'production';
  return env;
}

/** llama.cpp threads: leave a core for the mail server; small hosts get 2. */
function threadCount() {
  const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(4, cpus - 1));
}

function start(): Promise<void> {
  if (ready) return ready;
  if (Date.now() < cooldownUntil) {
    return Promise.reject(new RuntimeUnavailable(`Gemma is paused after repeated crashes (${lastError ?? 'unknown error'}) — retrying in ${Math.ceil((cooldownUntil - Date.now()) / 60_000)} min`));
  }
  const entry = workerEntry();
  if (!fs.existsSync(entry)) return Promise.reject(new RuntimeUnavailable('Model worker is missing from this build'));
  ready = new Promise<void>((resolve, reject) => {
    const proc = fork(entry, [], {
      // Inherit tsx in dev; never pass inspector flags (a second process can't bind the same port).
      execArgv: process.execArgv.filter((a) => !a.startsWith('--inspect')),
      env: workerEnv(),
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'advanced',
    });
    child = proc;
    let stderr = '';
    proc.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
      if (process.env.AURAMAIL_AI_DEBUG) process.stderr.write(`[ai-worker] ${d}`);
    });
    const onFirst = (msg: WorkerResponse) => {
      if (msg.id === '' && msg.ok) {
        proc.off('message', onFirst);
        resolve();
      }
    };
    proc.on('message', onFirst);
    proc.on('message', (msg: WorkerResponse) => {
      if (!msg.id) return;
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) {
        stats.requests++;
        stats.lastMs = msg.ms ?? 0;
        p.resolve(msg.result);
      } else p.reject(new Error(msg.error));
      armIdle();
    });
    proc.on('exit', (code, signal) => {
      const expected = proc.killedByUs;
      // A replacement worker may already be running (stopRuntime detaches immediately): only reset if still current
      if (child === proc) {
        child = null;
        ready = null;
        loaded.clear();
      }
      const why = signal === 'SIGKILL' ? 'the system stopped it — probably out of memory' : `exit ${signal ?? code}`;
      const tail = stderr.trim().split('\n').pop();
      const err = new RuntimeUnavailable(`Gemma stopped (${why})${tail && !expected ? `: ${tail.slice(0, 200)}` : ''}`);
      for (const [id, p] of pending) {
        if (p.proc !== proc) continue;
        clearTimeout(p.timer);
        p.reject(err);
        pending.delete(id);
      }
      reject(err);
      if (!expected) {
        lastError = err.message;
        const now = Date.now();
        crashes.push(now);
        while (crashes.length && now - crashes[0] > CRASH_WINDOW_MS) crashes.shift();
        if (crashes.length >= 2) cooldownUntil = now + COOLDOWN_MS;
        console.warn('[ai] model worker exited:', err.message);
      }
    });
  });
  ready.catch(() => undefined);
  return ready;
}

declare module 'node:child_process' {
  interface ChildProcess {
    killedByUs?: boolean;
  }
}

function armIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  if (pending.size) return;
  idleTimer = setTimeout(() => stopRuntime(), IDLE_MS);
  idleTimer.unref();
}

export function stopRuntime() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (child) {
    child.killedByUs = true;
    child.kill();
    // Detach now so a request arriving before 'exit' starts a fresh worker instead of writing to the dying one
    child = null;
    ready = null;
    loaded.clear();
  }
}

type Req = Omit<Extract<WorkerRequest, { op: 'generate' }>, 'id'> | Omit<Extract<WorkerRequest, { op: 'embed' }>, 'id'>;

async function call<T>(req: Req, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  await start();
  const proc = child;
  if (!proc) throw new RuntimeUnavailable('Gemma is not running');
  if (idleTimer) clearTimeout(idleTimer);
  const id = `r${++seq}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      proc.send({ id: `c${id}`, op: 'cancel', target: id } satisfies WorkerRequest);
      reject(new Error('Gemma took too long to answer'));
      armIdle();
    }, timeoutMs);
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer, proc });
    signal?.addEventListener('abort', () => proc.connected && proc.send({ id: `c${id}`, op: 'cancel', target: id } satisfies WorkerRequest), { once: true });
    proc.send({ ...req, id } as WorkerRequest);
  });
}

/** Refuse to load a model the machine can't hold right now; already-loaded models are free. */
function guardMemory(key: string, ramMB: number) {
  if (loaded.has(key)) return;
  if (totalMemoryMB() < ramMB + 700) throw new RuntimeUnavailable(`This server has too little memory for ${key} (needs ~${ramMB} MB)`);
  // Only Linux reports reclaimable memory reliably (MemAvailable / cgroup); macOS counts its caches as used.
  if (process.platform !== 'linux') return;
  // Models already resident in the worker count against the account limit too
  const inWorker = [...loaded].reduce((n, id) => n + (specFor(id as ModelId)?.ramMB ?? 0), 0);
  const avail = availableMemoryMB() - inWorker;
  if (avail < ramMB + 250) {
    throw new RuntimeUnavailable(`Not enough free memory to load ${key} (needs ~${ramMB} MB, ${avail} MB free)`);
  }
}

export interface GenerateArgs {
  system: string;
  prompt: string;
  history?: ChatTurn[];
  maxTokens?: number;
  temperature?: number;
  json?: boolean;
  signal?: AbortSignal;
}

export async function generateWith(modelId: ChatModelId, args: GenerateArgs): Promise<string> {
  const spec = specFor(modelId);
  if (!spec) throw new RuntimeUnavailable(`${MODELS[modelId].label} isn't available on this server`);
  if (!isInstalled(modelId)) throw new RuntimeUnavailable(`${spec.label} isn't downloaded yet`);
  guardMemory(modelId, spec.ramMB);
  const backend = spec.backend ?? 'llama';
  const modelPath = backend === 'llama' ? path.join(modelDir(modelId), spec.files[0].path) : modelDir(modelId);
  const { signal, ...rest } = args;
  const out = await call<string>({ op: 'generate', backend, modelPath, threads: threadCount(), ...rest }, GENERATE_TIMEOUT_MS, signal);
  loaded.add(modelId);
  return out;
}

/** EmbeddingGemma prompt for symmetric similarity (email ↔ email). */
const EMBED_PREFIX = 'task: sentence similarity | query: ';
export const EMBED_DIMS = 256;

/** Unit vectors (Matryoshka-truncated to EMBED_DIMS), one per text. */
export async function embedTexts(texts: string[]): Promise<Float32Array[]> {
  if (!texts.length) return [];
  if (!isInstalled(EMBED_MODEL)) throw new RuntimeUnavailable('EmbeddingGemma isn\'t downloaded yet');
  guardMemory(EMBED_MODEL, MODELS[EMBED_MODEL].ramMB);
  const raw = await call<number[][]>({ op: 'embed', modelDir: modelDir(EMBED_MODEL), texts: texts.map((t) => EMBED_PREFIX + t.slice(0, 2000)) }, EMBED_TIMEOUT_MS);
  loaded.add(EMBED_MODEL);
  return raw.map((v) => normalize(v.slice(0, EMBED_DIMS)));
}

export function normalize(v: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(v);
  let n = 0;
  for (const x of out) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

export function runtimeStatus() {
  return {
    running: !!child,
    loaded: [...loaded],
    cooldownMinutes: Date.now() < cooldownUntil ? Math.ceil((cooldownUntil - Date.now()) / 60_000) : 0,
    lastError,
    lastMs: stats.lastMs,
    requests: stats.requests,
  };
}
