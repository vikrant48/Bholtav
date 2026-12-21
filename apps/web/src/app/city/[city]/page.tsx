import { findCity } from '@bholtav/validation';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { browseSeo } from '@/lib/server/browse';
import { BrowseRoute } from '@/screens/BrowseRoute';

export async function generateMetadata({ params }: PageProps<'/city/[city]'>): Promise<Metadata> {
  const city = findCity((await params).city);
  if (city === undefined) return {};
  return (await browseSeo({ category: null, city })).metadata;
}

/** `/city/<city slug>`: active listings within the city's radius (CITIES). */
export default async function CityPage({ params, searchParams }: PageProps<'/city/[city]'>) {
  const city = findCity((await params).city);
  if (city === undefined) notFound();
  return <BrowseRoute target={{ category: null, city }} searchParams={await searchParams} />;
}
