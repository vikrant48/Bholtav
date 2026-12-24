import {
  Body,
  Controller,
  Delete,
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
  type BlockedUsersPage,
  blockedUsersPageSchema,
  blockedUsersQuerySchema,
  type BlockStatus,
  blockStatusSchema,
  blockUserSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { BlocksService } from './blocks.service.js';
import { NO_STORE } from './moderation.constants.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const userIdSchema = z.uuid();
const noContentSchema = z.undefined();

/**
 * Blocking users (Step 19). A block works both ways for contact (chat, offers, orders answer 403
 * `user.blocked` on either side) and hides the blocked user's listings from the blocker's search
 * and home feed. Nobody is told who blocked them.
 */
@ApiTags('blocks')
@ApiBearerAuth()
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class BlocksController {
  constructor(private readonly blocks: BlocksService) {}

  @Post('blocks')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Block a user (blocking them again changes nothing)',
    description:
      'Neither of you can chat, make offers or order on the other’s listings any more, and ' +
      'their listings disappear from your search and home feed. At most 500 blocked users.',
  })
  @ApiNoContentResponse({ description: 'Blocked.' })
  @ApiBadRequestResponse({
    description: 'Invalid body, or yourself (`block.cannot_block_self`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse({ description: 'No such user (`block.not_found`).', ...errorDoc })
  @ApiConflictResponse({ description: 'Too many blocked (`block.limit_reached`).', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: blockUserSchema }) body: z.output<typeof blockUserSchema>,
  ): Promise<void> {
    await this.blocks.block(auth.userId, body.userId.toLowerCase());
  }

  @Delete('blocks/:userId')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({ summary: 'Unblock a user (nothing happens if they are not blocked)' })
  @ApiNoContentResponse({ description: 'Unblocked.' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async remove(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', { schema: userIdSchema }) userId: string,
  ): Promise<void> {
    await this.blocks.unblock(auth.userId, userId.toLowerCase());
  }

  @Get('blocks/:userId')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: blockStatusSchema })
  @ApiOperation({
    summary: 'Whether you blocked this user (the Block / Unblock button)',
    description: 'Only your own block is reported, never whether they blocked you.',
  })
  @ApiOkResponse({ description: 'Your block state.', standardSchema: blockStatusSchema })
  status(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', { schema: userIdSchema }) userId: string,
  ): Promise<BlockStatus> {
    return this.blocks.status(auth.userId, userId.toLowerCase());
  }

  @Get('me/blocks')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: blockedUsersPageSchema })
  @ApiOperation({ summary: 'The users you blocked, newest first' })
  @ApiOkResponse({ description: 'One page.', standardSchema: blockedUsersPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid cursor or limit.', ...errorDoc })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: blockedUsersQuerySchema }) query: z.output<typeof blockedUsersQuerySchema>,
  ): Promise<BlockedUsersPage> {
    return this.blocks.list(auth.userId, query);
  }
}
