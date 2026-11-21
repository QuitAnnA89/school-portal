import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module.js';

@Module({
  imports: [DbModule],
})
export class AppModule {}
