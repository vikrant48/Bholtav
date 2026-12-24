import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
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
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  setStaffRoleSchema,
  type StaffList,
  staffListSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { CurrentAuth, RequestInfo, Roles } from '../../auth/decorators.js';
import { NO_STORE } from '../admin.constants.js';
import { AdminStaffService } from './admin-staff.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const idSchema = z.uuid();
const noContentSchema = z.undefined();

/** Moderators and admins (admins only, Step 20). The first admin comes from `pnpm admin:create`. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/staff')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Admin panel sessions of admins only.', ...errorDoc })
export class AdminStaffController {
  constructor(private readonly staff: AdminStaffService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: staffListSchema })
  @ApiOperation({ summary: 'Every moderator and admin, with their 2FA state' })
  @ApiOkResponse({ description: 'The staff.', standardSchema: staffListSchema })
  list(): Promise<StaffList> {
    return this.staff.list();
  }

  @Put(':userId/role')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Set a user’s role: user, moderator or admin',
    description:
      'Promotes an existing account or demotes a staff member (not yourself, never the last ' +
      'admin). A demotion ends their admin panel sessions; back to `user` also removes their 2FA.',
  })
  @ApiNoContentResponse({ description: 'Changed.' })
  @ApiBadRequestResponse({ description: 'Invalid role.', ...errorDoc })
  @ApiNotFoundResponse({ description: 'No such user (`user.not_found`).', ...errorDoc })
  @ApiConflictResponse({
    description:
      'Your own role (`admin.cannot_change_own_role`), the last admin (`admin.last_admin`), or ' +
      'an account that is not active (`admin.invalid_user_state`).',
    ...errorDoc,
  })
  async setRole(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', { schema: idSchema }) userId: string,
    @Body({ schema: setStaffRoleSchema }) body: z.output<typeof setStaffRoleSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.staff.setRole(auth, userId.toLowerCase(), body.role, meta);
  }

  @Post(':userId/mfa/reset')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Reset a staff member’s 2FA (lost phone)',
    description:
      'Their authenticator and recovery codes are removed and their admin panel sessions end; ' +
      'they set 2FA up again at their next sign-in. Not your own.',
  })
  @ApiNoContentResponse({ description: 'Reset.' })
  @ApiNotFoundResponse({ description: 'No such staff member (`user.not_found`).', ...errorDoc })
  @ApiConflictResponse({ description: 'Yourself (`admin.cannot_change_own_role`).', ...errorDoc })
  async resetMfa(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', { schema: idSchema }) userId: string,
    @RequestInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.staff.resetMfa(auth, userId.toLowerCase(), meta);
  }
}
