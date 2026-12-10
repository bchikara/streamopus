/**
 * Owner to add: real testimonials only, each with the person's written
 * permission to show their name and words. No invented quotes, logos, user
 * counts or ratings. While this list is empty the landing shows no proof
 * section at all (LandingPromises.tsx, Proof).
 */
export interface ProofQuote {
  quote: string;
  name: string;
  /** What they make, e.g. "Host, a weekly design podcast". */
  role: string;
}

export const PROOF: readonly ProofQuote[] = [];
