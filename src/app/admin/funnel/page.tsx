import { requireAdminPage } from "@/lib/admin-auth";
import { formatRatio, STEP_NOTES } from "@/lib/step-funnel";
import { AdminDataError } from "../_lib/data";
import { formatDateTime, formatInt } from "../_lib/format";
import { QueryErrorNotice, SetupNotice } from "../_components/notices";
import { getFunnelPage, type FunnelPageData } from "./data";
import styles from "../admin.module.css";

export const metadata = { title: "Onboarding funnel" };

export default async function AdminFunnelPage() {
  const access = await requireAdminPage();
  if ("unconfigured" in access) return <SetupNotice missing={access.unconfigured} />;

  let data: FunnelPageData | null = null;
  let problem = false;
  try {
    data = await getFunnelPage();
  } catch (error) {
    problem = true;
    if (!(error instanceof AdminDataError)) console.error("Admin funnel page failed");
  }

  return (
    <main className={styles.main}>
      <div className={styles.pageHead}>
        <div>
          <h1>Onboarding funnel</h1>
          <p className={styles.sub}>Every step in the order a guest meets it, last 7 and 14 days (UTC days, today included). Bots, suspect sessions, founders, test emails and probe sessions are left out. Each % is the share of the row above; a dash means that row was empty.</p>
        </div>
      </div>
      {problem ? <QueryErrorNotice /> : null}
      {data ? <FunnelBody data={data} /> : null}
    </main>
  );
}

function FunnelBody({ data }: { data: FunnelPageData }) {
  const [short, long] = data.funnels;
  return (
    <>
      <div className={styles.notice} role="status">
        <strong>Human sessions only.</strong> {data.filteredNote ?? "No bots or suspect sessions in the last 14 days."}
        {!data.qualityColumn ? " Request checks (language, network) start once supabase/2026-11-22-session-quality.sql is applied." : ""}
      </div>

      <section className={styles.card}>
        <div className={styles.cardHead}><h2>Steps</h2><span className={styles.muted}>as of {formatDateTime(new Date(data.nowMs).toISOString())}</span></div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Step</th>
                <th className={styles.num}>{short.days} d</th>
                <th className={styles.num}>of row above</th>
                <th className={styles.num}>{long.days} d</th>
                <th className={styles.num}>of row above</th>
              </tr>
            </thead>
            <tbody>
              {short.rows.map((row, i) => (
                <tr key={row.key}>
                  <td className={styles.cellKey}>{row.label}</td>
                  <td className={styles.num}>{formatInt(row.count)}</td>
                  <td className={styles.num}>{i === 0 ? "" : formatRatio(row.ofPrev)}</td>
                  <td className={styles.num}>{formatInt(long.rows[i].count)}</td>
                  <td className={styles.num}>{i === 0 ? "" : formatRatio(long.rows[i].ofPrev)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHead}><h2>Code screen</h2><span className={styles.muted}>visits, not attempts</span></div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr><th>Event</th><th className={styles.num}>{short.days} d</th><th className={styles.num}>{long.days} d</th></tr>
            </thead>
            <tbody>
              <tr><td className={styles.cellKey}>Asked for another code</td><td className={styles.num}>{formatInt(short.code.resend)}</td><td className={styles.num}>{formatInt(long.code.resend)}</td></tr>
              <tr><td className={styles.cellKey}>Code refused (any reason)</td><td className={styles.num}>{formatInt(short.code.refused)}</td><td className={styles.num}>{formatInt(long.code.refused)}</td></tr>
              {(["wrong", "expired", "too_many", "unknown"] as const).map((reason) => (
                <tr key={reason}><td className={styles.cellKey}>&nbsp;&nbsp;{reason === "too_many" ? "too many tries" : reason}</td><td className={styles.num}>{formatInt(short.code.byReason[reason])}</td><td className={styles.num}>{formatInt(long.code.byReason[reason])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.sub}>Only the reason is recorded, never the code or the address. &ldquo;expired&rdquo; = refused more than an hour after it was sent; the sign-in provider does not tell a typo from an expiry.</p>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHead}><h2>What each step means</h2></div>
        <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6, fontSize: 13 }}>
          {short.rows.map((row) => (STEP_NOTES[row.key] ? <li key={row.key}><strong>{row.label}.</strong> {STEP_NOTES[row.key]}</li> : null))}
        </ul>
      </section>
    </>
  );
}
