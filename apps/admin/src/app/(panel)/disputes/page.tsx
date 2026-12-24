import type { Metadata } from 'next';
import { DisputesList } from '@/features/disputes/disputes-list';

export const metadata: Metadata = { title: 'Disputes' };

export default function DisputesPage() {
  return <DisputesList />;
}
