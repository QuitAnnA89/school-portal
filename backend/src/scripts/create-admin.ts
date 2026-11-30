import { AppModule } from '@/app.module.js';
import { hashPassword } from '@/common/security/password.js';
import { UsersRepository } from '@/features/users/users.repository.js';
import { NestFactory } from '@nestjs/core';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';

process.loadEnvFile('../.env');
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const usersRepository = app.get(UsersRepository);

    const email = (await rl.question('Email: ')).trim().toLowerCase();
    const name = (await rl.question('Имя: ')).trim();
    const lastName = (await rl.question('Фамилия: ')).trim();
    const middleNameInput = (
      await rl.question('Отчество (Enter — пропустить): ')
    ).trim();
    const middleName = middleNameInput === '' ? null : middleNameInput;
    const password = await rl.question('Пароль (минимум 8 символов): ');

    if (email === '') {
      throw new Error('email не может быть пустым');
    }
    if (name === '') {
      throw new Error('Имя не может быть пустым');
    }
    if (lastName === '') {
      throw new Error('Фамилия не может быть пустой');
    }
    if (password.length < 8) {
      throw new Error('Пароль должен быть не короче 8 символов');
    }

    const existing = await usersRepository.findUserByEmail(email);
    if (existing !== undefined) {
      throw new Error(`Пользователь с email ${email} уже существует`);
    }

    const passwordHash = await hashPassword(password);

    const admin = await usersRepository.createWithRoles(
      {
        email,
        password_hash: passwordHash,
        name,
        last_name: lastName,
        middle_name: middleName,
      },
      ['admin'],
    );
    console.log(`admin создан: ${admin.email}`);
  } finally {
    rl.close();
  }
} finally {
  await app.close();
}
