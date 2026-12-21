import { serializeJsonLd } from '@/lib/seo/json-ld';

/** Structured data for search engines. The JSON is escaped so it cannot end the script element. */
export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      // Escaped by serializeJsonLd (no `<`, `>` or `&` left in the text).
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
