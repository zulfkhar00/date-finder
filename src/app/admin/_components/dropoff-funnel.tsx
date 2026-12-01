import { ANSWER_STEPS, PAY_SCREEN_STEP, type StepKey } from "@/lib/onboarding-funnel";
import type { Totals } from "@/lib/traffic-report";
import { formatInt, percent } from "../_lib/format";
import styles from "../admin.module.css";

type FunnelKey = keyof Totals | StepKey;

const STEPS: { key: FunnelKey; label: string }[] = [
  { key: "visitors", label: "Visited" },
  { key: "getStarted", label: "Clicked Get started" },
  { key: "opened", label: "Opened onboarding" },
  ...ANSWER_STEPS,
  { key: "done", label: "Finished answers" },
  PAY_SCREEN_STEP,
  { key: "checkouts", label: "Opened checkout" },
  { key: "paid", label: "Paid" }
];

/** Step-by-step drop-off. Bar = share of visitors; the line under it = how many survived from the step before. */
export function DropoffFunnel({ totals, screens }: { totals: Totals; screens: Record<StepKey, number> }) {
  const counts: Record<FunnelKey, number> = { ...totals, ...screens };
  const base = counts.visitors;
  return (
    <ol className={styles.funnelList}>
      {STEPS.map(({ key, label }, i) => {
        const value = counts[key];
        const prev = i === 0 ? null : counts[STEPS[i - 1].key];
        const width = base > 0 ? Math.min(100, (value / base) * 100) : 0;
        return (
          <li key={key} className={styles.funnelStep}>
            <div className={styles.funnelHead}>
              <span className={styles.funnelLabel}>{label}</span>
              <span className={styles.funnelValue}>{formatInt(value)} <span className={styles.muted}>{i === 0 ? "" : `${percent(value, base)} of visitors`}</span></span>
            </div>
            <div className={styles.funnelTrack}><div className={styles.funnelBar} style={{ width: `${Math.max(width, value > 0 ? 1.5 : 0)}%` }} /></div>
            {prev !== null ? (
              <div className={styles.funnelDrop}>{prev > 0 ? `${percent(value, prev)} of the step before${value > prev ? " (includes visits not linked to the step before)" : ""}` : "—"}</div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
