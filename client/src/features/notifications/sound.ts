/** A soft two-note glass chime synthesised with WebAudio (no asset files). Fails silently when audio is unavailable. */
let ctx: AudioContext | null = null;
let lastPlayed = 0;

export function playChime(): void {
  const now = Date.now();
  if (now - lastPlayed < 900) return; // collapse bursts of notifications into one chime
  lastPlayed = now;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    const audio = ctx;
    if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
    const t0 = audio.currentTime + 0.01;
    const master = audio.createGain();
    master.gain.value = 0.9;
    master.connect(audio.destination);
    const notes: [freq: number, delay: number, peak: number][] = [
      [987.77, 0, 0.11], // B5
      [1318.51, 0.11, 0.085], // E6
    ];
    for (const [freq, delay, peak] of notes) {
      const osc = audio.createOscillator();
      const overtone = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      overtone.type = 'sine';
      osc.frequency.value = freq;
      overtone.frequency.value = freq * 2.01;
      const start = t0 + delay;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      const overtoneGain = audio.createGain();
      overtoneGain.gain.value = 0.18;
      osc.connect(gain);
      overtone.connect(overtoneGain).connect(gain);
      gain.connect(master);
      osc.start(start);
      overtone.start(start);
      osc.stop(start + 0.7);
      overtone.stop(start + 0.7);
    }
  } catch {
    /* audio unavailable — ignore */
  }
}
