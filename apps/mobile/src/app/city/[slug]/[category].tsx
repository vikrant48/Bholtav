import { findCity } from '@bholtav/validation';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { cityParams } from '@/lib/buy/search-state';

/** A website city + category link (`/city/<slug>/<category>`) opens that search. */
export default function CityCategoryRoute() {
  const { slug, category } = useLocalSearchParams<{ slug: string; category: string }>();
  const city = findCity(slug);
  return (
    <Redirect
      href={{
        pathname: '/search',
        params: { ...(city === undefined ? {} : cityParams(city)), category },
      }}
    />
  );
}
