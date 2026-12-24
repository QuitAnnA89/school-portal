import assert from 'node:assert/strict';
import { seed as seedSchool } from '../seed.mjs';

export async function seed(db) {
  const { password, people: school, data } = await seedSchool(db);
  const sql = async (text, args) => (await db.$client.query(text, args)).rows;
  // 1–140 учатся, 141–260 выпустились, 261–267 выбыли, 268 ещё без класса,
  // 269–276 зачислены на следующий год. У выпускников отдельные родители.
  await sql(`
    with added as (
      insert into users(email,login,password_hash,name,last_name)
      select case when n>276 then 'parent'||(n-96)||'@school.test' end,
             case when n<=276 then 'student'||n end, password_hash,'Анна','Тест'||n
      from generate_series(141,396) n cross join users where login='student1'
      returning id,login
    )
    insert into users_roles(user_id,role)
      select id,(case when login is null then 'parent' else 'student' end)::roles from added;
    -- Сохраняем исходную карточку student1 для сценария блокировки.
    update users set last_name=(array['Соколова','Петрова','Орлова','Лебедева','Смирнова'])[1+substring(login from 8)::int%5],
      name=(array['Анна','Мария','Ирина'])[1+substring(login from 8)::int%3]
      where login<>'student1';
    insert into classes(class_number, academic_year_id)
      select n,id from academic_years cross join generate_series(1,7) n where status='draft';

    with cohort as (
      select id,substring(login from 8)::int n from users where login is not null
    )
    insert into class_students(class_id,student_id,start_date,end_date)
      select c.id,s.id,make_date(y.start_year,9,1),
        case when y.status='closed' then make_date(y.start_year+1,8,31)
          when s.n between 261 and 267 then date '2026-10-31' end
      from cohort s cross join classes c join academic_years y on c.academic_year_id=y.id
      where (s.n<=260 and y.status<>'draft' and c.class_number=(s.n-1)/20+1+y.start_year-2026)
        or (s.n between 261 and 267 and y.status='current' and c.class_number=s.n-260)
        or (s.n>=269 and y.status='draft' and c.class_number=1);
    insert into student_withdrawals(class_student_id,withdrawal_date,created_by)
      select cs.id,cs.end_date+1,u.id from class_students cs cross join users u
      where cs.end_date='2026-10-31' and u.email='deputy1@school.test';

    with family as (
      select n parent,n child from generate_series(1,140) n
      union all select n+140,n from generate_series(1,40) n
      union all select n,n+20 from generate_series(1,20) n
      union all select n+40,n from generate_series(141,260) n
      union all select n-200,n from generate_series(261,267) n
    )
    insert into parent_students(parent_id,student_id)
      select p.id,s.id from family f join users p on p.email='parent'||f.parent||'@school.test'
      join users s on s.login='student'||f.child;
    analyze;
  `);
  const [size] = await sql(`select (select count(*)::int from users) users,
      (select count(*)::int from class_students) periods,
      (select count(*)::int from parent_students) links,
      (select count(*)::int from student_withdrawals) withdrawals,
      (select count(*)::int from sessions where expires_at<=now()) expired`);
  assert.deepEqual(size, {
    users: 599,
    periods: 995,
    links: 327,
    withdrawals: 7,
    expired: 3430,
  });
  const parents =
    await sql(`select id,email identifier,last_name as "lastName",'parent' role from users
    where email like 'parent%@school.test' order by length(email),email limit 117`);
  const people = [
    ...school.slice(0, 3),
    ...parents,
    ...school.filter((p) =>
      [
        'student1',
        'teacher1@school.test',
        'teacher10@school.test',
        'teacher11@school.test',
      ].includes(p.identifier),
    ),
  ];
  assert.equal(new Set(people.map((p) => p.id)).size, 124);
  const students =
    await sql(`select id, name,last_name as "lastName", middle_name as "middleName"
    from users where login is not null order by substring(login from 8)::int`);
  const draftClasses = (
    await sql(
      'select id from classes where academic_year_id=$1 order by class_number',
      [data.draft],
    )
  ).map((c) => c.id);
  return { password, people, data: { ...data, students, draftClasses, size } };
}
