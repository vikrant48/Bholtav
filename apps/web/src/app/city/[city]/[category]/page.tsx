import { cityPath, findCity } from '@bholtav/validation';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { browseSeo, loadCategory } from '@/lib/server/browse';
import { BrowseRoute } from '@/screens/BrowseRoute';

async function load(params: PageProps<'/city/[city]/[category]'>['params']) {
  const { city: citySlug, category: categorySlug } = await params;
  const city = findCity(citySlug);
  const category = city === undefined ? null : await loadCategory(categorySlug);
  return { city, category, categorySlug };
}

export async function generateMetadata({
  params,
}: PageProps<'/city/[city]/[category]'>): Promise<Metadata> {
  const { city, category } = await load(params);
  if (city === undefined || category === null) return {};
  return (await browseSeo({ category, city })).metadata;
}

/** `/city/<city slug>/<category slug>`: a category's active listings within a city's radius. */
export default async function CityCategoryPage({
  params,
  searchParams,
}: PageProps<'/city/[city]/[category]'>) {
  const { city, category, categorySlug } = await load(params);
  if (city === undefined || category === null) notFound();
  if (category.slug !== categorySlug) permanentRedirect(cityPath(city.slug, category.slug));
  return <BrowseRoute target={{ category, city }} searchParams={await searchParams} />;
}
