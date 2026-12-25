// What a person sees when a payment page cannot be opened or will not load (Stripe down, charges paused, not
// configured). The free starter pack on Home does not depend on payments.

/** Body code of the /api/checkout 502 / 503, so the browser can offer the free path next to the message. */
export const CHECKOUT_UNAVAILABLE_CODE = "checkout_unavailable";
export const CHECKOUT_UNAVAILABLE_COPY = "We couldn’t open the payment page, so this attempt did not charge you. If you paid earlier, don’t pay again. Your free starter pack still works.";
/** The session exists but its payment form did not load in the browser. */
export const CHECKOUT_LOAD_FAILED_COPY = "Secure payment couldn’t load. If you paid earlier, don’t pay again. Your free starter pack still works.";
export const CHECKOUT_UNAVAILABLE_LINK = "See my free starter pack";
export const CHECKOUT_FRESH_LINK = "Payment page didn’t load? Open a new one";
export const FREE_PACK_HREF = "/home#starter-pack";

/** True for our own code and for any other server-side failure (a proxy 502 / 504 page has no JSON body). */
export function isCheckoutUnavailable(status: number, code: unknown): boolean {
  return code === CHECKOUT_UNAVAILABLE_CODE || status >= 502;
}
