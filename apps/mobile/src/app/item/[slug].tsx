import * as Crypto from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { env } from '@/lib/env';
import { openChat, openOrder, openProfile } from '@/lib/navigation';
import { ProductScreen } from '@/screens/product-screen';

/**
 * Product page: `/item/<title-slug>-<id>` (the website's path, so shared links open here through
 * the `bhavbol://` scheme) or `/item/<id>`.
 * TODO(Step 24): universal links / Android App Links for the website domain (associated domains,
 * assetlinks.json), so https links open the app directly.
 */
export default function ProductRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return (
    <ProductScreen
      segment={slug}
      siteUrl={env.EXPO_PUBLIC_SITE_URL}
      onBack={() => {
        if (router.canGoBack()) router.back();
        else router.replace('/');
      }}
      onManageListing={() => {
        router.push('/my-listings');
      }}
      onSignIn={() => {
        router.push('/login');
      }}
      onOpenChat={openChat}
      onOpenOrder={openOrder}
      onOpenProfile={openProfile}
      newKey={Crypto.randomUUID}
    />
  );
}
