/**
 * Private on-server models: a pinned manifest (immutable Hugging Face revisions + sha256) and a resumable downloader.
 * Downloading weights is the ONLY network traffic of the in-server runtime, and it is inbound: no mail, prompts or
 * user data are ever sent anywhere. Files live in <data dir>/models so they survive redeploys.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../../../config';

export type ChatModelId = 'gemma3-1b' | 'gemma4-e2b';
export type ModelId = ChatModelId | 'embeddinggemma-300m';

interface ModelFile {
  /** path inside the model folder */
  path: string;
  url: string;
  size: number;
  sha256: string;
}

export interface ModelSpec {
  id: ModelId;
  label: string;
  kind: 'chat' | 'embed';
  dir: string;
  files: ModelFile[];
  /** Resident memory while loaded (weights + runtime + a 4k context), used by the memory guard */
  ramMB: number;
}

const HF = 'https://huggingface.co';
const EMBED_REV = `${HF}/onnx-community/embeddinggemma-300m-ONNX/resolve/5090578d9565bb06545b4552f76e6bc2c93e4a66`;

export const MODELS: Record<ModelId, ModelSpec> = {
  'gemma3-1b': {
    id: 'gemma3-1b',
    label: 'Gemma 3 1B',
    kind: 'chat',
    dir: 'gemma-3-1b',
    ramMB: 1200,
    files: [
      {
        path: 'gemma-3-1b-it-Q4_K_M.gguf',
        url: `${HF}/ggml-org/gemma-3-1b-it-GGUF/resolve/f9c28bcd85737ffc5aef028638d3341d49869c27/gemma-3-1b-it-Q4_K_M.gguf`,
        size: 806_058_240,
        sha256: '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135',
      },
    ],
  },
  'gemma4-e2b': {
    id: 'gemma4-e2b',
    label: 'Gemma 4 E2B',
    kind: 'chat',
    dir: 'gemma-4-e2b',
    ramMB: 3900,
    files: [
      {
        path: 'gemma-4-E2B-it-Q4_K_M.gguf',
        url: `${HF}/unsloth/gemma-4-E2B-it-GGUF/resolve/0314792d7f1f7e229411f620751375812bb9faf2/gemma-4-E2B-it-Q4_K_M.gguf`,
        size: 3_106_738_272,
        sha256: '740185b21d22ceb83a11c3aa62ad5842ef32c70f6096d756bbee85a1e4ec34b8',
      },
    ],
  },
  'embeddinggemma-300m': {
    id: 'embeddinggemma-300m',
    label: 'EmbeddingGemma 300M',
    kind: 'embed',
    dir: 'embeddinggemma-300m',
    ramMB: 450,
    files: [
      { path: 'config.json', url: `${EMBED_REV}/config.json`, size: 1765, sha256: '6e1f06404b7163e0325ed2ea3e6781cde50f4a50b31780a95ad0d30e8404d77b' },
      { path: 'tokenizer.json', url: `${EMBED_REV}/tokenizer.json`, size: 20_323_312, sha256: '4dda02faaf32bc91031dc8c88457ac272b00c1016cc679757d1c441b248b9c47' },
      { path: 'tokenizer_config.json', url: `${EMBED_REV}/tokenizer_config.json`, size: 1_156_830, sha256: '3ca953eea6c3c9fcda9cf3df22949ff18b216f7c74bd6459230f3f1013953f3a' },
      { path: 'special_tokens_map.json', url: `${EMBED_REV}/special_tokens_map.json`, size: 662, sha256: '2f7b0adf4fb469770bb1490e3e35df87b1dc578246c5e7e6fc76ecf33213a397' },
      { path: 'added_tokens.json', url: `${EMBED_REV}/added_tokens.json`, size: 35, sha256: '50b2f405ba56a26d4913fd772089992252d7f942123cc0a034d96424221ba946' },
      { path: 'onnx/model_q4.onnx', url: `${EMBED_REV}/onnx/model_q4.onnx`, size: 519_322, sha256: 'ad1dfee81a70f7944b9b9d1cc6e48075b832881cf33fab2f2b248be78f3f0043' },
      { path: 'onnx/model_q4.onnx_data', url: `${EMBED_REV}/onnx/model_q4.onnx_data`, size: 196_725_760, sha256: '599962c3143b040de2dd05e5975be3e9091dd067cacc6a8f7186e3203bab9e02' },
    ],
  },
};

export const CHAT_MODELS: ChatModelId[] = ['gemma3-1b', 'gemma4-e2b'];
export const EMBED_MODEL: ModelId = 'embeddinggemma-300m';

export function modelsDir(): string {
  return path.resolve(process.env.AURAMAIL_MODELS_DIR ?? path.join(config.dataDir, 'models'));
}

export function modelDir(id: ModelId): string {
  return path.join(modelsDir(), MODELS[id].dir);
}

export function isChatModel(id: unknown): id is ChatModelId {
  return typeof id === 'string' && (CHAT_MODELS as string[]).includes(id);
}

/** Installed = every file present with the expected size (hashes are verified once, when downloading). */
export function isInstalled(id: ModelId): boolean {
  const spec = MODELS[id];
  return spec.files.every((f) => {
    try {
      return fs.statSync(path.join(modelDir(id), f.path)).size === f.size;
    } catch {
      return false;
    }
  });
}

/** Memory the process may still use: cgroup-aware when Node exposes it. */
export function availableMemoryMB(): number {
  const avail = typeof process.availableMemory === 'function' ? process.availableMemory() : 0;
  return Math.round((avail > 0 ? avail : os.freemem()) / 1_048_576);
}

/** Total memory this server may use (cgroup limit when constrained, else physical RAM). */
export function totalMemoryMB(): number {
  const limit = typeof process.constrainedMemory === 'function' ? process.constrainedMemory() : 0;
  const total = os.totalmem();
  return Math.round((limit > 0 && limit < total ? limit : total) / 1_048_576);
}

/** Can this machine ever hold the model? (Not whether there's room right now — see availableMemoryMB.) */
export function fitsMachine(id: ModelId): boolean {
  return totalMemoryMB() >= MODELS[id].ramMB + MODELS[EMBED_MODEL].ramMB + 700;
}

/* ───────────── Downloader ───────────── */

export interface DownloadState {
  model: ModelId;
  state: 'downloading' | 'verifying' | 'done' | 'error';
  received: number;
  total: number;
  error?: string;
}

const downloads = new Map<ModelId, DownloadState>();
const running = new Map<ModelId, Promise<void>>();

export function downloadState(id: ModelId): DownloadState | undefined {
  return downloads.get(id);
}

export function allDownloads(): DownloadState[] {
  return [...downloads.values()];
}

/** Start (or join) a download of every missing file of a model. Resolves when installed; rejects on failure. */
export function downloadModel(id: ModelId, fetchImpl: typeof fetch = fetch): Promise<void> {
  const existing = running.get(id);
  if (existing) return existing;
  const spec = MODELS[id];
  const total = spec.files.reduce((n, f) => n + f.size, 0);
  const st: DownloadState = { model: id, state: 'downloading', received: 0, total };
  downloads.set(id, st);
  const job = (async () => {
    const dir = modelDir(id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const file of spec.files) {
      const dest = path.join(dir, file.path);
      if (fs.existsSync(dest) && fs.statSync(dest).size === file.size) {
        st.received += file.size;
        continue;
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      await downloadFile(file, dest, (n) => (st.received += n), fetchImpl);
    }
    st.state = 'done';
    st.received = total;
  })()
    .catch((err: Error) => {
      st.state = 'error';
      st.error = err.message;
      throw err;
    })
    .finally(() => running.delete(id));
  running.set(id, job);
  job.catch(() => undefined); // callers that don't await must not crash the process
  return job;
}

async function downloadFile(file: ModelFile, dest: string, onBytes: (n: number) => void, fetchImpl: typeof fetch) {
  const part = `${dest}.part`;
  const hash = crypto.createHash('sha256');
  let offset = 0;
  // Resume: re-hash what we already have, then ask for the rest
  if (fs.existsSync(part)) {
    offset = fs.statSync(part).size;
    if (offset > file.size) {
      fs.rmSync(part);
      offset = 0;
    } else {
      for await (const chunk of fs.createReadStream(part)) hash.update(chunk as Buffer);
      onBytes(offset);
    }
  }
  if (offset < file.size) {
    const res = await fetchImpl(file.url, { headers: offset ? { Range: `bytes=${offset}-` } : {}, redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`Download of ${path.basename(file.path)} failed (HTTP ${res.status})`);
    if (offset && res.status !== 206) {
      // Server ignored the range: start over from zero
      await res.body.cancel();
      fs.rmSync(part, { force: true });
      onBytes(-offset);
      return downloadFile(file, dest, onBytes, fetchImpl);
    }
    const out = fs.createWriteStream(part, { flags: offset ? 'a' : 'w', mode: 0o600 });
    try {
      let written = offset;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        written += chunk.length;
        if (written > file.size) throw new Error(`${path.basename(file.path)} is larger than expected`);
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()));
        onBytes(chunk.length);
      }
    } finally {
      await new Promise<void>((r) => out.end(() => r()));
    }
  }
  const digest = hash.digest('hex');
  if (digest !== file.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error(`${path.basename(file.path)} failed its checksum — deleted, try again`);
  }
  fs.renameSync(part, dest);
}

export function deleteModel(id: ModelId) {
  fs.rmSync(modelDir(id), { recursive: true, force: true });
  downloads.delete(id);
}
