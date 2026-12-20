import { Body, Controller, Get, Put, SerializeOptions } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type MyProfile,
  myProfileSchema,
  updateProfileSchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { ProfileService } from './profile.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };

@ApiTags('profile')
@ApiBearerAuth()
@Controller('me/profile')
@SerializeOptions({ schema: myProfileSchema })
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class ProfileController {
  constructor(private readonly profiles: ProfileService) {}

  @Get()
  @ApiOperation({ summary: 'Your profile' })
  @ApiOkResponse({ description: 'Your profile.', standardSchema: myProfileSchema })
  @ApiNotFoundResponse({
    description: 'Not set up yet (`profile.not_found`): show profile setup.',
    ...errorDoc,
  })
  get(@CurrentAuth() auth: AuthContext): Promise<MyProfile> {
    return this.profiles.get(auth.userId);
  }

  @Put()
  @ApiOperation({ summary: 'Set up or edit your profile (name, default location, language)' })
  @ApiOkResponse({ description: 'Saved.', standardSchema: myProfileSchema })
  update(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: updateProfileSchema }) body: z.output<typeof updateProfileSchema>,
  ): Promise<MyProfile> {
    return this.profiles.update(auth.userId, body);
  }
}
