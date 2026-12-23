import { Body, Controller, Get, Header, Put, SerializeOptions } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type NotificationSettings,
  notificationSettingsSchema,
  updateNotificationSettingsSchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { NotificationSettingsService } from './notification-settings.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };

/** The signed-in user's push notification settings (Step 16). */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('me/notification-settings')
@SerializeOptions({ schema: notificationSettingsSchema })
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class NotificationSettingsController {
  constructor(private readonly settings: NotificationSettingsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'Your push notification settings (the defaults until you change them)',
    description:
      'One push switch per category and optional quiet hours (off by default). They only affect ' +
      'pushes: the in-app alerts list always shows every alert.',
  })
  @ApiOkResponse({ description: 'Your settings.', standardSchema: notificationSettingsSchema })
  get(@CurrentAuth() auth: AuthContext): Promise<NotificationSettings> {
    return this.settings.get(auth.userId);
  }

  @Put()
  @ApiOperation({
    summary: 'Change your push notification settings',
    description:
      'Send only the push switches to change, and/or the whole `quietHours` block (minutes after ' +
      'local midnight, start ≠ end, an IANA timezone). Returns the settings after the change.',
  })
  @ApiOkResponse({ description: 'Saved.', standardSchema: notificationSettingsSchema })
  @ApiBadRequestResponse({ description: 'Invalid settings.', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  update(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: updateNotificationSettingsSchema })
    body: z.output<typeof updateNotificationSettingsSchema>,
  ): Promise<NotificationSettings> {
    return this.settings.update(auth.userId, body);
  }
}
