// What a person sees when a payment page cannot be opened (Stripe down, charges paused, not configured).
// No checkout was shown, so nothing was charged, and the free starter pack on Home does not depend on payments.

/** Body code of the /api/checkout 502 / 503, so the browser can offer the free path next to the message. */
export const CHECKOUT_UNAVAILABLE_CODE = "checkout_unavailable";
export const CHECKOUT_UNAVAILABLE_COPY = "We couldn’t open the payment page, so this attempt did not charge you. Your free starter pack still works.";
export const CHECKOUT_UNAVAILABLE_LINK = "See my free starter pack";

/** True for our own code and for any other server-side failure (a proxy 502 / 504 page has no JSON body). */
export function isCheckoutUnavailable(status: number, code: unknown): boolean {
  return code === CHECKOUT_UNAVAILABLE_CODE || status >= 502;
}
