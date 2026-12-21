import { Module } from '@nestjs/common';
import { AlertDataCleanupService } from './alert-data-cleanup.service.js';
import { MaintenanceProcessor } from './maintenance.processor.js';
import { MaintenanceRepository } from './maintenance.repository.js';
import { PartitionMaintenanceService } from './partition-maintenance.service.js';

@Module({
  providers: [
    PartitionMaintenanceService,
    MaintenanceRepository,
    AlertDataCleanupService,
    MaintenanceProcessor,
  ],
  exports: [PartitionMaintenanceService],
})
export class MaintenanceModule {}
