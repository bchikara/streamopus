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
  /** Second tries with feedback (llm/retryFeedback.ts) per feature: how often a check sent an answer back. */
  readonly retries = new Map<string, number>();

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

  /** The request's kind, from its system prompt's opening words (the transport does not see the feature). */
  private featureOf(body: Record<string, unknown>): string {
    return String(body.system ?? '').split(/[.,:]/)[0].slice(0, 60) || 'unknown';
  }

  /** Wraps a transport to count stop reasons per model and retries with feedback. */
  watch(transport: LlmTransport): LlmTransport {
    return async (req) => {
      const messages = Array.isArray(req.body.messages) ? req.body.messages as Array<{ content?: unknown }> : [];
      if (messages.length > 1 || /previous answer/.test(String(messages[0]?.content ?? '').slice(-400))) {
        const feature = this.featureOf(req.body);
        this.retries.set(feature, (this.retries.get(feature) ?? 0) + 1);
      }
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
