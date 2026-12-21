import { findCity } from '@bholtav/validation';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { cityParams } from '@/lib/buy/search-state';

/** A website city link (`/city/<slug>`) opens the search around that city. */
export default function CityRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const city = findCity(slug);
  return (
    <Redirect href={{ pathname: '/search', params: city === undefined ? {} : cityParams(city) }} />
  );
}
