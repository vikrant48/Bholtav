import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  createMediaUploadSchema,
  type Media,
  mediaSchema,
  type MediaUpload,
  mediaUploadSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { MediaService } from './media.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const mediaIdSchema = z.uuid();
const noContentSchema = z.undefined();

@ApiTags('media')
@ApiBearerAuth()
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('uploads')
  @SerializeOptions({ schema: mediaUploadSchema })
  @ApiOperation({
    summary: 'Start an upload: returns the media item and where to send the file',
    description:
      'Images: POST a multipart form to `upload.url` with every `upload.fields` entry, then the file in a field named `file`, then call `POST /v1/media/{id}/complete`. ' +
      'Video: PUT the file to `upload.url` (Mux); the media becomes `ready` (or `failed`) by itself. Poll `GET /v1/media/{id}`.',
  })
  @ApiCreatedResponse({ description: 'Upload URL issued.', standardSchema: mediaUploadSchema })
  @ApiConflictResponse({
    description: 'Too many uploads waiting (`media.too_many_pending`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Upload rate limit.', ...errorDoc })
  @ApiServiceUnavailableResponse({ description: 'Video upload not configured.', ...errorDoc })
  createUpload(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createMediaUploadSchema }) body: z.output<typeof createMediaUploadSchema>,
  ): Promise<MediaUpload> {
    return this.media.createUpload(auth.userId, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @SerializeOptions({ schema: mediaSchema })
  @ApiOperation({ summary: 'Image uploaded: verify and process it (status becomes processing)' })
  @ApiOkResponse({ description: 'Processing started.', standardSchema: mediaSchema })
  @ApiBadRequestResponse({ description: 'No file arrived (`media.upload_missing`).', ...errorDoc })
  @ApiConflictResponse({
    description: 'Not waiting for an upload (`media.not_pending`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse({ description: 'No such media of yours.', ...errorDoc })
  complete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: mediaIdSchema }) id: string,
  ): Promise<Media> {
    return this.media.complete(auth.userId, id);
  }

  @Get(':id')
  // Private to the owner; chat photos carry signed links: never in a shared cache.
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: mediaSchema })
  @ApiOperation({ summary: 'One of your media items, with its processed URLs once ready' })
  @ApiOkResponse({ description: 'The media item.', standardSchema: mediaSchema })
  @ApiNotFoundResponse({ description: 'No such media of yours.', ...errorDoc })
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: mediaIdSchema }) id: string,
  ): Promise<Media> {
    return this.media.get(auth.userId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({ summary: 'Delete one of your media items (not while a listing uses it)' })
  @ApiNoContentResponse({ description: 'Deleted; its files are removed in the background.' })
  @ApiConflictResponse({ description: 'Used by a listing (`media.in_use`).', ...errorDoc })
  @ApiNotFoundResponse({ description: 'No such media of yours.', ...errorDoc })
  async delete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: mediaIdSchema }) id: string,
  ): Promise<void> {
    await this.media.delete(auth.userId, id);
  }
}
