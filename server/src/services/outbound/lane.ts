/**
 * One SMTP conversation per mail server at a time.
 *
 * Three accounts on the same server checked their SMTP at the same instant, every ten minutes, and each check
 * took three times as long as one alone — the server, or the path to it, answers them one after another whether
 * they are sent together or not. A send that landed in the middle waited behind all of them, past its connection
 * timeout, and came back as "Retrying". Serialising them costs nothing in throughput and means a send is never
 * more than one conversation from the front; a send also goes ahead of any check still waiting.
 */
export class Lane {
  private busy = false;
  private waiters: { background: boolean; go: () => void }[] = [];

  async run<T>(fn: () => Promise<T>, opts: { background?: boolean } = {}): Promise<T> {
    if (this.busy) {
      await new Promise<void>((go) => {
        const waiter = { background: !!opts.background, go };
        // Background work queues at the back; a send goes in ahead of any background waiter.
        const at = waiter.background ? this.waiters.length : this.waiters.findIndex((w) => w.background);
        this.waiters.splice(at < 0 ? this.waiters.length : at, 0, waiter);
      });
    }
    this.busy = true;
    try {
      return await fn();
    } finally {
      // Hand the lane straight to the next waiter: nothing can slip in between.
      const next = this.waiters.shift();
      if (next) next.go();
      else this.busy = false;
    }
  }

  get waiting() {
    return this.waiters.length;
  }
}

const lanes = new Map<string, Lane>();

/** The lane for one SMTP server, shared by every account that sends through it. */
export function smtpLane(host: string): Lane {
  const key = host.trim().toLowerCase();
  let lane = lanes.get(key);
  if (!lane) lanes.set(key, (lane = new Lane()));
  return lane;
}
