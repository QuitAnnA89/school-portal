export const UNIQUE_MESSAGES: Record<string, string | undefined> = {
  password_reset_tokens_one_open: 'Уже есть запрос на восстановление пароля',
  password_reset_tokens_token_hash_unique:
    'Уже есть такая ссылка восстановления пароля',
  password_reset_tokens_id_user_id_unique:
    'Уже есть такой запрос на восстановление пароля',
  email_verification_tokens_one_open: 'Уже есть запрос на подтверждение почты',
  email_verification_tokens_token_hash_unique:
    'Уже есть такая ссылка подтверждения',
  email_verification_tokens_id_user_id_unique:
    'Уже есть такой запрос на подтверждение почты',
  account_blocks_one_open_per_user: 'Вход уже заблокирован',
  admin_changes_one_pending_per_sender:
    'Уже есть ожидающая передача полномочий',
  academic_years_start_year_unique: 'Такой год уже создан',
  one_draft_year: 'Черновик учебного года уже есть, второй создать нельзя',
  one_current_year: 'Текущий учебный год уже есть',
  bell_schedules_class_day_date_one_off_unique:
    'Расписание звонков для этого класса, дня недели и даты уже существует',
  classes_number_year_unique:
    'Класс с таким номером в этом учебном году уже есть',
  classes_homeroom_teacher_year_unique:
    'Этот учитель уже классный руководитель другого класса в этом учебном году',
  subjects_name_unique: 'Предмет с таким именем существует',
  class_subjects_class_id_subject_id_unique:
    'Такой предмет уже есть в этом классе',
  class_students_student_id_start_date_unique: 'Ученик уже зачислен в класс',
  student_withdrawals_one_unresolved_per_period:
    'Выбытие ученика уже оформлено',
  staff_dismissals_id_user_id_unique: 'Такое увольнение уже существует',
  staff_rehires_dismissal_id_unique: 'Сотрудник уже принят на работу',
  grade_types_name_unique: 'Тип оценки с таким названием уже есть',
  terms_academic_year_id_number_unique:
    'Триместр с таким номером в этом учебном году уже есть',
  users_email_unique: 'Пользователь с таким email уже существует',
  users_login_unique: 'Пользователь с таким логином уже существует',
  users_roles_user_id_role_pk: 'У пользователя уже есть эта роль',
  parent_students_parent_id_student_id_pk: 'Ребёнок уже привязан к родителю',
  one_director: 'Директор уже назначен',
  refresh_tokens_one_active_per_session:
    'У этой сессии уже есть действующий refresh-токен',
};

export const FOREIGN_KEY_MESSAGES: Record<string, string | undefined> = {
  account_blocks_user_id_users_id_fk: 'Пользователь не найден',
  account_blocks_blocked_by_users_id_fk: 'Автор блокировки не найден',
  account_blocks_unblocked_by_users_id_fk: 'Автор снятия блокировки не найден',
  admin_changes_sender_id_users_id_fk: 'Отправитель не найден',
  admin_changes_recipient_id_users_id_fk: 'Пользователь не найден',
  class_subjects_subject_id_subjects_id_fk: 'Предмет не найден',
  email_jobs_user_id_users_id_fk: 'Пользователь не найден',
  email_jobs_verification_owner_fk: 'Запрос на подтверждение почты не найден',
  email_jobs_reset_owner_fk: 'Запрос на восстановление пароля не найден',
  password_reset_tokens_user_id_users_id_fk: 'Пользователь не найден',
  email_verification_tokens_user_id_users_id_fk: 'Пользователь не найден',
  email_verification_tokens_requested_by_users_id_fk: 'Автор запроса не найден',
  staff_dismissals_user_id_users_id_fk: 'Сотрудник не найден',
  staff_dismissals_dismissed_by_users_id_fk: 'Автор увольнения не найден',
  staff_rehires_dismissal_user_fk: 'Увольнение не найдено',
  staff_rehires_rehired_by_users_id_fk: 'Автор повторного приёма не найден',
};

export const CHECK_MESSAGES: Record<string, string | undefined> = {
  users_verified_email_present: 'Для отметки о подтверждении нужен адрес почты',
  email_verification_tokens_email_normalized: 'Недопустимый адрес почты',
  email_verification_tokens_hash_format: 'Недопустимый формат хеша ссылки',
  email_verification_tokens_time: 'Недопустимое время подтверждения почты',
  email_jobs_verification_kind:
    'Тип почтового задания не соответствует связанному запросу',
  password_reset_tokens_email_normalized: 'Недопустимый адрес почты',
  password_reset_tokens_hash_format: 'Недопустимый формат хеша ссылки',
  password_reset_tokens_time: 'Недопустимое время восстановления пароля',
  account_blocks_no_self_block: 'Нельзя заблокировать собственный вход',
  account_blocks_no_self_unblock: 'Нельзя снять собственную блокировку',
  account_blocks_unblock_pair: 'Для снятия блокировки укажите автора и время',
  account_blocks_chronology:
    'Время снятия блокировки не может быть раньше времени блокировки',
  admin_changes_distinct_users:
    'Отправитель и получатель должны быть разными пользователями',
  admin_changes_action_state: 'Недопустимое состояние изменения полномочий',
  admin_changes_chronology:
    'Время решения не может быть раньше создания предложения',
  email_jobs_expiry_after_creation:
    'Задание должно истекать после времени его создания',
  email_jobs_attempts_range: 'Недопустимое число попыток отправки',
  email_jobs_pending_next_attempt:
    'Время следующей попытки требуется для ожидающего задания',
  email_jobs_processing_lease: 'Аренда требуется для задания в обработке',
  email_jobs_sent_time: 'Недопустимое время отправки письма',
  email_jobs_status_error_code:
    'Причина ошибки не соответствует состоянию задания',
  academic_years_start_year_range: 'Год начала должен быть от 2001 до 2100',
  academic_years_max_class_number_range:
    'Номер выпускного класса должен быть от 1 до 11',
  classes_class_number_range: 'Номер класса должен быть от 1 до 11',
  class_students_end_after_start:
    'Дата окончания не может быть раньше даты начала',
  student_withdrawals_resolution_pair:
    'Для разрешения выбытия укажите автора и время',
  student_withdrawals_new_period_requires_resolution:
    'Повторный приём требует разрешения выбытия и нового периода',
  staff_dismissals_removed_roles: 'У сотрудника нет рабочих ролей',
  staff_dismissals_no_self_dismissal: 'Нельзя уволить себя',
  staff_rehires_granted_roles: 'Укажите рабочую роль сотрудника',
  staff_rehires_no_self_rehire: 'Нельзя принять себя на работу',
  terms_number_range: 'Номер триместра должен быть от 1 до 3',
  terms_start_date_less_than_end_date:
    'Начало триместра должно быть раньше его конца',
  school_breaks_end_after_start:
    'Дата окончания не может быть раньше даты начала',
  school_breaks_name_length:
    'Название периода должно быть от 1 до 100 символов',
  school_breaks_name_trimmed:
    'Название периода не должно начинаться или заканчиваться пробелами',
  bell_schedules_weekday_school_days:
    'Звонки можно настроить с понедельника по пятницу',
  bell_schedules_one_off_weekday_matches_date:
    'День недели разового расписания звонков должен совпадать с датой',
  bell_blocks_position_range: 'Позиция блока должна быть от 1 до 100',
  bell_blocks_start_time_less_than_end_time:
    'Начало блока должно быть раньше его конца',
  bell_blocks_time_minute_precision:
    'Время начала и конца блока задаётся с точностью до минуты',
  bell_blocks_end_time_before_midnight: 'Блок должен закончиться до 24:00',
  teacher_working_days_weekday_school_days:
    'Рабочие дни учителя можно выбрать с понедельника по пятницу',
  class_subjects_lessons_per_week_range:
    'Уроков в неделю должно быть от 1 до 20',
  grade_types_weight_greater_than_zero: 'Неправильно задан вес оценки',
  subjects_name_length: 'Название предмета должно быть от 1 до 100 символов',
  subjects_name_trimmed:
    'Название предмета не должно начинаться или заканчиваться пробелами',
  users_email_not_empty: 'Email не может быть пустым',
  users_email_trimmed: 'Email не должен начинаться или заканчиваться пробелами',
  users_login_not_empty: 'Логин не может быть пустым',
  users_login_format:
    'Логин может содержать только строчные латинские буквы, цифры и точку',
  users_one_identifier:
    'У пользователя должен быть указан только email или только логин',
  users_roles_deputy_dates: 'Срок роли завуча указан неверно',
  deputy_appointments_distinct_actor: 'Нельзя назначить завучем себя',
  deputy_appointments_distinct_previous:
    'Прежний завуч и преемник должны быть разными пользователями',
  deputy_appointments_dates: 'Срок назначения завуча указан неверно',
  parent_students_distinct_users:
    'Родитель и ученик должны быть разными пользователями',
  sessions_expires_after_created:
    'Срок действия сессии должен быть позже времени её создания',
  sessions_last_activity_range:
    'Время последней активности должно быть не раньше создания и раньше истечения сессии',
  sessions_revoked_after_created:
    'Время завершения сессии не может быть раньше её создания',
};
