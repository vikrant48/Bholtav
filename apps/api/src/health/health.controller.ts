import { Controller, Get, SerializeOptions } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { HealthResponse } from '@bholtav/shared-types';
import { healthResponseSchema } from '@bholtav/validation';
import { HealthService } from './health.service.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOkResponse({ description: 'The API is up.', standardSchema: healthResponseSchema })
  @SerializeOptions({ schema: healthResponseSchema })
  getHealth(): HealthResponse {
    return this.healthService.getHealth();
  }
}
