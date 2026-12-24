import type { Metadata } from 'next';
import { CaseDetail } from '@/features/moderation/case-detail';

export const metadata: Metadata = { title: 'Moderation case' };

export default function Page() {
  return <CaseDetail />;
}
