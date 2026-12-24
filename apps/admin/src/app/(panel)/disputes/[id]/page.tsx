import type { Metadata } from 'next';
import { TicketDetail } from '@/features/disputes/ticket-detail';

export const metadata: Metadata = { title: 'Dispute' };

export default async function DisputePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TicketDetail id={id} />;
}
