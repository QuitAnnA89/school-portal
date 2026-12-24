import assert from 'node:assert/strict';

const path = '/academic-years/start-next';

export async function preview(
  call,
  { current, draft, students, draftClasses },
  extra,
) {
  const plan = await call('director', 'POST', path + '/preview', {
    currentYearId: current,
  });
  assert.equal(plan.currentYearId, current);
  assert.equal(plan.draftYearId, draft);
  assert.match(plan.previewToken, /^[a-f0-9]{64}$/);
  assert.deepEqual(plan.unassigned, []);
  assert.deepEqual(
    plan.classes,
    draftClasses.map((id, i) => ({
      id,
      classNumber: i + 1,
      studentCount: extra && i === 2 ? 21 : 20,
    })),
  );
  const expected = students
    .slice(0, 120)
    .map((s, i) => [s.id, 2 + Math.floor(i / 20)]);
  if (extra) expected.push([students[267].id, 3]);
  assert.deepEqual(
    plan.transfers.map((s) => [s.studentId, s.toClassNumber]).sort(),
    expected.sort(),
  );
  assert.ok(
    plan.transfers.every((s) => s.toClassNumber === s.fromClassNumber + 1),
  );
  assert.deepEqual(
    plan.graduates.map((s) => s.studentId).sort(),
    students
      .slice(120, 140)
      .map((s) => s.id)
      .sort(),
  );
  return plan;
}

export async function promote(call, data, sql, previous) {
  const { current, draft } = data;
  const start = (actor, plan, status) =>
    call(
      actor,
      'POST',
      path,
      { currentYearId: current, previewToken: plan.previewToken },
      status,
    );
  const updated = await preview(call, data, true);
  assert.notEqual(updated.previewToken, previous.previewToken);
  assert.deepEqual(await start('deputy', previous, 409), {
    statusCode: 409,
    message: 'Подтвердите актуальный состав классов',
    error: 'Conflict',
    preview: updated,
  });
  assert.deepEqual(
    await sql("select id from academic_years where status='current'"),
    [{ id: current }],
  );

  const responses = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      start(i % 2 ? 'director' : 'deputy', updated, [200, 409]),
    ),
  );
  const successes = responses.filter((r) => r.current);
  assert.equal(successes.length, 1);
  assert.deepEqual(successes[0], {
    current: { id: draft, startYear: 2027, maxClassNumber: 7 },
    draft: { id: successes[0].draft.id, startYear: 2028, maxClassNumber: 7 },
  });
  for (const r of responses.filter((r) => !r.current))
    assert.deepEqual(r, {
      statusCode: 409,
      message: 'Указанный учебный год больше не текущий',
      error: 'Conflict',
    });
  const graduates = await call(
    'director',
    'GET',
    '/student-archive?status=graduated',
  );
  assert.equal(graduates.total, 140);
  const actual = await sql(
    `select cs.student_id,c.class_number from class_students cs join classes c on c.id=cs.class_id
    where c.academic_year_id=$1 and c.class_number>1 and start_date='2027-09-01' and end_date is null`,
    [draft],
  );
  assert.deepEqual(
    actual.map((r) => [r.student_id, r.class_number]).sort(),
    updated.transfers.map((s) => [s.studentId, s.toClassNumber]).sort(),
  );
  const years =
    await sql(`select y.start_year,y.status,count(cs.id)::int periods,
    count(*) filter(where cs.end_date=make_date(y.start_year+1,8,31))::int closed,
    count(cs.id) filter(where cs.end_date is null)::int open,
    count(cs.id) filter(where c.class_number=1 and cs.start_date='2027-09-01')::int starters
    from academic_years y left join classes c on c.academic_year_id=y.id left join class_students cs on cs.class_id=c.id
    where y.start_year>=2026 group by y.id order by y.start_year`);
  assert.deepEqual(years.map(Object.values), [
    [2026, 'closed', 149, 141, 0, 0],
    [2027, 'current', 141, 0, 141, 20],
    [2028, 'draft', 0, 0, 0, 0],
  ]);
  const [counts] = await sql(`select (select count(*)::int from users) users,
    (select count(*)::int from parent_students) links,
    (select count(*)::int from student_withdrawals where resolved_at is null) withdrawals,
    (select count(*)::int from class_students where end_date is null) open`);
  assert.deepEqual(counts, {
    users: 623,
    links: 339,
    withdrawals: 7,
    open: 141,
  });
  return {
    years,
    ...counts,
    transfers: actual.length,
    graduates: graduates.total - 120,
  };
}
