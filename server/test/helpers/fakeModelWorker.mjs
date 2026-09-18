// Stand-in for runtime/modelWorker in tests: no model files, deterministic answers, and a way to crash on demand.
process.on('message', (msg) => {
  if (msg.op === 'cancel') return;
  if (msg.op === 'embed') {
    // 768-d vectors whose first component encodes the text length — enough to check truncation + normalisation
    const result = msg.texts.map((t) => Array.from({ length: 768 }, (_, i) => (i === 0 ? t.length : i < 256 ? 1 : 5)));
    process.send({ id: msg.id, ok: true, result });
    return;
  }
  if (msg.prompt === 'crash') process.exit(3);
  if (msg.prompt === 'env') return process.send({ id: msg.id, ok: true, result: process.env.GOOGLE_CLIENT_SECRET ? 'leaked' : 'clean' });
  process.send({ id: msg.id, ok: true, result: `echo: ${msg.prompt}` });
});
process.on('disconnect', () => process.exit(0));
process.send({ id: '', ok: true, result: 'ready' });
