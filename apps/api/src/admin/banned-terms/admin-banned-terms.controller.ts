import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type AdminBannedTerm,
  adminBannedTermSchema,
  type AdminBannedTermsPage,
  adminBannedTermsPageSchema,
  adminBannedTermsQuerySchema,
  apiErrorResponseSchema,
  createBannedTermSchema,
  updateBannedTermSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { CurrentAuth, RequestInfo, Roles } from '../../auth/decorators.js';
import { NO_STORE } from '../admin.constants.js';
import { AdminBannedTermsService } from './admin-banned-terms.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };

/** Banned terms of the automatic listing review (admins only, Step 20). */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/banned-terms')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Admin panel sessions of admins only.', ...errorDoc })
export class AdminBannedTermsController {
  constructor(private readonly terms: AdminBannedTermsService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminBannedTermsPageSchema })
  @ApiOperation({ summary: 'Banned terms, newest first (`q`: the beginning of the term)' })
  @ApiOkResponse({ description: 'One page.', standardSchema: adminBannedTermsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid filter, cursor or limit.', ...errorDoc })
  list(
    @Query({ schema: adminBannedTermsQuerySchema })
    query: z.output<typeof adminBannedTermsQuerySchema>,
  ): Promise<AdminBannedTermsPage> {
    return this.terms.list(query);
  }

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminBannedTermSchema })
  @ApiOperation({
    summary: 'Add a banned term',
    description:
      '`block`: listings with it are rejected automatically; `review`: they wait for a ' +
      'moderator. Applies to listings checked from about a minute later.',
  })
  @ApiCreatedResponse({ description: 'The term.', standardSchema: adminBannedTermSchema })
  @ApiBadRequestResponse({ description: 'Invalid body.', ...errorDoc })
  @ApiConflictResponse({ description: 'Already listed (`admin.banned_term_exists`).', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createBannedTermSchema }) body: z.output<typeof createBannedTermSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<AdminBannedTerm> {
    return this.terms.create(auth, body, meta);
  }

  @Put(':id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminBannedTermSchema })
  @ApiOperation({ summary: 'Change a term’s severity or category, or switch it off / on' })
  @ApiOkResponse({ description: 'The term.', standardSchema: adminBannedTermSchema })
  @ApiBadRequestResponse({ description: 'Invalid body.', ...errorDoc })
  @ApiNotFoundResponse({
    description: 'No such term (`admin.banned_term_not_found`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateBannedTermSchema }) body: z.output<typeof updateBannedTermSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<AdminBannedTerm> {
    return this.terms.update(auth, id.toLowerCase(), body, meta);
  }
}
