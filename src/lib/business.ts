// The registered business identity shown on /contact and in the site footer. Payment processors
// check both against the account, so use the registered values exactly. The values live in the
// deployment's environment, not in this public repository:
//   BUSINESS_LEGAL_NAME  the registered legal name, e.g. "Example Co"
//   BUSINESS_ADDRESS     the address lines separated by "|", e.g. "1 Example Street|Sampletown, CA 90000|USA"
// While either is empty nothing is rendered: never fill in a placeholder.
export type BusinessIdentity = { legalName: string; addressLines: string[] };

type Env = Record<string, string | undefined>;

export function businessFromEnv(env: Env = process.env): BusinessIdentity {
  return {
    legalName: env.BUSINESS_LEGAL_NAME ?? "",
    addressLines: (env.BUSINESS_ADDRESS ?? "").split("|")
  };
}

export function businessIdentity(value: BusinessIdentity = businessFromEnv()): BusinessIdentity | null {
  const legalName = value.legalName.trim();
  const addressLines = value.addressLines.map((line) => line.trim()).filter(Boolean);
  return legalName && addressLines.length ? { legalName, addressLines } : null;
}
