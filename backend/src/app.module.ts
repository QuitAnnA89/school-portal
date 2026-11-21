import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module.js';

@Module({
  imports: [DbModule],
  controllers: [],
  providers: [],
})
export class AppModule {}
