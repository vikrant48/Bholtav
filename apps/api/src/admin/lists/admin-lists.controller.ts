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
  type AdminAuditLogsPage,
  adminAuditLogsPageSchema,
  adminAuditLogsQuerySchema,
  type AdminEscrowPage,
  adminEscrowPageSchema,
  type AdminPaymentFailuresPage,
  adminPaymentFailuresPageSchema,
  type AdminPayoutAccountsPage,
  adminPayoutAccountsPageSchema,
  adminPayoutAccountsQuerySchema,
  type AdminReportsPage,
  adminReportsPageSchema,
  adminReportsQuerySchema,
  apiErrorResponseSchema,
  paginationQuerySchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import { Roles } from '../../auth/decorators.js';
import { NO_STORE } from '../admin.constants.js';
import { AdminListsService } from './admin-lists.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const badQueryDoc = { description: 'Invalid filter, cursor or limit.', ...errorDoc };
const unauthorizedDoc = { description: 'Not signed in.', ...errorDoc };

/** Reports, newest first, with the reporter, the target and the moderation case (Step 20). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('moderator', 'admin')
@Controller('admin/reports')
@ApiUnauthorizedResponse(unauthorizedDoc)
@ApiForbiddenResponse({ description: 'Admin panel sessions of staff only.', ...errorDoc })
export class AdminReportsController {
  constructor(private readonly lists: AdminListsService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminReportsPageSchema })
  @ApiOperation({ summary: 'Reports, newest first (optionally of one status or target type)' })
  @ApiOkResponse({ description: 'One page.', standardSchema: adminReportsPageSchema })
  @ApiBadRequestResponse(badQueryDoc)
  list(
    @Query({ schema: adminReportsQuerySchema }) query: z.output<typeof adminReportsQuerySchema>,
  ): Promise<AdminReportsPage> {
    return this.lists.reports(query);
  }
}

/**
 * Payouts (admins only, read-only, Step 20): sellers' payout accounts (masked), Secure Pay orders
 * whose money is held, and failed releases / refunds.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/payouts')
@ApiUnauthorizedResponse(unauthorizedDoc)
@ApiForbiddenResponse({ description: 'Admin panel sessions of admins only.', ...errorDoc })
export class AdminPayoutsController {
  constructor(private readonly lists: AdminListsService) {}

  @Get('accounts')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminPayoutAccountsPageSchema })
  @ApiOperation({
    summary: 'Payout accounts, newest first (last 4 characters of PAN and bank account only)',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: adminPayoutAccountsPageSchema })
  @ApiBadRequestResponse(badQueryDoc)
  listAccounts(
    @Query({ schema: adminPayoutAccountsQuerySchema })
    query: z.output<typeof adminPayoutAccountsQuerySchema>,
  ): Promise<AdminPayoutAccountsPage> {
    return this.lists.payoutAccounts(query);
  }

  @Get('escrow')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminEscrowPageSchema })
  @ApiOperation({
    summary: 'Secure Pay orders with money held, newest payment first, with the release time',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: adminEscrowPageSchema })
  @ApiBadRequestResponse(badQueryDoc)
  listEscrow(
    @Query({ schema: paginationQuerySchema }) query: z.output<typeof paginationQuerySchema>,
  ): Promise<AdminEscrowPage> {
    return this.lists.escrow(query);
  }

  @Get('failures')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminPaymentFailuresPageSchema })
  @ApiOperation({ summary: 'Failed escrow releases and refunds, newest first' })
  @ApiOkResponse({ description: 'One page.', standardSchema: adminPaymentFailuresPageSchema })
  @ApiBadRequestResponse(badQueryDoc)
  listFailures(
    @Query({ schema: paginationQuerySchema }) query: z.output<typeof paginationQuerySchema>,
  ): Promise<AdminPaymentFailuresPage> {
    return this.lists.paymentFailures(query);
  }
}

/** The audit log (admins only, Step 20): newest first, filtered by actor, action or entity. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/audit-logs')
@ApiUnauthorizedResponse(unauthorizedDoc)
@ApiForbiddenResponse({ description: 'Admin panel sessions of admins only.', ...errorDoc })
export class AdminAuditLogsController {
  constructor(private readonly lists: AdminListsService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminAuditLogsPageSchema })
  @ApiOperation({ summary: 'Audit log entries, newest first' })
  @ApiOkResponse({ description: 'One page.', standardSchema: adminAuditLogsPageSchema })
  @ApiBadRequestResponse(badQueryDoc)
  list(
    @Query({ schema: adminAuditLogsQuerySchema }) query: z.output<typeof adminAuditLogsQuerySchema>,
  ): Promise<AdminAuditLogsPage> {
    return this.lists.auditLogs(query);
  }
}
