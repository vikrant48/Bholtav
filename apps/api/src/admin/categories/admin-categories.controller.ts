import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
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
  type AdminCategory,
  adminCategorySchema,
  type AdminCategoryTree,
  adminCategoryTreeSchema,
  apiErrorResponseSchema,
  createCategorySchema,
  updateCategorySchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { CurrentAuth, RequestInfo, Roles } from '../../auth/decorators.js';
import { NO_STORE } from '../admin.constants.js';
import { AdminCategoriesService } from './admin-categories.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };

/**
 * The category + field editor (admins only, Step 20). Categories are never deleted: close them
 * (`isActive: false`). Slugs, parents, field keys and types, and option values are locked.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/categories')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
@ApiForbiddenResponse({ description: 'Admin panel sessions of admins only.', ...errorDoc })
export class AdminCategoriesController {
  constructor(private readonly categories: AdminCategoriesService) {}

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminCategoryTreeSchema })
  @ApiOperation({ summary: 'The whole tree, closed categories and deprecated options included' })
  @ApiOkResponse({ description: 'The tree.', standardSchema: adminCategoryTreeSchema })
  list(): Promise<AdminCategoryTree> {
    return this.categories.list();
  }

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminCategorySchema })
  @ApiOperation({
    summary: 'Add a category, or a sub-category of a top-level one',
    description: 'The slug can never change later.',
  })
  @ApiCreatedResponse({ description: 'The category.', standardSchema: adminCategorySchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body, or the parent is missing or a sub-category (`admin.category_parent_invalid`).',
    ...errorDoc,
  })
  @ApiConflictResponse({ description: 'Slug taken (`admin.category_slug_taken`).', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createCategorySchema }) body: z.output<typeof createCategorySchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<AdminCategory> {
    return this.categories.create(auth, body, meta);
  }

  @Put(':id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: adminCategorySchema })
  @ApiOperation({
    summary: 'Edit labels, icon, order, open/closed or the fields',
    description:
      'Fields and options can be added and their labels, order, required, min/max and filterable ' +
      'changed. A field cannot be removed or change its type, and an option cannot be removed: ' +
      'mark it `deprecated` (hidden for new listings).',
  })
  @ApiOkResponse({ description: 'The category.', standardSchema: adminCategorySchema })
  @ApiBadRequestResponse({ description: 'Invalid body (fields checked as a schema).', ...errorDoc })
  @ApiNotFoundResponse({
    description: 'No such category (`admin.category_not_found`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description: 'A locked part would change (`admin.category_locked_change`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateCategorySchema }) body: z.output<typeof updateCategorySchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<AdminCategory> {
    return this.categories.update(auth, id.toLowerCase(), body, meta);
  }
}
