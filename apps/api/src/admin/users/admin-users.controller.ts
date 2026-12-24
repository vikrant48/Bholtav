import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminUserDetail,
  adminUserDetailSchema,
  type AdminUsersPage,
  adminUsersPageSchema,
  adminUsersQuerySchema,
  apiErrorResponseSchema,
  banUserSchema,
  suspendUserSchema,
  unbanUserSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { CurrentAuth, RequestInfo, Roles } from '../../auth/decorators.js';
import { AdminModerationService } from '../../moderation/admin-moderation.service.js';
import { NO_STORE } from '../admin.constants.js';
import { AdminUsersService } from './admin-users.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const idSchema = z.uuid();
const noContentSchema = z.undefined();

/**
 * Users in the admin panel (Steps 19/20): search, the user page, suspensions (moderators and
 * admins) and bans (admins only). Staff cannot be suspended or banned until demoted
 * (`admin.staff_protected`). Every action is audit-logged.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('moderator', 'admin')
@Controller('admin/users')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({
  description:
    'Not an admin panel session (`admin.session_required`), or not allowed for your role.',
  ...errorDoc,
})
export class AdminUsersController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly moderation: AdminModerationService,
  ) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminUsersPageSchema })
  @ApiOperation({
    summary: 'Search users, newest first',
    description:
      '`q`: a user ID, an email (or its beginning), a phone number (with `+`, or its last 4+ ' +
      'digits) or the beginning of a display name. Phone numbers are masked.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: adminUsersPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid filter, cursor or limit.', ...errorDoc })
  search(
    @Query({ schema: adminUsersQuerySchema }) query: z.output<typeof adminUsersQuerySchema>,
  ): Promise<AdminUsersPage> {
    return this.users.search(query);
  }

  @Get(':id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminUserDetailSchema })
  @ApiOperation({
    summary: 'A user: status, role, verifications, trust, counts and recent audit entries',
  })
  @ApiOkResponse({ description: 'The user.', standardSchema: adminUserDetailSchema })
  @ApiNotFoundResponse({ description: 'No such user (`user.not_found`).', ...errorDoc })
  get(@Param('id', { schema: idSchema }) id: string): Promise<AdminUserDetail> {
    return this.users.get(id.toLowerCase());
  }

  @Post(':id/suspend')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Suspend an account, until a date (at most 365 days) or until lifted',
    description:
      'Every session ends at once; their listings leave search and public pages; their open ' +
      'user-report case is resolved `suspended`. Sign-in answers `auth.account_suspended` with ' +
      '`until`; the suspension ends by itself then. Suspending again changes the end and the ' +
      'reason. `reason` is internal.',
  })
  @ApiNoContentResponse({ description: 'Suspended.' })
  @ApiBadRequestResponse({ description: 'Invalid body or `until`.', ...errorDoc })
  @ApiNotFoundResponse({ description: 'No such user (`user.not_found`).', ...errorDoc })
  @ApiConflictResponse({
    description:
      'Yourself (`moderation.action_not_allowed`), or banned (`admin.invalid_user_state`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async suspend(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: suspendUserSchema }) body: z.output<typeof suspendUserSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.moderation.suspend(
      auth,
      id.toLowerCase(),
      { reason: body.reason, until: body.until === undefined ? null : new Date(body.until) },
      meta,
    );
  }

  @Post(':id/unsuspend')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({ summary: 'Lift a suspension (nothing happens for an active account)' })
  @ApiNoContentResponse({ description: 'Active again.' })
  @ApiNotFoundResponse({ description: 'No such user (`user.not_found`).', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async unsuspend(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @RequestInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.moderation.unsuspend(auth, id.toLowerCase(), meta);
  }

  @Post(':id/ban')
  @Roles('admin')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Ban an account for good (admins only)',
    description:
      'Every session ends; their live listings are removed (reservations cancelled), listings ' +
      'reserved for them go back on sale, their open user-report case is resolved `banned`. ' +
      'Sign-in answers `auth.account_banned`. Banning again changes nothing.',
  })
  @ApiNoContentResponse({ description: 'Banned.' })
  @ApiBadRequestResponse({ description: 'Invalid body.', ...errorDoc })
  @ApiNotFoundResponse({ description: 'No such user (`user.not_found`).', ...errorDoc })
  @ApiConflictResponse({
    description:
      'An open order as buyer or seller (`admin.user_has_open_orders`: resolve it first), or ' +
      'yourself (`moderation.action_not_allowed`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async ban(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: banUserSchema }) body: z.output<typeof banUserSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.users.ban(auth, id.toLowerCase(), body.reason, meta);
  }

  @Post(':id/unban')
  @Roles('admin')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Lift a ban (admins only); removed listings stay removed',
  })
  @ApiNoContentResponse({ description: 'Active again.' })
  @ApiBadRequestResponse({ description: 'Invalid body.', ...errorDoc })
  @ApiNotFoundResponse({ description: 'No such user (`user.not_found`).', ...errorDoc })
  @ApiConflictResponse({ description: 'Not banned (`admin.invalid_user_state`).', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async unban(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: unbanUserSchema }) body: z.output<typeof unbanUserSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.users.unban(auth, id.toLowerCase(), body.reason, meta);
  }
}
