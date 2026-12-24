import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminSupportTicketDetail,
  adminSupportTicketDetailSchema,
  apiErrorResponseSchema,
  createPayoutAccountSchema,
  type PayoutAccount,
  payoutAccountSchema,
  resolveTicketSchema,
  type SupportTicket,
  supportTicketSchema,
  type SupportTicketsPage,
  supportTicketsPageSchema,
  supportTicketsQuerySchema,
  updatePayoutSettingsSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CurrentAuth, RequestInfo, Roles } from '../auth/decorators.js';
import { NO_STORE } from './orders.constants.js';
import { PayoutAccountsService } from './payout-accounts.service.js';
import { SupportTicketsService } from './support-tickets.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const notFoundDoc = { description: 'No payout account yet (`payout.not_found`).', ...errorDoc };
const providerDoc = {
  description: 'Razorpay failed or did not answer (`payout.provider_error`).',
  ...errorDoc,
};
const unavailableDoc = {
  description: 'Secure Pay is not configured (`payments.unavailable`).',
  ...errorDoc,
};

/**
 * The seller's payout account for Secure Pay (Step 17, brief §8.3): KYC through the Razorpay
 * Route API. Owner only. Only the last 4 characters of the PAN and of the bank account number are
 * stored or returned.
 */
@ApiTags('payouts')
@ApiBearerAuth()
@Controller('me/payout-account')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class PayoutAccountsController {
  constructor(private readonly payouts: PayoutAccountsService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: payoutAccountSchema })
  @ApiOperation({ summary: 'Your payout account (status, masked details, Secure Pay switch)' })
  @ApiOkResponse({ description: 'The account.', standardSchema: payoutAccountSchema })
  @ApiNotFoundResponse(notFoundDoc)
  get(@CurrentAuth() auth: AuthContext): Promise<PayoutAccount> {
    return this.payouts.get(auth.userId);
  }

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: payoutAccountSchema })
  @ApiOperation({
    summary: 'Set up Secure Pay payouts (KYC: PAN, address, bank account)',
    description:
      'Creates your Razorpay Route linked account. The full PAN and bank account number are ' +
      'sent to Razorpay and never stored. If a step fails, send the form again to continue. ' +
      'Razorpay reviews the account: switch Secure Pay on once it is `activated`. While it ' +
      '`needs_clarification`, send the form again with the corrected details (resubmit).',
  })
  @ApiCreatedResponse({ description: 'The account.', standardSchema: payoutAccountSchema })
  @ApiBadRequestResponse({
    description: 'Invalid fields, or Razorpay refused them (`payout.invalid_details`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description: 'Already set up and not waiting for clarification (`payout.already_exists`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  @ApiBadGatewayResponse(providerDoc)
  @ApiServiceUnavailableResponse(unavailableDoc)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createPayoutAccountSchema }) body: z.output<typeof createPayoutAccountSchema>,
  ): Promise<PayoutAccount> {
    return this.payouts.create(auth.userId, body);
  }

  @Patch()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: payoutAccountSchema })
  @ApiOperation({ summary: 'Switch Secure Pay on or off for your listings' })
  @ApiOkResponse({ description: 'The account.', standardSchema: payoutAccountSchema })
  @ApiBadRequestResponse({ description: 'Invalid body.', ...errorDoc })
  @ApiNotFoundResponse(notFoundDoc)
  @ApiConflictResponse({
    description: 'Not activated by Razorpay yet (`payout.not_activated`).',
    ...errorDoc,
  })
  update(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: updatePayoutSettingsSchema }) body: z.output<typeof updatePayoutSettingsSchema>,
  ): Promise<PayoutAccount> {
    return this.payouts.update(auth.userId, body);
  }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: payoutAccountSchema })
  @ApiOperation({ summary: 'Read the account status from Razorpay again' })
  @ApiOkResponse({ description: 'The account.', standardSchema: payoutAccountSchema })
  @ApiNotFoundResponse(notFoundDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  @ApiBadGatewayResponse(providerDoc)
  @ApiServiceUnavailableResponse(unavailableDoc)
  refresh(@CurrentAuth() auth: AuthContext): Promise<PayoutAccount> {
    return this.payouts.refresh(auth.userId);
  }
}

/**
 * Support tickets for moderators and admins (Step 17 API; admin panel Step 20, admin panel session
 * required): order disputes (full refund or escrow release) and meetup problems (complete or
 * cancel the order).
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('moderator', 'admin')
@Controller('admin/support-tickets')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Moderators and admins only.', ...errorDoc })
export class AdminSupportTicketsController {
  constructor(private readonly tickets: SupportTicketsService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: supportTicketsPageSchema })
  @ApiOperation({ summary: 'Support tickets, newest first (optionally of one status)' })
  @ApiOkResponse({ description: 'One page.', standardSchema: supportTicketsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid filter, cursor or limit.', ...errorDoc })
  list(
    @Query({ schema: supportTicketsQuerySchema }) query: z.output<typeof supportTicketsQuerySchema>,
  ): Promise<SupportTicketsPage> {
    return this.tickets.list(query);
  }

  @Get(':id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminSupportTicketDetailSchema })
  @ApiOperation({
    summary: 'A ticket with its order, both members, the chat size and the payment trail',
  })
  @ApiOkResponse({ description: 'The ticket.', standardSchema: adminSupportTicketDetailSchema })
  @ApiNotFoundResponse({ description: 'No such ticket (`support.ticket_not_found`).', ...errorDoc })
  get(@Param('id', { schema: z.uuid() }) id: string): Promise<AdminSupportTicketDetail> {
    return this.tickets.get(id.toLowerCase());
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: supportTicketSchema })
  @ApiOperation({
    summary: 'Resolve a ticket',
    description:
      'Order disputes: `refund` (the buyer in full, fee included) or `release` (the money to ' +
      'the seller). Meetup problems: `complete` (the order completes, the listing is sold) or ' +
      '`cancel` (the order is cancelled, the listing is on sale again).',
  })
  @ApiOkResponse({ description: 'The resolved ticket.', standardSchema: supportTicketSchema })
  @ApiBadRequestResponse({ description: 'Invalid body.', ...errorDoc })
  @ApiNotFoundResponse({ description: 'No such ticket (`support.ticket_not_found`).', ...errorDoc })
  @ApiConflictResponse({
    description: 'Already resolved, or the order cannot take this outcome (`order.invalid_state`).',
    ...errorDoc,
  })
  @ApiBadGatewayResponse(providerDoc)
  @ApiServiceUnavailableResponse(unavailableDoc)
  resolve(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: resolveTicketSchema }) body: z.output<typeof resolveTicketSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<SupportTicket> {
    return this.tickets.resolve(auth.userId, id.toLowerCase(), body, meta);
  }
}
