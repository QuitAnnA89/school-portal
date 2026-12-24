import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// Завуч и директор одновременно оформляют по шесть семей в будущий первый класс.
export async function intake(call, { draftClasses }, sql) {
  async function register(actor, lastName, base) {
    const child = { name: 'Михаил', lastName };
    for (let i = 1; i <= 6; i++) {
      const { login } = await call(
        actor,
        'POST',
        '/users/students/suggest-login',
        child,
      );
      assert.equal(login, base + (i === 1 ? '' : i));
      const email = login + '@school.test';
      const [student, parent] = await Promise.all([
        call(
          actor,
          'POST',
          '/users/students',
          {
            ...child,
            login,
            password: randomBytes(16).toString('hex'),
            classId: draftClasses[0],
            startDate: '2027-09-01',
          },
          201,
        ),
        call(
          'admin',
          'POST',
          '/users/adults',
          {
            name: 'Ирина',
            lastName: lastName + 'а',
            email,
            role: 'parent',
            password: randomBytes(16).toString('hex'),
          },
          201,
        ),
      ]);
      assert.deepEqual(student, {
        id: student.id,
        ...child,
        login,
        middleName: null,
        email: null,
        roles: ['student'],
      });
      assert.deepEqual(parent, {
        id: parent.id,
        name: 'Ирина',
        lastName: lastName + 'а',
        email,
        login: null,
        middleName: null,
        roles: ['parent'],
      });
      const path = '/users/' + parent.id + '/children';
      assert.deepEqual(
        await call(actor, 'POST', path, { studentId: student.id }, 201),
        { parentId: parent.id, studentId: student.id },
      );
      if (i === 1 && actor === 'deputy') {
        await call(
          'director',
          'DELETE',
          path + '/' + student.id,
          undefined,
          204,
        );
        assert.deepEqual(await call(actor, 'GET', path), []);
        assert.deepEqual(
          await call('director', 'POST', path, { studentId: student.id }, 201),
          { parentId: parent.id, studentId: student.id },
        );
        const roles = await Promise.all(
          ['deputy', 'admin'].map((user) =>
            call(
              user,
              'POST',
              '/users/' + parent.id + '/roles',
              { role: 'teacher' },
              [201, 409],
            ),
          ),
        );
        assert.deepEqual(
          roles.find((r) => r.id),
          { ...parent, roles: ['teacher', 'parent'] },
        );
        assert.deepEqual(
          roles.find((r) => r.statusCode),
          {
            statusCode: 409,
            message: 'У пользователя уже есть эта роль',
            error: 'Conflict',
          },
        );
        assert.deepEqual(
          await sql(
            'select count(*)::int days from teacher_working_days where teacher_id=$1',
            [parent.id],
          ),
          [{ days: 5 }],
        );
      }
    }
  }
  await Promise.all([
    register('deputy', 'Орлов', 'orlov.m'),
    register('director', 'Иванов', 'ivanov.m'),
  ]);
  assert.deepEqual(
    await sql(
      `select count(distinct s.id)::int students, count(distinct p.id)::int parents
     from class_students cs join users s on s.id=cs.student_id join parent_students f on f.student_id=s.id
     join users p on p.id=f.parent_id and p.email=s.login||'@school.test'
     where cs.class_id=$1 and cs.start_date='2027-09-01'`,
      [draftClasses[0]],
    ),
    [{ students: 12, parents: 12 }],
  );
}

export async function enroll(call, { classes, draftClasses, students }, sql) {
  const student = students[267];
  const studentId = student.id;
  const [wrong, classId] = classes;
  const startDate = '2027-01-15';
  assert.deepEqual(
    await call(
      'admin',
      'POST',
      `/classes/${draftClasses[0]}/students`,
      { studentId, startDate: '2027-09-01' },
      403,
    ),
    { statusCode: 403, message: 'Forbidden resource', error: 'Forbidden' },
  );
  const path = `/classes/${wrong}/students`;
  const created = await call(
    'admin',
    'POST',
    path,
    { studentId, startDate },
    201,
  );
  assert.deepEqual(created, {
    id: created.id,
    studentId,
    classId: wrong,
    startDate,
    endDate: null,
  });
  const corrections = await Promise.all(
    ['director', 'deputy'].map((actor) =>
      call(
        actor,
        'PATCH',
        path + '/' + created.id,
        { targetClassId: classId, expectedYearStatus: 'current' },
        [200, 409],
      ),
    ),
  );
  const corrected = { ...created, classId };
  assert.deepEqual(
    corrections.find((r) => r.id),
    corrected,
  );
  assert.deepEqual(
    corrections.find((r) => r.statusCode),
    {
      statusCode: 409,
      message: 'Зачисление изменилось. Обновите состав класса',
      error: 'Conflict',
    },
  );
  assert.deepEqual(
    await sql('select id,class_id from class_students where student_id=$1', [
      studentId,
    ]),
    [{ id: created.id, class_id: classId }],
  );

  const withdrawals = '/student-withdrawals';
  async function withdraw() {
    const body = { studentId, withdrawalDate: '2027-01-16' };
    const preview = await call(
      'deputy',
      'POST',
      withdrawals + '/preview',
      body,
    );
    assert.deepEqual(preview, {
      student,
      enrollmentId: created.id,
      classId,
      classNumber: 2,
      startDate,
      withdrawalDate: body.withdrawalDate,
      endDate: startDate,
      parents: [],
      previewToken: preview.previewToken,
    });
    assert.match(preview.previewToken, /^[a-f0-9]{64}$/);
    const result = await call(
      'deputy',
      'POST',
      withdrawals,
      { ...body, previewToken: preview.previewToken },
      201,
    );
    assert.deepEqual(result, {
      id: result.id,
      ...body,
      enrollmentId: created.id,
      classId,
      startDate,
      endDate: startDate,
    });
    return result;
  }
  const mistake = await withdraw();
  assert.deepEqual(
    await call('director', 'POST', withdrawals + '/' + mistake.id + '/cancel'),
    corrected,
  );
  const departure = await withdraw();
  const list = await call(
    'director',
    'GET',
    withdrawals + '?classId=' + classId,
  );
  assert.equal(list.length, 2);
  const { name, lastName, middleName } = student;
  assert.deepEqual(
    list.find((w) => w.studentId === studentId),
    { ...departure, name, lastName, middleName },
  );
  const archived = await call(
    'deputy',
    'GET',
    '/student-archive?status=withdrawn&search=student268',
  );
  assert.equal(archived.total, 1);
  assert.equal(archived.items[0].lastPeriod.withdrawalId, departure.id);
  const back = { classId, startDate: '2027-02-10' };
  const returned = await call(
    'director',
    'POST',
    withdrawals + '/' + departure.id + '/readmit',
    back,
    201,
  );
  assert.deepEqual(returned, {
    id: returned.id,
    ...back,
    studentId,
    endDate: null,
  });
  assert.notEqual(returned.id, created.id);
  assert.deepEqual(
    await sql(
      `select id,class_id,start_date::text,end_date::text from class_students where student_id=$1 order by start_date`,
      [studentId],
    ),
    [
      {
        id: created.id,
        class_id: classId,
        start_date: startDate,
        end_date: startDate,
      },
      {
        id: returned.id,
        class_id: classId,
        start_date: back.startDate,
        end_date: null,
      },
    ],
  );
}
