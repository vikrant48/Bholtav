import { Controller, Get, Header, Query, SerializeOptions } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminStats,
  adminStatsQuerySchema,
  adminStatsSchema,
  apiErrorResponseSchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import { Roles } from '../../auth/decorators.js';
import { NO_STORE } from '../admin.constants.js';
import { AdminStatsService } from './admin-stats.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };

/** The dashboard (moderators and admins, Step 20). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('moderator', 'admin')
@Controller('admin/stats')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Admin panel sessions of staff only.', ...errorDoc })
export class AdminStatsController {
  constructor(private readonly stats: AdminStatsService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminStatsSchema })
  @ApiOperation({
    summary: 'Dashboard: users, listings, orders, negotiations, moderation (7, 30 or 90 days)',
    description:
      'Totals for the range, the open moderation work and a daily series (UTC). Cached for up ' +
      'to 5 minutes.',
  })
  @ApiOkResponse({ description: 'The numbers.', standardSchema: adminStatsSchema })
  @ApiBadRequestResponse({ description: 'Invalid range.', ...errorDoc })
  overview(
    @Query({ schema: adminStatsQuerySchema }) query: z.output<typeof adminStatsQuerySchema>,
  ): Promise<AdminStats> {
    return this.stats.overview(query.range);
  }
}
