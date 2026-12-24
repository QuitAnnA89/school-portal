import assert from 'node:assert/strict';

function page(items = []) {
  return { items, total: items.length, page: 1, limit: 20 };
}

function adultProfile({ id, identifier: email }, lastName, roles) {
  return { id, email, name: 'Анна', lastName, middleName: null, roles };
}

async function blockStudent(call, sql, student, deputy, director) {
  const { id: userId, identifier: login } = student;
  const path = '/account-blocks';
  const listPath = `${path}?search=${encodeURIComponent(login)}`;
  const actors = [deputy, director];
  const results = await Promise.all(
    actors.map((actor) => call(actor, 'POST', path, { userId }, [201, 409])),
  );
  assert.deepEqual(
    results.map(({ statusCode }) => statusCode ?? 201).sort(),
    [201, 409],
  );
  const winner = results.findIndex(({ statusCode }) => statusCode !== 409);
  assert.deepEqual(results[1 - winner], {
    statusCode: 409,
    message: 'Вход уже заблокирован',
    error: 'Conflict',
  });
  const { id, blockedAt } = results[winner];
  const blockedBy = actors[winner].id;
  const details = { id, blockedBy, blockedAt };
  assert.deepEqual(results[winner], { ...details, userId });
  const user = {
    id: userId,
    login,
    email: null,
    name: 'Анна',
    lastName: 'Тест1',
    middleName: null,
    roles: ['student'],
  };
  assert.deepEqual(
    await call(director, 'GET', listPath),
    page([{ ...details, user }]),
  );

  const unblocked = await call(director, 'POST', `${path}/${id}/unblock`);
  const { unblockedAt } = unblocked;
  assert.deepEqual(unblocked, {
    ...details,
    userId,
    unblockedBy: director.id,
    unblockedAt,
  });
  assert.deepEqual(await call(director, 'GET', listPath), page());
  assert.deepEqual(await call(student, 'GET', '/users/me', undefined, 401), {
    statusCode: 401,
    message: 'Требуется авторизация',
    error: 'Unauthorized',
  });

  assert.deepEqual(
    await sql(
      `select id, blocked_by, blocked_at, unblocked_by, unblocked_at
       from account_blocks where user_id = $1`,
      [userId],
    ),
    [
      {
        id,
        blocked_by: blockedBy,
        blocked_at: new Date(blockedAt),
        unblocked_by: director.id,
        unblocked_at: new Date(unblockedAt),
      },
    ],
  );
  assert.deepEqual(
    await sql(
      `select s.revoked_at is not null as session_revoked,
              r.revoked_at is not null as refresh_revoked
       from sessions s left join refresh_tokens r on r.session_id = s.id
       where s.user_id = $1 and s.expires_at > now()`,
      [userId],
    ),
    [{ session_revoked: true, refresh_revoked: true }],
  );
}

async function appointDeputy(call, sql, teacher, director) {
  const path = '/deputies';
  const input = { userId: teacher.id };
  const dates = { startDate: null, endDate: null };
  const successor = adultProfile(teacher, 'Учитель10', ['teacher', 'deputy']);
  const expected = { previous: null, successor, ...dates };
  const { previewToken, ...preview } = await call(
    director,
    'POST',
    `${path}/preview`,
    input,
  );
  assert.deepEqual(preview, expected);
  assert.deepEqual(
    await call(director, 'POST', path, { ...input, previewToken }, 201),
    expected,
  );
  assert.deepEqual(
    await call(
      director,
      'GET',
      `${path}?search=${encodeURIComponent(teacher.identifier)}`,
    ),
    page([{ user: successor, status: 'permanent', ...dates }]),
  );
  assert.deepEqual(
    await sql(
      `select actor_id, previous_user_id, start_date, end_date
       from deputy_appointments where user_id = $1`,
      [teacher.id],
    ),
    [
      {
        actor_id: director.id,
        previous_user_id: null,
        start_date: null,
        end_date: null,
      },
    ],
  );
}

async function dismissAndRehire(call, sql, teacher, director) {
  const path = '/staff-dismissals';
  const userId = teacher.id;
  const roles = ['teacher'];
  const user = adultProfile(teacher, 'Учитель1', roles);
  const { previewToken, homerooms, classSubjects, ...preview } = await call(
    director,
    'POST',
    `${path}/preview`,
    { userId },
  );
  const roleChange = { removedRoles: roles, remainingRoles: [] };
  assert.deepEqual(preview, { user, ...roleChange, deputyTerm: null });
  assert.deepEqual(
    homerooms.map(({ startYear, classNumber }) => [startYear, classNumber]),
    [[2026, 1]],
  );
  assert.deepEqual(
    classSubjects.map(({ startYear, classNumber, subjectId }) => [
      startYear,
      classNumber,
      subjectId,
    ]),
    [1, 2, 3, 4, 5, 6, 7].map((classNumber) => [2026, classNumber, 1]),
  );

  const saved = await call(
    director,
    'POST',
    path,
    {
      userId,
      previewToken,
      homerooms: homerooms.map(({ classId }) => ({ classId, teacherId: null })),
      classSubjects: classSubjects.map(({ id }) => ({ id, teacherId: null })),
    },
    201,
  );
  const { id: dismissalId, dismissedAt } = saved;
  assert.deepEqual(saved, {
    id: dismissalId,
    userId,
    dismissedBy: director.id,
    dismissedAt,
    ...roleChange,
  });

  const checkVacancies = async () => {
    assert.deepEqual(
      await sql(
        `select
           (select count(*)::int from classes
            where id = $1 and homeroom_teacher_id is null) as homerooms,
           (select count(*)::int from class_subjects
            where id = any($2::int[]) and teacher_id is null and deleted_at is null) as subjects,
           (select count(*)::int from classes where homeroom_teacher_id = $3) as archived_homerooms,
           (select count(*)::int from class_subjects
            where teacher_id = $3 and deleted_at is null) as archived_subjects`,
        [homerooms[0].classId, classSubjects.map(({ id }) => id), userId],
      ),
      [
        {
          homerooms: 1,
          subjects: 7,
          archived_homerooms: 6,
          archived_subjects: 42,
        },
      ],
    );
  };
  await checkVacancies();

  const listPath = `${path}?search=${encodeURIComponent(teacher.identifier)}`;
  assert.deepEqual(
    await call(director, 'GET', listPath),
    page([
      {
        id: dismissalId,
        user: { ...user, roles: [] },
        dismissedAt,
        removedRoles: roles,
        loginBlocked: false,
      },
    ]),
  );
  const rehirePath = `${path}/${dismissalId}/rehire`;
  assert.deepEqual(await call('deputy', 'POST', rehirePath, { roles }, 403), {
    statusCode: 403,
    message: 'Forbidden resource',
    error: 'Forbidden',
  });
  const rehired = await call(director, 'POST', rehirePath, { roles }, 201);
  const { id, rehiredAt } = rehired;
  assert.deepEqual(rehired, {
    id,
    dismissalId,
    userId,
    rehiredBy: director.id,
    rehiredAt,
    grantedRoles: roles,
    roles,
  });
  assert.deepEqual(await call(director, 'GET', listPath), page());
  await checkVacancies();

  assert.deepEqual(
    await sql(
      `select d.id as dismissal_id, d.dismissed_by, d.dismissed_at,
              d.removed_teacher, d.removed_deputy,
              r.id as rehire_id, r.rehired_by, r.rehired_at, r.granted_teacher, r.granted_deputy,
              array(select role::text from users_roles where user_id = d.user_id order by role) as roles,
              array(select weekday::text from teacher_working_days
                    where teacher_id = d.user_id order by teacher_working_days.weekday) as weekdays
       from staff_dismissals d left join staff_rehires r on r.dismissal_id = d.id
       where d.user_id = $1`,
      [userId],
    ),
    [
      {
        dismissal_id: dismissalId,
        dismissed_by: director.id,
        dismissed_at: new Date(dismissedAt),
        removed_teacher: true,
        removed_deputy: false,
        rehire_id: id,
        rehired_by: director.id,
        rehired_at: new Date(rehiredAt),
        granted_teacher: true,
        granted_deputy: false,
        roles,
        weekdays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
      },
    ],
  );
}

async function transferAdmin(call, sql, admin, teacher) {
  const path = '/administrators';
  const transfersPath = `${path}/transfers`;
  const input = { action: 'transfer', userId: teacher.id };
  const sender = adultProfile(admin, 'Тест1', []);
  const recipient = adultProfile(teacher, 'Учитель11', ['admin', 'teacher']);
  const send = async () => {
    const { previewToken, ...preview } = await call(
      admin,
      'POST',
      `${path}/preview`,
      input,
    );
    assert.deepEqual(preview, { action: 'transfer', sender, recipient });
    const pending = await call(
      admin,
      'POST',
      path,
      { ...input, previewToken },
      201,
    );
    assert.deepEqual(pending, {
      id: pending.id,
      action: 'transfer',
      senderId: admin.id,
      recipientId: teacher.id,
      createdAt: pending.createdAt,
      cancelledAt: null,
      acceptedAt: null,
    });
    return pending;
  };
  const getRoles = () =>
    sql(
      'select user_id, role from users_roles where user_id = any($1::uuid[]) order by role',
      [[admin.id, teacher.id]],
    );

  const first = await send();
  const cancelled = await call(
    admin,
    'POST',
    `${transfersPath}/${first.id}/cancel`,
  );
  assert.deepEqual(cancelled, { ...first, cancelledAt: cancelled.cancelledAt });
  assert.deepEqual(await call(teacher, 'GET', transfersPath), page());
  assert.deepEqual(await getRoles(), [
    { user_id: admin.id, role: 'admin' },
    { user_id: teacher.id, role: 'teacher' },
  ]);

  const second = await send();
  assert.deepEqual(
    await call(teacher, 'GET', transfersPath),
    page([{ id: second.id, createdAt: second.createdAt, sender, recipient }]),
  );
  const accepted = await call(
    teacher,
    'POST',
    `${transfersPath}/${second.id}/accept`,
  );
  assert.deepEqual(accepted, { ...second, acceptedAt: accepted.acceptedAt });
  assert.deepEqual(await call(teacher, 'GET', transfersPath), page());
  assert.deepEqual(await getRoles(), [
    { user_id: teacher.id, role: 'admin' },
    { user_id: teacher.id, role: 'teacher' },
  ]);
  assert.deepEqual(
    await sql(
      `select id, recipient_id, action, created_at, cancelled_at, accepted_at
       from admin_changes where sender_id = $1 order by accepted_at nulls first`,
      [admin.id],
    ),
    [cancelled, accepted].map((change) => ({
      id: change.id,
      recipient_id: teacher.id,
      action: 'transfer',
      created_at: new Date(change.createdAt),
      cancelled_at:
        change.cancelledAt === null ? null : new Date(change.cancelledAt),
      accepted_at:
        change.acceptedAt === null ? null : new Date(change.acceptedAt),
    })),
  );
  assert.ok(
    cancelled.cancelledAt && accepted.acceptedAt,
    'Обе передачи завершены',
  );
}

export async function staff(call, people, sql) {
  const student = people.find(({ identifier }) => identifier === 'student1');
  const deputy = people.find(({ role }) => role === 'deputy');
  const director = people.find(({ role }) => role === 'director');
  const admin = people.find(({ role }) => role === 'admin');
  const teacher = people.find(
    ({ identifier }) => identifier === 'teacher1@school.test',
  );
  const newDeputy = people.find(
    ({ identifier }) => identifier === 'teacher10@school.test',
  );
  const newAdmin = people.find(
    ({ identifier }) => identifier === 'teacher11@school.test',
  );

  await blockStudent(call, sql, student, deputy, director);
  await appointDeputy(call, sql, newDeputy, director);
  await dismissAndRehire(call, sql, teacher, director);
  await transferAdmin(call, sql, admin, newAdmin);
}
