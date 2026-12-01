// On its own so the client form can import it without pulling the server flow into the browser bundle.

/**
 * Name of the hidden decoy input in both email forms. Meaningless on purpose: a name or label that reads like a
 * website, name, email, phone, address or company gets filled by browser autofill and password managers, and a
 * person whose decoy is filled never receives a code. Keep such words out of it.
 */
export const HONEYPOT_FIELD = "ns_blank_q7";
