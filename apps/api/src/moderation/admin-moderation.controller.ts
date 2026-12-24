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
  apiErrorResponseSchema,
  type CasesPage,
  casesPageSchema,
  casesQuerySchema,
  hideReviewSchema,
  type ModerationCase,
  moderationCaseSchema,
  resolveCaseSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CurrentAuth, RequestInfo, Roles } from '../auth/decorators.js';
import { AdminModerationService } from './admin-moderation.service.js';
import { NO_STORE } from './moderation.constants.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const idSchema = z.uuid();
const noContentSchema = z.undefined();

/**
 * The moderator queue (Step 19 API; admin panel UI in Step 20; admin panel session required,
 * AdminSessionGuard): automatic-review holds,
 * reported listings and reported users. Moderators see internal reasons and reports, never the
 * hidden minimum price, exact location or contact details. Every action is audit-logged.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('moderator', 'admin')
@Controller('admin/moderation/cases')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Moderators and admins only.', ...errorDoc })
export class AdminModerationController {
  constructor(private readonly moderation: AdminModerationService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: casesPageSchema })
  @ApiOperation({
    summary: 'Moderation cases: open ones oldest first (default), resolved ones newest first',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: casesPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid filter, cursor or limit.', ...errorDoc })
  listCases(
    @Query({ schema: casesQuerySchema }) query: z.output<typeof casesQuerySchema>,
  ): Promise<CasesPage> {
    return this.moderation.listCases(query);
  }

  @Get(':id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: moderationCaseSchema })
  @ApiOperation({
    summary: 'One case with its listing or user, the reasons and the reports',
  })
  @ApiOkResponse({ description: 'The case.', standardSchema: moderationCaseSchema })
  @ApiNotFoundResponse({ description: 'No such case (`moderation.case_not_found`).', ...errorDoc })
  getCase(@Param('id', { schema: idSchema }) id: string): Promise<ModerationCase> {
    return this.moderation.getCase(id.toLowerCase());
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: moderationCaseSchema })
  @ApiOperation({
    summary: 'Resolve a case: approve, reject, remove, dismiss or uphold',
    description:
      'Listing cases: `approve` (waiting for review → live), `reject` (the seller sees ' +
      '`sellerReason` and may fix and resubmit), `remove` (taken down for good; a reservation is ' +
      'cancelled; refused while an order is open), and for report cases `dismiss` (reports ' +
      'dismissed; a listing hidden only by reports goes live again) or `uphold` (reports upheld: ' +
      'the seller’s Trust Score drops). User report cases: `dismiss` or `uphold`.',
  })
  @ApiOkResponse({ description: 'The resolved case.', standardSchema: moderationCaseSchema })
  @ApiBadRequestResponse({
    description: 'Invalid body (`reject` and `remove` need `sellerReason`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse({ description: 'No such case (`moderation.case_not_found`).', ...errorDoc })
  @ApiConflictResponse({
    description:
      'Already resolved (`moderation.case_resolved`), or the action does not fit the case or the ' +
      'listing’s state (`moderation.action_not_allowed`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  resolveCase(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: resolveCaseSchema }) body: z.output<typeof resolveCaseSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<ModerationCase> {
    return this.moderation.resolveCase(auth, id.toLowerCase(), body, meta);
  }
}

/** Hiding abusive reviews (Step 19 API; admin panel UI in Step 20). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('moderator', 'admin')
@Controller('admin/reviews')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Moderators and admins only.', ...errorDoc })
export class AdminReviewsController {
  constructor(private readonly moderation: AdminModerationService) {}

  @Post(':id/hide')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Hide an abusive review for good (hiding it again changes nothing)',
    description:
      'Hidden reviews leave the public profile and the Trust Score. `reason` is internal.',
  })
  @ApiNoContentResponse({ description: 'Hidden.' })
  @ApiBadRequestResponse({ description: 'Invalid body.', ...errorDoc })
  @ApiNotFoundResponse({ description: 'No such review (`review.not_found`).', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async hide(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: hideReviewSchema }) body: z.output<typeof hideReviewSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.moderation.hideReview(auth, id.toLowerCase(), body.reason, meta);
  }
}
