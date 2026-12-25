// Two first requests at once (two tabs, Retry over Continue) each insert a reservation before either has a
// session to reuse. The earliest row wins, by the database's own timestamp and then by id; the other stops.

/** How far back another request can still be on its way to a session. */
export const RIVAL_WINDOW_MS = 30_000;

export type RivalRow = { id: string; created_at: string };

export function isBeaten(mine: RivalRow, pending: RivalRow[]): boolean {
  // PostgREST renders timestamptz in one format with trailing zeros dropped, so text order is time order.
  return pending.some((other) => other.id !== mine.id && (other.created_at < mine.created_at || (other.created_at === mine.created_at && other.id < mine.id)));
}
