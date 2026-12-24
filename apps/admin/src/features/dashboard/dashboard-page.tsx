'use client';

import { adminStatsOverview } from '@bholtav/api-client';
import {
  ADMIN_COUNTS_REFRESH_MS,
  ADMIN_STATS_RANGES,
  type AdminStats,
  type AdminStatsRange,
} from '@bholtav/validation';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorBanner, Loading, NoAccess, PageHeader } from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatCount, formatDateTime, formatPaise } from '@/lib/format';
import { BarChart } from './bar-chart';

function Stat({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="card stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {href === undefined ? value : <Link href={href}>{value}</Link>}
      </span>
    </div>
  );
}

/** Basis points → "42.5%". */
export function formatBps(bps: number): string {
  return `${(bps / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
}

function Overview({ stats }: { stats: AdminStats }) {
  const series = (pick: (day: AdminStats['daily'][number]) => number) =>
    stats.daily.map((day) => ({ date: day.date, value: pick(day) }));
  return (
    <div className="stack">
      <h2>Needs attention</h2>
      <div className="grid-3">
        <Stat
          label="Open moderation cases"
          value={formatCount(stats.moderation.openCases)}
          href="/moderation"
        />
        <Stat
          label="Open reports"
          value={formatCount(stats.moderation.openReports)}
          href="/reports"
        />
        <Stat
          label="Open disputes"
          value={formatCount(stats.moderation.openTickets)}
          href="/disputes"
        />
        <Stat
          label="Median hours to resolve a case"
          value={
            stats.moderation.medianHoursToResolve === null
              ? '–'
              : stats.moderation.medianHoursToResolve.toFixed(1)
          }
        />
      </div>
      <h2>In this period</h2>
      <div className="grid-3">
        <Stat label="New users" value={formatCount(stats.users.new)} />
        <Stat label="Total users" value={formatCount(stats.users.total)} />
        <Stat label="Listings published" value={formatCount(stats.listings.published)} />
        <Stat label="Active listings now" value={formatCount(stats.listings.active)} />
        <Stat label="Pending review now" value={formatCount(stats.listings.pendingReview)} />
        <Stat label="Orders created" value={formatCount(stats.orders.created)} />
        <Stat label="Orders completed" value={formatCount(stats.orders.completed)} />
        <Stat label="GMV (completed)" value={formatPaise(stats.orders.gmvPaise)} />
        <Stat label="Secure Pay share" value={formatBps(stats.orders.securePayShareBps)} />
        <Stat label="Negotiations started" value={formatCount(stats.negotiations.started)} />
        <Stat label="Negotiations accepted" value={formatCount(stats.negotiations.accepted)} />
      </div>
      <h2>Per day</h2>
      <div className="grid-2">
        <BarChart title="New users" data={series((day) => day.newUsers)} />
        <BarChart title="Listings published" data={series((day) => day.listingsPublished)} />
        <BarChart title="Orders created" data={series((day) => day.ordersCreated)} />
        <BarChart title="Orders completed" data={series((day) => day.ordersCompleted)} />
        <BarChart title="GMV" data={series((day) => day.gmvPaise)} format={formatPaise} />
        <BarChart title="Negotiations started" data={series((day) => day.negotiationsStarted)} />
      </div>
      <p className="muted">
        Updated {formatDateTime(stats.generatedAt)} (figures are cached for up to 5 minutes; days in
        UTC).
      </p>
    </div>
  );
}

export function DashboardPage() {
  const allowed = useCan('dashboard');
  const [range, setRange] = useState<AdminStatsRange>('30d');
  const query = useQuery({
    queryKey: ['admin', 'stats', range],
    queryFn: async (): Promise<AdminStats> =>
      unwrap(await adminStatsOverview({ client: adminClient, query: { range } })),
    enabled: allowed,
    refetchInterval: ADMIN_COUNTS_REFRESH_MS,
  });

  if (!allowed) return <NoAccess />;
  return (
    <div className="stack">
      <PageHeader
        title="Dashboard"
        description="Marketplace activity and open moderation work."
        actions={
          <div className="tabs" role="group" aria-label="Period">
            {ADMIN_STATS_RANGES.map((value) => (
              <button
                key={value}
                type="button"
                className="tab"
                aria-pressed={value === range}
                onClick={() => {
                  setRange(value);
                }}
              >
                {value.replace('d', ' days')}
              </button>
            ))}
          </div>
        }
      />
      <ErrorBanner error={query.error} />
      {query.data === undefined ? (
        query.isPending ? (
          <Loading />
        ) : null
      ) : (
        <Overview stats={query.data} />
      )}
    </div>
  );
}
