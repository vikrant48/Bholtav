import { Body, Controller, Delete, HttpCode, Put, SerializeOptions } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { apiErrorResponseSchema, registerPushTokenSchema } from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { PushTokensService } from './push-tokens.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const noContentSchema = z.undefined();

/** The Expo push token of the device this access token belongs to (Step 16, mobile app only). */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('me/devices/current/push-token')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class PushTokensController {
  constructor(private readonly pushTokens: PushTokensService) {}

  @Put()
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Register this device’s Expo push token',
    description:
      'Call after sign-in, on app start and whenever the token changes. A token is active on one ' +
      'device only: registering it here removes it from any other device. Signing out of the ' +
      'device removes it as well.',
  })
  @ApiNoContentResponse({ description: 'Registered.' })
  @ApiBadRequestResponse({ description: 'Not an Expo push token.', ...errorDoc })
  @ApiNotFoundResponse({
    description: 'This device is signed out (`notification.device_not_found`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async register(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: registerPushTokenSchema }) body: z.output<typeof registerPushTokenSchema>,
  ): Promise<void> {
    await this.pushTokens.register(auth, body.token);
  }

  @Delete()
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({ summary: 'Remove this device’s push token (nothing happens if there is none)' })
  @ApiNoContentResponse({ description: 'Removed.' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async unregister(@CurrentAuth() auth: AuthContext): Promise<void> {
    await this.pushTokens.unregister(auth);
  }
}
