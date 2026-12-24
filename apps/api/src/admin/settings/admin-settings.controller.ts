import { Body, Controller, Get, Header, Put, SerializeOptions } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminSettings,
  adminSettingsSchema,
  apiErrorResponseSchema,
  updateMarketplaceSettingsSchema,
  updateModerationSettingsSchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { CurrentAuth, RequestInfo, Roles } from '../../auth/decorators.js';
import { NO_STORE } from '../admin.constants.js';
import { AdminSettingsService } from './admin-settings.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };

/** Marketplace and moderation settings (admins only, Step 20). Every save is audit-logged. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/settings')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Admin panel sessions of admins only.', ...errorDoc })
export class AdminSettingsController {
  constructor(private readonly settings: AdminSettingsService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminSettingsSchema })
  @ApiOperation({ summary: 'The marketplace and moderation settings' })
  @ApiOkResponse({ description: 'The settings.', standardSchema: adminSettingsSchema })
  get(): Promise<AdminSettings> {
    return this.settings.get();
  }

  @Put('marketplace')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminSettingsSchema })
  @ApiOperation({
    summary: 'Save the marketplace settings (every value)',
    description:
      'Bargaining, Secure Pay fee and timers, review window, listing and alert timings. New ' +
      'values apply to new offers, orders and listings; the apps see them within a minute.',
  })
  @ApiOkResponse({ description: 'The saved settings.', standardSchema: adminSettingsSchema })
  @ApiBadRequestResponse({ description: 'A value out of range.', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  updateMarketplace(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: updateMarketplaceSettingsSchema })
    body: z.output<typeof updateMarketplaceSettingsSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<AdminSettings> {
    return this.settings.updateMarketplace(auth, body, meta);
  }

  @Put('moderation')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminSettingsSchema })
  @ApiOperation({
    summary: 'Save the moderation settings (every value)',
    description: 'New-account limits, report threshold, price and image check thresholds.',
  })
  @ApiOkResponse({ description: 'The saved settings.', standardSchema: adminSettingsSchema })
  @ApiBadRequestResponse({ description: 'A value out of range.', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  updateModeration(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: updateModerationSettingsSchema })
    body: z.output<typeof updateModerationSettingsSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<AdminSettings> {
    return this.settings.updateModeration(auth, body, meta);
  }
}
