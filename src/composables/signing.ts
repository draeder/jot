/**
 * What a storage room is given to write as someone: their P-256 and post-quantum signing keys (PigeonIdP spec
 * §11.1), so that what they write is in their list and can be proven. Nothing else of the pair.
 */
export interface SigningKeys { pub: string; priv: string; qpub?: string; qpriv?: string }
export const signingOf = (k: SigningKeys): SigningKeys =>
  ({ pub: k.pub, priv: k.priv, ...(k.qpub && k.qpriv ? { qpub: k.qpub, qpriv: k.qpriv } : {}) })
