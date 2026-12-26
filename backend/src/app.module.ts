import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AcademicYearCopyModule } from './features/academic-year-copy/index.js';
import { AcademicYearsModule } from './features/academic-years/index.js';
import { AccountBlocksModule } from './features/account-blocks/index.js';
import { AdministratorsModule } from './features/administrators/index.js';
import { AuthModule } from './features/auth/index.js';
import { BellTimesModule } from './features/bell-times/index.js';
import { ClassStudentsModule } from './features/class-students/index.js';
import { ClassSubjectsModule } from './features/class-subjects/index.js';
import { ClassesModule } from './features/classes/index.js';
import { EmailJobsModule } from './features/email-jobs/index.js';
import { EmailVerificationModule } from './features/email-verification/index.js';
import { GradeTypesModule } from './features/grade-types/index.js';
import { ParentStudentsModule } from './features/parent-students/index.js';
import { PasswordsModule } from './features/passwords/index.js';
import { RequestLimitsModule } from './features/request-limits/index.js';
import { SchoolBreaksModule } from './features/school-breaks/index.js';
import { StaffDismissalsModule } from './features/staff-dismissals/index.js';
import { StudentArchiveModule } from './features/student-archive/index.js';
import { StudentWithdrawalsModule } from './features/student-withdrawals/index.js';
import { SubjectsModule } from './features/subjects/index.js';
import { TeacherWorkingDaysModule } from './features/teacher-working-days/index.js';
import { TermsModule } from './features/terms/index.js';
import { UsersModule } from './features/users/index.js';
import { DbModule } from './infrastructure/db/index.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DbModule,
    RequestLimitsModule,
    UsersModule,
    ParentStudentsModule,
    AuthModule,
    PasswordsModule,
    EmailJobsModule,
    EmailVerificationModule,
    AcademicYearsModule,
    AcademicYearCopyModule,
    ClassesModule,
    ClassStudentsModule,
    StudentWithdrawalsModule,
    StudentArchiveModule,
    AccountBlocksModule,
    AdministratorsModule,
    StaffDismissalsModule,
    ClassSubjectsModule,
    SubjectsModule,
    GradeTypesModule,
    TermsModule,
    SchoolBreaksModule,
    BellTimesModule,
    TeacherWorkingDaysModule,
  ],
})
export class AppModule {}
