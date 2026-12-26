import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '../../dist/common/security/index.js';
import {
  email_jobs,
  parent_students,
  users,
  users_roles,
} from '../../dist/infrastructure/db/schema/index.js';

export async function seed(db) {
  const password = randomBytes(16).toString('hex');
  const hash = await hashPassword(password);
  const roles = [
    'admin',
    'director',
    'deputy',
    ...Array(17).fill('teacher'),
    ...Array(50).fill('parent'),
    ...Array(30).fill('student'),
  ];
  const people = roles.map((role, i) => ({
    id: randomUUID(),
    role,
    identifier: role === 'student' ? 'student' + i : role + i + '@school.test',
    verified: role !== 'student' && (i < 20 || i >= 25),
  }));
  await db.insert(users).values(
    people.map(({ id, identifier, role, verified }) => ({
      id,
      ...(role === 'student' ? { login: identifier } : { email: identifier }),
      email_verified_at: verified ? new Date() : null,
      password_hash: hash,
      password_is_temporary: true,
      name: 'Ирина',
      last_name: 'Тестова',
    })),
  );
  await db
    .insert(users_roles)
    .values(people.map(({ id, role }) => ({ user_id: id, role })));
  await db
    .insert(parent_students)
    .values(
      people
        .slice(70)
        .map(({ id }, i) => ({ student_id: id, parent_id: people[20 + i].id })),
    );
  // История нужна для проверки сортировки и ограничения размера страницы.
  await db.$client.query(
    `
    insert into email_jobs (user_id, status, attempts, created_at, sent_at, expires_at)
    select $1, 'sent', 1, moment, moment + interval '1 second', moment + interval '15 minutes'
    from (select now() - n * interval '1 hour' as moment from generate_series(1, 150) n) t
  `,
    [people[0].id],
  );
  // Моделируем уже завершившийся отказ провайдера, повтор пойдёт через настоящий SMTP.
  const [{ id: retryId }] = await db
    .insert(email_jobs)
    .values({
      user_id: people[0].id,
      status: 'failed',
      attempts: 1,
      error_code: 'permanent',
    })
    .returning({ id: email_jobs.id });
  await db.$client.query('analyze');
  return { password, people, data: { password, retryId } };
}
