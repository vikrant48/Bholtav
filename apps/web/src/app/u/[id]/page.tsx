import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getRequestLanguage, getServerTranslator } from '@/lib/i18n/server';
import { getPublicProfile, getUserReviews } from '@/lib/server/api';
import { PublicProfileScreen } from '@/screens/PublicProfileScreen';

const userIdSchema = z.uuid();

/** The profile behind `/u/<id>` (null: not a user ID, or unknown, deleted or suspended). */
async function loadProfile(segment: string) {
  const parsed = userIdSchema.safeParse(segment);
  if (!parsed.success) return null;
  return getPublicProfile(parsed.data);
}

// Profiles are not indexed for now (Step 18 decision): they are reached from seller cards.
export async function generateMetadata({ params }: PageProps<'/u/[id]'>): Promise<Metadata> {
  const { id } = await params;
  const [profile, t] = await Promise.all([loadProfile(id), getServerTranslator()]);
  return {
    title: profile === null ? t('profile.public.title') : profile.displayName,
    ...(profile === null
      ? {}
      : { description: t('profile.public.meta_description', { name: profile.displayName }) }),
    robots: { index: false, follow: true },
  };
}

/**
 * `/u/<user id>`: a user's public profile, server-rendered (Trust Score, badges, stats, reviews).
 * Open to everyone, signed in or not. Never shows a phone number, email address or location.
 */
export default async function PublicProfilePage({ params }: PageProps<'/u/[id]'>) {
  const profile = await loadProfile((await params).id);
  if (profile === null) notFound();
  const [t, { language }, reviews] = await Promise.all([
    getServerTranslator(),
    getRequestLanguage(),
    getUserReviews(profile.id).catch(() => null),
  ]);
  return <PublicProfileScreen profile={profile} reviews={reviews} t={t} language={language} />;
}
