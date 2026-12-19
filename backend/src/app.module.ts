import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AcademicYearsModule } from './features/academic-years/academic-years.module.js';
import { AuthModule } from './features/auth/auth.module.js';
import { ClassSubjectsModule } from './features/class-subjects/class-subjects.module.js';
import { ClassesModule } from './features/classes/classes.module.js';
import { SubjectsModule } from './features/subjects/subjects.module.js';
import { TermsModule } from './features/terms/terms.module.js';
import { UsersModule } from './features/users/users.module.js';
import { DbModule } from './infrastructure/db/db.module.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DbModule,
    UsersModule,
    AuthModule,
    AcademicYearsModule,
    ClassesModule,
    ClassSubjectsModule,
    SubjectsModule,
    TermsModule,
  ],
})
export class AppModule {}
