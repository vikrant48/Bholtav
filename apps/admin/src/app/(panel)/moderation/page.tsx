import type { Metadata } from 'next';
import { CasesPageView } from '@/features/moderation/cases-page';

export const metadata: Metadata = { title: 'Moderation queue' };

export default function Page() {
  return <CasesPageView />;
}
