import { Controller, Get, Header, Param, SerializeOptions } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type CategoryDetail,
  categoryDetailSchema,
  type CategoryList,
  categoryListSchema,
  categoryRefSchema,
} from '@bholtav/validation';
import { Public } from '../auth/decorators.js';
import { CategoriesService } from './categories.service.js';

/** Public reference data: browsers and CDNs may keep it for a few minutes. */
const CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=600';

@ApiTags('categories')
@Public()
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @Header('Cache-Control', CACHE_CONTROL)
  @SerializeOptions({ schema: categoryListSchema })
  @ApiOperation({ summary: 'All categories with their sub-categories, in display order' })
  @ApiOkResponse({ description: 'The category tree.', standardSchema: categoryListSchema })
  list(): Promise<CategoryList> {
    return this.categories.list();
  }

  @Get(':ref')
  @Header('Cache-Control', CACHE_CONTROL)
  @SerializeOptions({ schema: categoryDetailSchema })
  @ApiOperation({
    summary: 'One category (by ID or slug) with the listing fields it has (attribute schema)',
  })
  @ApiOkResponse({ description: 'The category.', standardSchema: categoryDetailSchema })
  @ApiNotFoundResponse({
    description: 'No such active category (`category.not_found`).',
    standardSchema: apiErrorResponseSchema,
  })
  get(@Param('ref', { schema: categoryRefSchema }) ref: string): Promise<CategoryDetail> {
    return this.categories.get(ref);
  }
}
