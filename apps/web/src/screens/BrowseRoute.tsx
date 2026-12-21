import { JsonLd } from '@/components/JsonLd';
import type { RawSearchParams } from '@/lib/browse/search-url';
import { browsePath, browseSeo, loadBrowse, type BrowseTarget } from '@/lib/server/browse';
import { BrowseScreen } from './BrowseScreen';

/** Server part of a category / city page: data, breadcrumb structured data, then the screen. */
export async function BrowseRoute({
  target,
  searchParams,
}: {
  target: BrowseTarget;
  searchParams: RawSearchParams;
}) {
  const [data, seo] = await Promise.all([loadBrowse(target, searchParams), browseSeo(target)]);
  return (
    <>
      <JsonLd data={seo.breadcrumb} />
      <BrowseScreen
        category={target.category}
        city={target.city}
        basePath={browsePath(target)}
        initialState={data.state}
        initialView={data.view}
        locked={data.locked}
        lockedParams={data.lockedParams}
        initialPage={data.page}
        categories={data.categories}
        buyerLocation={data.buyerLocation}
      />
    </>
  );
}
