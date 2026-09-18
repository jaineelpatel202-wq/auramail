# Private Gemma + AuraAI — design

Date: 2026-09-18 · Status: implemented

## Goal

Use Google's Gemma models for AuraMail's AI **without any API or cloud service**, and add **AuraAI**: an assistant
memory that learns from the user's previous emails and from the drafts Gemma writes. No personal data may leave the
AuraMail instance.

## Decisions

| Question | Decision | Why |
|---|---|---|
| "Gemini in the browser" (drive gemini.google.com) | Rejected | Consumer Gemini may retain chats, use them for training and human review; scripting it breaks Google's terms. Fails the privacy goal. |
| Where the model runs | **Inside the AuraMail server** (Hostinger Cloud Startup, ~3 GB RAM) | User's choice; no extra infrastructure. |
| Runtime | **Hybrid**: node-llama-cpp (Gemma GGUF) + transformers.js (EmbeddingGemma ONNX) | Fastest CPU generation + reliable embeddings; both ship prebuilt binaries. |
| Models | Gemma 3 1B Q4_K_M (default), Gemma 4 E2B Q4_K_M (only when the machine has the memory), EmbeddingGemma 300M q4 | 1B fits next to the mail server in 3 GB. |
| "Learns from Gemini" | **Both**: memory layer (notes, sender history, semantic past replies) + teacher/student lessons | User's choice. |

## Architecture

```
services/ai/
  runtime/models.ts       pinned manifest (HF commit + sha256 + size), resumable verified downloader, memory checks
  runtime/host.ts         parent: lazy fork, IPC, 10-min idle unload, memory guard, crash → cooldown
  runtime/modelWorker.ts  child: llama.cpp generate, transformers.js embed (remote loading disabled)
  providers/gemma.ts      AIProvider 'gemma' → plugs into resolveProvider/runAI fallback chain
  aura/vectors.ts         encrypted 256-d vectors (ai_vectors), background indexing
  aura/memory.ts          notes / lessons / pending drafts (ai_memory, encrypted)
  aura/context.ts         buildAuraContext() + auraPromptBlock() used by drafts, suggestions, Ask AI
  style.ts                similarRepliesSmart(): semantic + keyword blend over reply memory
```

- **Teacher → student**: every LLM draft is stored as `pending` (48 h). When an outgoing message arrives whose text
  keeps ≥ 45 % of a pending draft's vocabulary (bonus when In-Reply-To matches), the *sent* text becomes a `lesson`.
  Lessons are retrieved for similar mail (same account only) as prompt examples, and — with no model loaded — the
  built-in engine reuses a lesson/past reply with similarity ≥ 0.6 as the draft ("AuraAI learned reply").
- **Semantic memory**: EmbeddingGemma cosine is mapped to relevance `(cos − 0.5) / 0.5` and blended
  `max(keyword, 0.7·semantic + 0.3·keyword)`. Keyword matching alone when embeddings are unavailable.
- **Notes** are only put in a prompt when relevant to the email (small models repeat irrelevant facts).
- **Per-account separation**: lessons, contact history and account-scoped notes never cross linked accounts.

## Privacy guarantees

- Only outbound traffic: admin-triggered model download from pinned `huggingface.co/.../resolve/<commit>` URLs,
  verified by SHA-256. A test fails if any other file under `services/ai` gains a network call.
- Notes, lessons, pending drafts and vectors are encrypted with the owner's key; wiped by the existing data-flush scopes
  (`mail` keeps user-written notes) and by account/user deletion (FK cascade).

## Settings / API

`settings.ai`: `provider: 'gemma'`, `gemmaModel`, `semanticMemory`, `auraMemory`, `auraLessons`.
`GET /ai/status` adds `gemma` + `aura`. New: `GET /ai/aura`, `POST /ai/aura/notes`, `DELETE /ai/aura/notes/:id`,
`DELETE /ai/aura/lessons/:id`, `POST /ai/aura/forget`, admin `POST /ai/gemma/download`, `DELETE /ai/gemma/models/:model`.

## Known limits

- Gemma 3 1B drafts are starting points; it can invent small details. Lessons from edited sends improve tone, not reasoning.
- First request after Hostinger wakes the app pays the model load (~5–15 s).
- node-llama-cpp pulls unused CUDA/Vulkan binaries on Linux x64 (~650 MB disk).
