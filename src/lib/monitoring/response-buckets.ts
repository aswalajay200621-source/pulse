export interface ResponsePoint {
  at: string;
  /** null = the check failed */
  ms: number | null;
}

/** One position on the response chart: a single check, or all the checks of an hour (or four) on long periods. */
export interface ResponseBucket {
  start: number;
  end: number;
  /** The usual (middle) response time. null = every check here failed */
  ms: number | null;
  slowest: { ms: number; at: number } | null;
  failed: number;
  total: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Up to a day and a half every check is shown; a week is grouped by hour, longer by 4 hours. */
export function bucketSize(spanMs: number): number {
  return spanMs > 8 * DAY ? 4 * HOUR : spanMs > 1.5 * DAY ? HOUR : 0;
}

/** Groups checks (oldest first). `utcOffsetMs` lines the groups up with the reader's clock. */
export function bucketResponses(points: ResponsePoint[], utcOffsetMs = 0): ResponseBucket[] {
  if (!points.length) return [];
  const times = points.map((p) => new Date(p.at).getTime());
  const size = bucketSize(times[times.length - 1] - times[0]);

  const groups = new Map<number, { ms: number | null; at: number }[]>();
  points.forEach((p, i) => {
    const key = size ? Math.floor((times[i] + utcOffsetMs) / size) : i;
    const group = groups.get(key);
    if (group) group.push({ ms: p.ms, at: times[i] });
    else groups.set(key, [{ ms: p.ms, at: times[i] }]);
  });

  return [...groups].map(([key, checks]) => {
    const start = size ? key * size - utcOffsetMs : checks[0].at;
    const answered = checks.flatMap((c) => (c.ms == null ? [] : [{ ms: c.ms, at: c.at }])).sort((a, b) => a.ms - b.ms);
    return {
      start,
      end: start + size,
      ms: answered.length ? answered[Math.floor(answered.length / 2)].ms : null,
      slowest: answered[answered.length - 1] ?? null,
      failed: checks.length - answered.length,
      total: checks.length,
    };
  });
}
