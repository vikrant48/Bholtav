import { Controller, Get, SerializeOptions, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { HealthResponse } from '@bholtav/shared-types';
import { healthResponseSchema } from '@bholtav/validation';
import { Public } from '../auth/decorators.js';
import { HealthService } from './health.service.js';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /** 200 when healthy, 503 (with the same body) when a dependency is down. */
  @Get()
  @ApiOkResponse({
    description: 'The API and its dependencies are up.',
    standardSchema: healthResponseSchema,
  })
  @ApiServiceUnavailableResponse({
    description: 'A dependency is down (same body, status "degraded").',
    standardSchema: healthResponseSchema,
  })
  @SerializeOptions({ schema: healthResponseSchema })
  async getHealth(): Promise<HealthResponse> {
    const health = await this.healthService.getHealth();
    if (health.status !== 'ok') {
      throw new ServiceUnavailableException(healthResponseSchema.parse(health));
    }
    return health;
  }
}
