import 'server-only';
import { cookies } from 'next/headers';
import { LOCATION_COOKIE, parseLocationCookie, type BuyerLocation } from '@/lib/browse/location';

/** The buyer location saved in the request's cookie (server components only). */
export async function getBuyerLocation(): Promise<BuyerLocation | null> {
  const store = await cookies();
  return parseLocationCookie(store.get(LOCATION_COOKIE)?.value);
}
