import { hashPassword } from '@/common/security/password.js';
import { UsersModule } from '@/features/users/users.module.js';
import { UsersRepository } from '@/features/users/users.repository.js';
import { DbModule } from '@/infrastructure/db/db.module.js';
import { input, password } from '@inquirer/prompts';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAdminDto } from './dto/create-admin.dto.js';
@Module({
  imports: [DbModule, UsersModule],
})
export class CreateAdminModule {}

process.loadEnvFile('../.env');
const app = await NestFactory.createApplicationContext(CreateAdminModule, {
  logger: ['error', 'warn'],
});
try {
  const usersRepository = app.get(UsersRepository);

  const email = (await input({ message: 'Email:' })).trim().toLowerCase();
  const name = (await input({ message: 'Имя:' })).trim();
  const lastName = (await input({ message: 'Фамилия:' })).trim();
  const middleNameInput = (
    await input({ message: 'Отчество: (Enter — пропустить)' })
  ).trim();
  const middleName = middleNameInput === '' ? undefined : middleNameInput;
  const pass = await password({
    message: 'Пароль (минимум 8 символов): ',
    mask: '*',
  });

  const dto = plainToInstance(CreateAdminDto, {
    email,
    name,
    lastName,
    middleName,
    password: pass,
  });
  const errors = await validate(dto);
  const messages = errors.flatMap((error) =>
    Object.values(error.constraints ?? {}),
  );
  if (errors.length !== 0) {
    throw new Error(messages.join(', '));
  }
  const existing = await usersRepository.findUserByEmail(dto.email);
  if (existing !== undefined) {
    throw new Error(`Пользователь с email ${dto.email} уже существует`);
  }

  const passwordHash = await hashPassword(dto.password);

  const admin = await usersRepository.createWithRoles(
    {
      email: dto.email,
      password_hash: passwordHash,
      name: dto.name,
      middle_name: dto.middleName,
      last_name: dto.lastName,
    },
    ['admin'],
  );
  console.log(`admin создан: ${admin.email}`);
} finally {
  await app.close();
}
