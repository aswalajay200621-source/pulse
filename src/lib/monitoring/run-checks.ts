/** Longest one visit may take, redirects and all. */
export const CHECK_MAX_MS = 12_000;
/** How long after a failed visit Pulse tries again, when there is time. */
const RETRY_DELAY_MS = 20_000;
/** A second try sooner than this says little, so the app is left for the next run instead. */
const MIN_RETRY_DELAY_MS = 5_000;

/** Lets at most `max` tasks run at once. */
export function limiter(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next(); // hands its place over, so the count stays the same
      else running--;
    }
  };
}

export interface RunSummary {
  up: number;
  down: number;
  /** Not looked at, or failed too late in the run to try twice. The next run picks them up. */
  leftOver: number;
}

/**
 * Checks many apps inside a fixed time. A failed app waits for its second try without
 * holding a place, so slow or broken sites don't stop the others from being checked.
 */
export async function runChecks<A, R extends { ok: boolean }>(opts: {
  apps: A[];
  check: (app: A) => Promise<R>;
  /** The second try, after a failure. Same as `check` if left out. */
  recheck?: (app: A) => Promise<R>;
  record: (app: A, result: R) => Promise<void>;
  budgetMs: number;
  concurrency?: number;
}): Promise<RunSummary> {
  const { apps, check, recheck = check, record, budgetMs, concurrency = 25 } = opts;
  const started = Date.now();
  const timeLeft = () => budgetMs - (Date.now() - started);
  const first = limiter(concurrency);
  const second = limiter(concurrency * 2); // only failed apps get here, all close together
  const summary: RunSummary = { up: 0, down: 0, leftOver: 0 };

  const save = async (app: A, result: R) => {
    if (result.ok) summary.up++;
    else summary.down++;
    await record(app, result);
  };

  await Promise.allSettled(
    apps.map(async (app) => {
      const result = await first(async () => {
        if (timeLeft() < CHECK_MAX_MS) return null;
        const r = await check(app);
        if (r.ok) await save(app, r);
        return r;
      });
      if (result?.ok) return;

      const wait = Math.min(RETRY_DELAY_MS, timeLeft() - CHECK_MAX_MS);
      if (!result || wait < MIN_RETRY_DELAY_MS) {
        summary.leftOver++;
        return;
      }
      await new Promise((r) => setTimeout(r, wait));
      await second(async () => {
        if (timeLeft() < CHECK_MAX_MS / 2) summary.leftOver++;
        else await save(app, await recheck(app));
      });
    })
  );
  return summary;
}
