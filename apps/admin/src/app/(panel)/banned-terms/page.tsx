import type { Metadata } from 'next';
import { BannedTermsPage } from '@/features/banned-terms/banned-terms-page';

export const metadata: Metadata = { title: 'Banned terms' };

export default function Page() {
  return <BannedTermsPage />;
}
