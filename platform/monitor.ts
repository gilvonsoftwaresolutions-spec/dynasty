// Module 22 (task 223): checks regularly that the parts of the system still work.
import type { Alerter } from './alerts.js';

export interface Check {
  /** Also the alert key, so one broken part gives one alert per quiet period. */
  name: string;
  message: string;
  /** Returns true when healthy. Throwing or taking too long counts as unhealthy. */
  healthy(): Promise<boolean>;
}

export class Monitor {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly checks: readonly Check[],
    private readonly alerter: Alerter,
    private readonly options: { intervalMs?: number; timeoutMs?: number } = {},
  ) {}

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await Promise.all(
        this.checks.map(async (check) => {
          if (!(await this.passes(check))) await this.alerter.send(check.name, check.message);
        }),
      );
    } finally {
      this.running = false;
    }
  }

  /** The first check comes after one interval, so a system that is still starting is not reported. */
  start(): void {
    this.timer = setInterval(() => void this.runOnce(), this.options.intervalMs ?? 60_000);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private async passes(check: Check): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const tooSlow = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), this.options.timeoutMs ?? 5000);
    });
    try {
      return await Promise.race([check.healthy(), tooSlow]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
