'use client';

import { isSellStep } from '@bholtav/validation';
import { useParams, useSelectedLayoutSegment } from 'next/navigation';
import type { ReactNode } from 'react';
import { SellWizard } from './SellWizard';

/**
 * `/sell/[id]` and `/sell/[id]/[step]`: the wizard lives in the layout, so moving between steps
 * keeps its state (auto-save, uploads in progress). Other pages under the listing (`published`)
 * and unknown steps (the page answers 404) render their own content.
 */
export function SellListingLayout({ children }: { children: ReactNode }) {
  const params = useParams<{ id: string }>();
  const segment = useSelectedLayoutSegment();
  const step = isSellStep(segment) ? segment : null;
  if (segment !== null && step === null) return <>{children}</>;
  return (
    <>
      {children}
      <SellWizard listingId={params.id} step={step} />
    </>
  );
}
