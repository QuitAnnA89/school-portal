import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../dist/common/security/index.js';
import { SchoolSeedRepository } from '../dist/scripts/school/index.js';

// База создаётся заново для каждого запуска. Порядок ролей задаёт состав групп 10, 30, 60 и 120.
export async function seed(db) {
  const sql = async (text, args) => (await db.$client.query(text, args)).rows;
  const password = randomBytes(18).toString('hex');
  await new SchoolSeedRepository(db).seed();
  const [{ id }] = await sql(
    "insert into subjects(name) values ('Астрономия') returning id",
  );
  assert.equal(id, 17);
  await sql(
    `
    with people as (
      select role,n,role||n as label from (values
        ('director',1),('deputy',1),('admin',1),('teacher',20),('student',140),('parent',180)
      ) as groups(role,num) cross join lateral generate_series(1,num) n
    ), created as (
      insert into users(email,login,password_hash,name,last_name)
      select case when role <> 'student' then label||'@school.test' end,
        case when role = 'student' then label end, $1,'Анна',
        case when role='teacher' then 'Учитель'||n else 'Тест'||n end
      from people returning id,email,login
    )
    insert into users_roles(user_id,role)
    select id,role::roles from created join people on coalesce(login,split_part(email,'@',1))=label
  `,
    [await hashPassword(password)],
  );
  const users = await sql(`select id,role,coalesce(login,email) as identifier
    from users join users_roles on id=user_id order by length(coalesce(login,email)), coalesce(login,email)`);
  const take = (role, n) => users.filter((u) => u.role === role).slice(0, n);
  const students = take('student', 60);
  const parents = take('parent', 45);
  const family = Array.from({ length: 15 }, () => [
    ...students.splice(0, 4),
    ...parents.splice(0, 3),
  ]).flat();
  const people = [
    ...take('deputy', 1),
    ...take('director', 1),
    ...take('admin', 1),
  ];
  const teachers = take('teacher', 12);
  for (let i = 0; i < 117; i++) {
    if (i < 48 && i % 4 === 0) people.push(teachers.shift());
    else people.push(family.shift());
  }
  assert.equal(new Set(people.map((u) => u.id)).size, 120);
  const teacher = take('teacher', 1)[0].id;

  await sql(`
    insert into sessions(user_id,created_at,last_activity_at,expires_at)
      select id,now()-interval '31 days', now()-interval '29 days', now()-interval '1 day'
      from users cross join generate_series(1,10);
    insert into teacher_working_days(teacher_id,weekday)
      select user_id,day from users_roles,unnest(enum_range('monday'::weekdays,'friday'::weekdays)) day
      where role='teacher';
    insert into academic_years(start_year,status,max_class_number)
      select y,(case when y=2027 then 'draft' when y=2026 then 'current' else 'closed' end)::academic_year_statuses,7
      from generate_series(2020,2027) y;
    insert into classes(class_number,academic_year_id,homeroom_teacher_id)
      select n,y.id,u.id from academic_years y cross join generate_series(1,7) n
      join users u on u.email='teacher'||n||'@school.test' where y.status<>'draft';
    insert into class_subjects(class_id,subject_id,teacher_id,lessons_per_week)
      select c.id,s.id,u.id,1+((s.id+y.start_year)%3) from classes c join academic_years y on c.academic_year_id=y.id
      cross join subjects s join users u on u.email='teacher'||s.id||'@school.test' where s.id<=16;
    insert into terms(academic_year_id,number,start_date,end_date)
      select id,n,make_date(start_year+dy,m,d),make_date(start_year+ey,em,ed) from academic_years
      cross join (values (1,0,9,1,0,11,20),(2,0,11,21,1,2,20),(3,1,2,21,1,5,31)) t(n,dy,m,d,ey,em,ed)
      where status<>'draft';
    insert into school_breaks(academic_year_id,type,name,start_date,end_date)
      select id,'vacation',label,make_date(start_year+dy,m,d),make_date(start_year+dy,m,d)+6 from academic_years
      cross join (values ('Осенние',0,10,20),('Зимние',1,1,1),('Весенние',1,3,20)) b(label,dy,m,d)
      where status<>'draft';
    insert into bell_schedules(class_id,weekday,effective_from)
      select c.id,day,make_date(start_year,9,1)+v*28 from classes c join academic_years y on c.academic_year_id=y.id
      cross join unnest(enum_range('monday'::weekdays,'friday'::weekdays)) day cross join generate_series(0,7) v;
    insert into bell_blocks(schedule_id,position,type,start_time,end_time)
      select s.id,p,(case when p=13 then 'extra' when p=6 then 'lunch' when p%2=0 then 'break' else 'lesson' end)::bell_block_types,
        t, t+interval '1 minute'*(case when p=6 then 20 when p%2=0 then 10 else 40 end)
      from bell_schedules s join classes c on s.class_id=c.id join academic_years y on y.id=c.academic_year_id
      cross join generate_series(1,13) p
      cross join lateral (select time '08:00'+interval '1 minute'*
        (((p-1)/2)*50 + (1-p%2)*40 + (case when p>6 then 10 else 0 end) + (y.start_year%2)*5) t) slots;
    analyze;
  `);
  const [archive, current, draft] = (
    await sql(
      'select id from academic_years where start_year>=2025 order by start_year',
    )
  ).map((y) => y.id);
  const classes = (
    await sql(
      'select id from classes where academic_year_id=$1 order by class_number',
      [current],
    )
  ).map((c) => c.id);
  const [{ id: sourceBell }] = await sql(
    "select id from bell_schedules where class_id=$1 and weekday='monday' order by effective_from limit 1",
    [classes[0]],
  );
  return {
    password,
    people,
    data: { current, draft, archive, teacher, classes, sourceBell },
  };
}
