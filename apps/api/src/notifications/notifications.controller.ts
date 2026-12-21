import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  markNotificationsReadSchema,
  type NotificationsPage,
  notificationsPageSchema,
  notificationsQuerySchema,
  type UnreadCount,
  unreadCountSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { NotificationsService } from './notifications.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const noContentSchema = z.undefined();

/** The signed-in user's in-app alerts (Step 13). */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('me/notifications')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: notificationsPageSchema })
  @ApiOperation({
    summary: 'Your alerts, newest first (last 90 days), with the unread count',
    description:
      'Render each alert from its `type` and `data` (no texts are sent). `unreadCount` stops at ' +
      '1000.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: notificationsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid cursor or limit.', ...errorDoc })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: notificationsQuerySchema }) query: z.output<typeof notificationsQuerySchema>,
  ): Promise<NotificationsPage> {
    return this.notifications.list(auth.userId, query);
  }

  @Get('unread-count')
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: unreadCountSchema })
  @ApiOperation({ summary: 'How many of your alerts are unread (for the badge; stops at 1000)' })
  @ApiOkResponse({ description: 'The count.', standardSchema: unreadCountSchema })
  unreadCount(@CurrentAuth() auth: AuthContext): Promise<UnreadCount> {
    return this.notifications.unreadCount(auth.userId);
  }

  @Post('read')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Mark alerts read: `{ "ids": [...] }` (up to 100) or `{ "all": true }`',
  })
  @ApiNoContentResponse({ description: 'Marked.' })
  @ApiBadRequestResponse({ description: 'Neither or both of `ids` and `all`.', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async markRead(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: markNotificationsReadSchema })
    body: z.output<typeof markNotificationsReadSchema>,
  ): Promise<void> {
    await this.notifications.markRead(auth.userId, body);
  }
}
