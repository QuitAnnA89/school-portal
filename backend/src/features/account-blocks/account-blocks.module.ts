import { Module } from '@nestjs/common';
import { AccountBlocksController } from './account-blocks.controller.js';
import { AccountBlocksRepository } from './account-blocks.repository.js';
import { AccountBlocksService } from './account-blocks.service.js';

@Module({
  controllers: [AccountBlocksController],
  providers: [AccountBlocksService, AccountBlocksRepository],
})
export class AccountBlocksModule {}
