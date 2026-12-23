import type { ClickTotals } from "@/lib/ui-clicks";
import { clickLabel } from "@/lib/ui-target";
import { formatInt } from "../_lib/format";
import styles from "../admin.module.css";

const MIGRATION = "supabase/2026-12-23-ui-clicks.sql";

/** What visitors click on public pages (components/ui-track.tsx): anonymous counts per day, no visitor ids. */
export function ClicksSection({ data }: { data: ClickTotals }) {
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>What visitors click</h2>
        <span className={styles.muted}>last 30 days · public pages · rage = 3 quick clicks on the same thing</span>
      </div>
      {data.state === "setup" ? (
        <div className={styles.notice}>
          Click counts are waiting for their table: apply <code>{MIGRATION}</code> in the Supabase SQL editor.
        </div>
      ) : data.state === "error" ? (
        <div className={styles.empty}>Click counts could not be loaded right now.</div>
      ) : data.rows.length === 0 ? (
        <div className={styles.empty}>No clicks recorded yet.</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Page</th>
                <th>What was clicked</th>
                <th className={styles.num}>Clicks</th>
                <th className={styles.num}>Rage</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.page}\u0001${r.target}`}>
                  <td className={styles.cellKey}>{r.page}</td>
                  <td>{clickLabel(r.target)}</td>
                  <td className={styles.num}>{formatInt(r.clicks)}</td>
                  <td className={styles.num}>{r.rage ? formatInt(r.rage) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
