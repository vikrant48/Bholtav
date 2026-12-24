import { z } from 'zod';
import { ValidationMessage } from './messages.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';

/*
 * Blocking users (Step 19, brief §2 "report/block users").
 *
 * A block works both ways for contact: the blocked user cannot chat, make offers or order on the
 * blocker's listings, and the blocker cannot contact them either. The blocker no longer sees the
 * blocked user's listings in search and feeds. The blocked user is never told who blocked them:
 * every refused action answers the generic `user.blocked` ("You can't contact this user").
 */

/** Most users one account may block. */
export const MAX_BLOCKED_USERS = 500;

/** Error codes of the block endpoints. Clients translate them. */
export const BlockErrorCode = {
  /** Users cannot block themselves. */
  CannotBlockSelf: 'block.cannot_block_self',
  /** The caller has blocked MAX_BLOCKED_USERS users already. */
  LimitReached: 'block.limit_reached',
  /** No such user. */
  NotFound: 'block.not_found',
} as const;
export type BlockErrorCode = (typeof BlockErrorCode)[keyof typeof BlockErrorCode];

/**
 * The generic code of every action refused because of a block in either direction (chat, offers,
 * orders): "You can't contact this user". Never says who blocked whom.
 */
export const UserBlockedCode = 'user.blocked';
export type UserBlockedCode = typeof UserBlockedCode;

/** POST /v1/blocks. */
export const blockUserSchema = z
  .strictObject(
    { userId: z.uuid({ error: ValidationMessage.Invalid }) },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'BlockUserRequest' });
export type BlockUserRequest = z.output<typeof blockUserSchema>;

/** One user the caller blocked (public profile fields only). */
export const blockedUserSchema = z
  .object({
    id: z.uuid(),
    /** Null when the account was deleted. */
    displayName: z.string().nullable(),
    avatarUrl: z.url().nullable(),
    blockedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'BlockedUser' });
export type BlockedUser = z.output<typeof blockedUserSchema>;

/** GET /v1/me/blocks query. */
export const blockedUsersQuerySchema = paginationQuerySchema;
export type BlockedUsersQuery = z.output<typeof blockedUsersQuerySchema>;

/** GET /v1/me/blocks: newest block first. */
export const blockedUsersPageSchema = cursorPageSchema(blockedUserSchema).meta({
  id: 'BlockedUsersPage',
});
export type BlockedUsersPage = z.output<typeof blockedUsersPageSchema>;

/**
 * GET /v1/blocks/{userId}: whether the caller blocked this user (the public profile's
 * Block / Unblock button). Only the caller's own block is reported, never one by the other user.
 */
export const blockStatusSchema = z.object({ blocked: z.boolean() }).meta({ id: 'BlockStatus' });
export type BlockStatus = z.output<typeof blockStatusSchema>;
