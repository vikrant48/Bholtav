import {
  type MyProfile,
  profileGet,
  profileUpdate,
  type UpdateProfileRequest,
} from '@bholtav/api-client';
import type { SupportedLanguage } from '@bholtav/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api-error';
import { useServices } from '@/lib/services';

export const myProfileQueryKey = ['me', 'profile'] as const;

/** The signed-in user's profile; `null` when it has not been set up yet (404). */
export function useMyProfile() {
  const { manager } = useServices();
  return useQuery({
    queryKey: myProfileQueryKey,
    queryFn: async (): Promise<MyProfile | null> => {
      const { data, error, response } = await profileGet({ client: manager.client });
      if (data !== undefined) return data;
      if (response?.status === 404) return null;
      throw new ApiRequestError(error, response?.status);
    },
  });
}

/** The PUT body that keeps a profile as it is. */
export function toUpdateRequest(profile: MyProfile): UpdateProfileRequest {
  return {
    displayName: profile.displayName,
    defaultLocation: profile.defaultLocation,
    defaultLocality: profile.defaultLocality,
    preferredLanguage: profile.preferredLanguage,
  };
}

/** PUT /v1/me/profile; on success the cached profile is replaced by the answer. */
export function useSaveProfile() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateProfileRequest): Promise<MyProfile> => {
      const { data, error, response } = await profileUpdate({ client: manager.client, body });
      if (data !== undefined) return data;
      throw new ApiRequestError(error, response?.status);
    },
    onSuccess: (profile) => {
      queryClient.setQueryData(myProfileQueryKey, profile);
    },
  });
}

/**
 * Saves only the preferred language, keeping the rest of the (cached) profile. Does nothing when
 * the profile is not loaded.
 */
export function useSaveLanguagePreference() {
  const queryClient = useQueryClient();
  const save = useSaveProfile();
  return (language: SupportedLanguage) => {
    const profile = queryClient.getQueryData<MyProfile | null>(myProfileQueryKey);
    if (profile === undefined || profile === null || profile.preferredLanguage === language) return;
    save.mutate({ ...toUpdateRequest(profile), preferredLanguage: language });
  };
}
