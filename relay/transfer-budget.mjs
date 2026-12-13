import {setTimeout as delay} from 'node:timers/promises';

export function transferRate(metrics, now = Date.now()) {
  if (!metrics || now - metrics.at > 5000) return 131072;
  const available = 10000000 - 1000000 - Math.max(0, metrics.audioBits || 0) - Math.max(0, metrics.screenBits || 0);
  return Math.max(32768, Math.min(1048576, Math.floor(available / 8)));
}

// Share one bucket across the room relay and file server when hosted together.
export class TransferBudget {
  constructor(fixedRate) {
    this.fixedRate = fixedRate;
    this.traffic = null;
    this.tokens = 0;
    this.previous = Date.now();
  }

  take(maximum) {
    const now = Date.now(), rate = this.fixedRate ?? transferRate(this.traffic, now);
    this.tokens = Math.min(rate / 4, this.tokens + Math.max(0, now - this.previous) * rate / 1000);
    this.previous = now;
    const count = Math.min(maximum, Math.floor(this.tokens));
    if (count < Math.min(maximum, 4096)) return 0;
    this.tokens -= count;
    return count;
  }

  async wait(maximum, signal) {
    let count;
    while (!(count = this.take(maximum))) await delay(10, undefined, {signal});
    signal.throwIfAborted();
    return count;
  }
}
