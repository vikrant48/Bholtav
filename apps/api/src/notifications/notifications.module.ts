import { Module } from '@nestjs/common';
import { NotificationSettingsController } from './notification-settings.controller.js';
import { NotificationSettingsRepository } from './notification-settings.repository.js';
import { NotificationSettingsService } from './notification-settings.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsRepository } from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';
import { PushTokensController } from './push-tokens.controller.js';
import { PushTokensRepository } from './push-tokens.repository.js';
import { PushTokensService } from './push-tokens.service.js';

/**
 * In-app alerts (Step 13), push notification settings and device push tokens (Step 16). The
 * worker writes the alerts and sends the pushes. Account deletion uses
 * NotificationsService.deleteAllOf (alerts and settings).
 */
@Module({
  controllers: [NotificationsController, NotificationSettingsController, PushTokensController],
  providers: [
    NotificationsRepository,
    NotificationsService,
    NotificationSettingsRepository,
    NotificationSettingsService,
    PushTokensRepository,
    PushTokensService,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
