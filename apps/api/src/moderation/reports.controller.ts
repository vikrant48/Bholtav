import { Body, Controller, Header, HttpCode, Post, SerializeOptions } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  createReportSchema,
  type ReportCreated,
  reportCreatedSchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { NO_STORE } from './moderation.constants.js';
import { ReportsService } from './reports.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };

/** Reports (Step 19): any signed-in user can report a listing or another user. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: reportCreatedSchema })
  @ApiOperation({
    summary: 'Report a listing or a user',
    description:
      'Exactly one target: `listingId` with `targetType: listing`, or `userId` with ' +
      '`targetType: user`, and a reason that fits it. The details are read by moderators only. ' +
      'One open report per target; at most 20 reports per day. A listing reported by several ' +
      'different accounts is hidden until a moderator has looked at it. Nobody is told who ' +
      'reported them.',
  })
  @ApiCreatedResponse({ description: 'The report.', standardSchema: reportCreatedSchema })
  @ApiBadRequestResponse({
    description: 'Invalid body, or yourself / your own listing (`report.cannot_report_self`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse({
    description: 'No such listing or user (`report.not_found`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description: 'You already reported it and it is not resolved yet (`report.already_reported`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createReportSchema }) body: z.output<typeof createReportSchema>,
  ): Promise<ReportCreated> {
    return this.reports.create(auth.userId, body);
  }
}
