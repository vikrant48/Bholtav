'use client';

import type { ChatRole, MarketplaceSettings, NegotiationView } from '@bholtav/validation';
import { createContext, useContext } from 'react';

/** What an offer card in a chat needs from its screen to act (Step 15). */
export interface OfferCardContextValue {
  /** The viewer's side of the conversation. */
  role: ChatRole;
  /** The listing's current asking price (null when unavailable). */
  askingPaise: number | null;
  /** Contact details may be shared (a deal was accepted). */
  dealAccepted: boolean;
  settings: MarketplaceSettings | null;
  /** An action answered with the negotiation's new state. */
  onNegotiation: (negotiation: NegotiationView) => void;
  /** An action failed: reload the negotiation (its state may have changed meanwhile). */
  onStale: (negotiationId: string) => void;
}

export const OfferCardContext = createContext<OfferCardContextValue | null>(null);

/** Null outside a chat screen: cards are then shown without buttons. */
export function useOfferCardContext(): OfferCardContextValue | null {
  return useContext(OfferCardContext);
}
