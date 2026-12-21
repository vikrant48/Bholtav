import { categoryPath } from '@bholtav/validation';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { browseSeo, loadCategory } from '@/lib/server/browse';
import { BrowseRoute } from '@/screens/BrowseRoute';

export async function generateMetadata({ params }: PageProps<'/c/[slug]'>): Promise<Metadata> {
  const category = await loadCategory((await params).slug);
  if (category === null) return {};
  return (await browseSeo({ category, city: null })).metadata;
}

/** `/c/<category slug>`: active listings of a category and its sub-categories. */
export default async function CategoryPage({ params, searchParams }: PageProps<'/c/[slug]'>) {
  const { slug } = await params;
  const category = await loadCategory(slug);
  if (category === null) notFound();
  // The API also accepts IDs: keep one URL per category.
  if (category.slug !== slug) permanentRedirect(categoryPath(category.slug));
  return <BrowseRoute target={{ category, city: null }} searchParams={await searchParams} />;
}
