export const UNIQUE_MESSAGES: Record<string, string | undefined> = {
  users_email_unique: 'Пользователь с таким email уже существует',
  users_login_unique: 'Пользователь с таким логином уже существует',
  one_director: 'Директор уже назначен',
  refresh_tokens_one_active_per_session:
    'У этой сессии уже есть действующий refresh-токен',
};

export const CHECK_MESSAGES: Record<string, string | undefined> = {
  users_email_not_empty: 'Email не может быть пустым',
  users_email_trimmed: 'Email не должен начинаться или заканчиваться пробелами',
  users_login_not_empty: 'Логин не может быть пустым',
  users_login_format:
    'Логин может содержать только строчные латинские буквы, цифры и точку',
  users_one_identifier:
    'У пользователя должен быть указан только email или только логин',
  sessions_expires_after_created:
    'Срок действия сессии должен быть позже времени её создания',
  sessions_last_activity_range:
    'Время последней активности должно быть не раньше создания и раньше истечения сессии',
  sessions_revoked_after_created:
    'Время завершения сессии не может быть раньше её создания',
};
