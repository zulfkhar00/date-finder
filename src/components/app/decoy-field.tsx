import { HONEYPOT_FIELD } from "@/lib/app/decoy-field-name";

/**
 * The hidden decoy input of both email forms. People never see or reach it; form-filling bots fill every input.
 * The data-* attributes ask 1Password, LastPass, Bitwarden and Dashlane to leave it alone.
 */
export function DecoyField() {
  return (
    <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
      <label>
        Leave this blank
        <input type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" data-1p-ignore data-lpignore="true" data-bwignore="true" data-form-type="other" />
      </label>
    </div>
  );
}
