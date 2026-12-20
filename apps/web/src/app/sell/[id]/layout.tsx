import { SellListingLayout } from '@/components/sell/SellListingLayout';
import { pageMetadata } from '@/lib/i18n/metadata';

export const generateMetadata = pageMetadata('sell.title', { noindex: true });

/** The wizard of one listing; see SellListingLayout. */
export default function SellListingRouteLayout({ children }: LayoutProps<'/sell/[id]'>) {
  return <SellListingLayout>{children}</SellListingLayout>;
}
