import { Module } from '@nestjs/common';
import { MaintenanceProcessor } from './maintenance.processor.js';
import { PartitionMaintenanceService } from './partition-maintenance.service.js';

@Module({
  providers: [PartitionMaintenanceService, MaintenanceProcessor],
  exports: [PartitionMaintenanceService],
})
export class MaintenanceModule {}
