import assert from 'node:assert/strict';

async function updateSubjectCatalog(call, iteration) {
  const name = `Нагрузочный предмет ${iteration}`;
  const created = await call('deputy', 'POST', '/subjects', { name }, 201);
  const { id } = created;
  assert.ok(Number.isInteger(id) && id > 0, 'Справочник вернул ID предмета');

  const subjectPath = `/subjects/${id}`;
  try {
    assert.deepEqual(created, { id, name });
    const renamed = { name: `${name} после правки` };
    const updated = await call('director', 'PATCH', subjectPath, renamed, 200);
    assert.deepEqual(updated, { id, ...renamed });
  } finally {
    await call('deputy', 'DELETE', subjectPath, undefined, 204);
  }

  const subjects = await call('deputy', 'GET', '/subjects', undefined, 200);
  assert.ok(!subjects.some((subject) => subject.id === id), 'Предмет удалён');
}

async function updateSubjects(
  call,
  { classes, teacher },
  iteration,
  previousId,
) {
  await updateSubjectCatalog(call, iteration);

  const [classId] = classes;
  const path = `/classes/${classId}/subjects`;
  const subject = { id: 17, name: 'Астрономия' };
  const created = await call(
    'director',
    'POST',
    path,
    { subjectId: subject.id, lessonsPerWeek: 3 },
    201,
  );
  const { id } = created;
  assert.ok(Number.isInteger(id) && id > 0, 'Класс вернул ID назначения');

  const assignmentPath = `${path}/${id}`;
  const assignment = { id, classId, subject };
  try {
    if (previousId !== undefined) {
      assert.equal(id, previousId, 'Сохранился ID снятого назначения');
    }
    assert.deepEqual(created, {
      ...assignment,
      lessonsPerWeek: 3,
      teacher: null,
    });
    const updated = await call(
      'deputy',
      'PATCH',
      assignmentPath,
      { lessonsPerWeek: 4, teacherId: teacher },
      200,
    );
    assert.deepEqual(updated, {
      ...assignment,
      lessonsPerWeek: 4,
      teacher: {
        id: teacher,
        name: 'Анна',
        lastName: 'Учитель1',
        middleName: null,
      },
    });
  } finally {
    await call('director', 'DELETE', assignmentPath, undefined, 204);
  }

  const assignments = await call('deputy', 'GET', path, undefined, 200);
  assert.ok(
    !assignments.some(({ subject: assigned }) => assigned.id === subject.id),
    'Снятый предмет скрыт из списка класса',
  );
  return id;
}

async function updateCalendar(call, academicYearId) {
  const holiday = {
    academicYearId,
    type: 'holiday',
    name: 'День школы',
    startDate: '2027-05-17',
    endDate: '2027-05-17',
  };
  const created = await call('deputy', 'POST', '/school-breaks', holiday, 201);
  const { id } = created;
  assert.ok(Number.isInteger(id) && id > 0, 'Календарь вернул ID периода');

  const periodPath = `/school-breaks/${id}`;
  try {
    assert.deepEqual(created, { id, ...holiday });
    const patch = { type: 'vacation' };
    const updated = await call('director', 'PATCH', periodPath, patch, 200);
    assert.deepEqual(updated, { id, ...holiday, ...patch });
  } finally {
    await call('deputy', 'DELETE', periodPath, undefined, 204);
  }

  const breaksPath = `/school-breaks?academicYearId=${academicYearId}`;
  const breaks = await call('deputy', 'GET', breaksPath, undefined, 200);
  assert.ok(
    !breaks.some((period) => period.id === id),
    'Период удалён из календаря',
  );

  const termsPath = `/terms?academicYearId=${academicYearId}`;
  const before = await call('deputy', 'GET', termsPath, undefined, 200);
  assert.deepEqual(
    before.map(({ number }) => number),
    [1, 2, 3],
  );
  const terms = before.map(({ number, startDate, endDate }) => ({
    number,
    startDate,
    endDate,
  }));
  const saved = await call(
    'director',
    'PUT',
    '/terms',
    { academicYearId, terms },
    200,
  );
  assert.deepEqual(saved, before);
}

function minutesSinceMidnight(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function formatTime(minutes) {
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  return `${hours}:${String(minutes % 60).padStart(2, '0')}`;
}

async function updateBellTimes(
  call,
  { current: academicYearId, classes, sourceBell },
) {
  const [classId] = classes;
  const classIds = [classId];
  const date = '2026-09-08';
  const path = `/bell-times?academicYearId=${academicYearId}&classId=${classId}`;
  const datePath = `${path}&date=${date}`;
  const schedules = await call('deputy', 'GET', path, undefined, 200);
  const source = schedules.find(({ id }) => id === sourceBell);
  assert.ok(source, 'В исходном классе есть сетка для копирования');
  const weekly = schedules.find(
    ({ weekday, oneOff, effectiveFrom }) =>
      weekday === 'tuesday' && !oneOff && effectiveFrom === '2026-09-01',
  );
  assert.ok(weekly, 'В исходном классе есть недельная сетка вторника');

  const target = { classId, weekday: 'tuesday', effectiveFrom: date };
  const copied = await call(
    'deputy',
    'POST',
    '/bell-times/copy',
    {
      sourceId: sourceBell,
      academicYearId,
      classIds,
      weekdays: ['tuesday'],
      effectiveFrom: date,
    },
    200,
  );
  assert.deepEqual(copied, {
    academicYearId,
    days: [
      {
        ...target,
        oneOff: false,
        blocks: source.blocks.map(({ type, startTime, endTime }) => ({
          type,
          startTime,
          endTime,
        })),
      },
    ],
  });

  const lessonMinutes = 30;
  const shortened = await call(
    'deputy',
    'POST',
    '/bell-times/shorten',
    { academicYearId, date, classIds, lessonMinutes, keepLunchTime: false },
    200,
  );
  let nextStart = minutesSinceMidnight(weekly.blocks[0].startTime);
  const blocks = weekly.blocks.map(({ type, startTime, endTime }) => {
    const duration =
      type === 'lesson'
        ? lessonMinutes
        : minutesSinceMidnight(endTime) - minutesSinceMidnight(startTime);
    const start = nextStart;
    nextStart += duration;
    return {
      type,
      startTime: formatTime(start),
      endTime: formatTime(nextStart),
    };
  });
  const oneOff = { ...target, oneOff: true };
  assert.deepEqual(shortened, {
    academicYearId,
    days: [{ ...oneOff, blocks }],
  });
  assert.deepEqual(await call('deputy', 'GET', datePath, undefined, 200), [
    weekly,
  ]);

  const saved = await call('deputy', 'PUT', '/bell-times', shortened, 200);
  const [{ id }] = saved;
  assert.ok(Number.isInteger(id) && id > 0, 'Звонки вернули ID версии');
  assert.ok(
    !schedules.some((schedule) => schedule.id === id),
    'Разовая сетка получила новый ID',
  );
  try {
    let lessonNumber = 0;
    const numberedBlocks = blocks.map((block) => ({
      ...block,
      lessonNumber: block.type === 'lesson' ? ++lessonNumber : null,
    }));
    const expected = [{ id, ...oneOff, blocks: numberedBlocks }];
    assert.deepEqual(saved, expected);
    assert.deepEqual(
      await call('deputy', 'GET', datePath, undefined, 200),
      expected,
    );
  } finally {
    await call('deputy', 'DELETE', `/bell-times/${id}`, undefined, 204);
  }
  assert.deepEqual(await call('deputy', 'GET', datePath, undefined, 200), [
    weekly,
  ]);
}

export async function runWrites(call, data, iteration, previousId) {
  const [subjects, calendar, bells] = await Promise.allSettled([
    updateSubjects(call, data, iteration, previousId),
    updateCalendar(call, data.current),
    updateBellTimes(call, data),
  ]);
  if (subjects.status === 'rejected') throw subjects.reason;
  if (calendar.status === 'rejected') throw calendar.reason;
  if (bells.status === 'rejected') throw bells.reason;
  return subjects.value;
}
