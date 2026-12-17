import fs from 'node:fs';
import type { CapCheck, LlmTransport, UsageMeter, UsageRow } from '../types';

/**
 * The eval's money guard. Every answered call is priced from its usage
 * (pricing.ts, through the client's meter) and appended to a log with the
 * running total across all runs; the log is read back at start so the total
 * survives between runs. Past `limitUsd` the cap refuses every further call.
 */

export class SpendLedger {
  total = 0;
  calls = 0;
  /** Answers by model and stop reason ("claude-haiku-5-5 max_tokens"): cut-offs show here. */
  readonly stops = new Map<string, number>();

  constructor(private readonly logPath: string, private readonly limitUsd: number, private readonly label: string) {
    if (fs.existsSync(logPath)) {
      const last = fs.readFileSync(logPath, 'utf8').trim().split('\n').reverse().find((l) => l.includes('total='));
      const m = last?.match(/total=([\d.]+)/);
      if (m) this.total = Number(m[1]);
    } else {
      fs.writeFileSync(logPath, '# time\trun\tfeature\tmodel\tinput_tokens\toutput_tokens\tcost_usd\trunning_total\n');
    }
  }

  get exhausted(): boolean { return this.total >= this.limitUsd; }

  readonly meter: UsageMeter = {
    record: async (row: UsageRow) => {
      this.total = Math.round((this.total + row.costUsd) * 1e6) / 1e6;
      this.calls++;
      fs.appendFileSync(this.logPath, `${row.createdAt.toISOString()}\t${this.label}\t${row.feature}\t${row.model}\t${row.inputTokens}\t${row.outputTokens}\t${row.costUsd.toFixed(6)}\ttotal=${this.total.toFixed(6)}\n`);
    },
  };

  readonly cap: CapCheck = async () => (this.exhausted ? `Eval budget of $${this.limitUsd} reached ($${this.total.toFixed(4)} spent).` : null);

  /** Wraps a transport to count stop reasons per model. */
  watch(transport: LlmTransport): LlmTransport {
    return async (req) => {
      const res = await transport(req);
      const body = (res.body ?? {}) as { model?: unknown; stop_reason?: unknown };
      if (res.status === 200) {
        const key = `${String(body.model ?? req.body.model)} ${String(body.stop_reason ?? '?')}`;
        this.stops.set(key, (this.stops.get(key) ?? 0) + 1);
      }
      return res;
    };
  }
}
