import type { Metadata } from 'next';
import { filtersFromSearchParams } from '@/features/audit-log/audit-filters';
import { AuditLogPage } from '@/features/audit-log/audit-log-page';

export const metadata: Metadata = { title: 'Audit log' };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <AuditLogPage initialFilters={filtersFromSearchParams(await searchParams)} />;
}
