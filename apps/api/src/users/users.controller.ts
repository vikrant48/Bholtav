import { Controller, Get, Header, Param, SerializeOptions } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type MyTrust,
  myTrustSchema,
  type PublicProfile,
  publicProfileSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth, Public } from '../auth/decorators.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { PUBLIC_PROFILE_READ_LIMIT } from '../reviews/reviews.constants.js';
import { PublicProfilesService } from './public-profiles.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const idSchema = z.uuid();

/**
 * Users (Step 18): public profiles (name, photo, member since, city text, Trust Score and badges)
 * and the caller's own Trust Score with "how to improve" hints. Never a phone number, email
 * address or location on a profile.
 */
@ApiTags('users')
@Controller()
export class UsersController {
  constructor(private readonly profiles: PublicProfilesService) {}

  @Get('users/:id/profile')
  @Public()
  @RateLimit(PUBLIC_PROFILE_READ_LIMIT)
  @Header('Cache-Control', 'public, max-age=60')
  @SerializeOptions({ schema: publicProfileSchema })
  @ApiOperation({
    summary: 'A user’s public profile with Trust Score and badges (public)',
    description:
      '`trust.score` is null while the user has no completed deal (show "New"). `city` is the ' +
      'locality text of the profile; never coordinates.',
  })
  @ApiOkResponse({ description: 'The profile.', standardSchema: publicProfileSchema })
  @ApiNotFoundResponse({
    description:
      'No such user, no profile, or the account is deleted or suspended (`user.not_found`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  profile(@Param('id', { schema: idSchema }) id: string): Promise<PublicProfile> {
    return this.profiles.get(id.toLowerCase());
  }

  @Get('me/trust')
  @ApiBearerAuth()
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: myTrustSchema })
  @ApiOperation({
    summary: 'Your Trust Score: the points per part and how to raise it',
    description: '`score` is shown here even while you are new; null until it is first computed.',
  })
  @ApiOkResponse({ description: 'Your Trust Score.', standardSchema: myTrustSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  mine(@CurrentAuth() auth: AuthContext): Promise<MyTrust> {
    return this.profiles.mine(auth.userId);
  }
}
