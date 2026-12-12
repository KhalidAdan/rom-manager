/**
 * Who an outside provider says someone is. It proves that and nothing more:
 * what they may do here, and what is theirs, is this app's own business.
 */
export type Identity = {
  provider: string;
  /** The provider's own id for them. Never changes, so it's the one to key on. */
  subject: string;
  /** What they sign in as. They may change it, so it is never a key. */
  username: string;
  displayName: string;
  email: string | null;
};

/** A sign-in that didn't happen, in words to show the person. */
export class SignInRefused extends Error {}
