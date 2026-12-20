import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';
import { SearchCoreModule } from '../search/search-core.module.js';

@Module({
  imports: [SearchCoreModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
