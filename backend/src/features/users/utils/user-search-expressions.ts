import { users } from '@/infrastructure/db/schema/index.js';
import { or, sql, type SQLWrapper } from 'drizzle-orm';
import { lowerUserText } from './user-name-fields.js';

export function getUserSearchExpressions(search: string | undefined) {
  if (!search) {
    return { matches: undefined, rank: undefined };
  }

  const identifier = lowerUserText(
    sql`coalesce(${users.login}, ${users.email})`,
  );
  const searchIdentifier = lowerUserText(sql`${search}::text`);
  const name = lowerUserText(
    sql`concat_ws(' ', ${users.last_name}, ${users.name}, ${users.middle_name})`,
  );
  const searchName = lowerUserText(sql`${search.replace(/\s+/gu, ' ')}::text`);
  const nameWords = sql`regexp_split_to_array(translate(${name}, 'ё', 'е'), '[[:space:]]+')`;
  const searchWords = sql`string_to_array(translate(${searchName}, 'ё', 'е'), ' ')`;

  return {
    matches: or(
      sql`strpos(${identifier}, ${searchIdentifier}) > 0`,
      getNameMatch(nameWords, searchWords, false),
    ),
    rank: sql`CASE
      WHEN ${identifier} = ${searchIdentifier}
        OR ${getNameMatch(nameWords, searchWords, true)} THEN 0
      ELSE 1
    END`,
  };
}

function getNameMatch(
  nameWords: SQLWrapper,
  searchWords: SQLWrapper,
  exact: boolean,
) {
  // Для «Иванов Иван» нужны два разных слова на «иван» и хотя бы одно на «иванов».
  // Поэтому для каждого префикса считаем совпадения и в ФИО, и в запросе.
  const matchesWord = exact
    ? sql`name.word = query.word`
    : sql`starts_with(name.word, query.word)`;
  const needsWord = exact
    ? sql`required.word = query.word`
    : sql`starts_with(required.word, query.word)`;

  return sql`NOT EXISTS (
    SELECT 1
    FROM unnest(${searchWords}) AS query(word)
    WHERE (SELECT count(*) FROM unnest(${nameWords}) AS name(word) WHERE ${matchesWord})
        < (SELECT count(*) FROM unnest(${searchWords}) AS required(word) WHERE ${needsWord})
  )`;
}
