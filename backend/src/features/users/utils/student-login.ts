const russianLetters: Record<string, string | undefined> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

function transliterate(letters: string): string {
  let result = '';
  for (const letter of letters.toLowerCase()) {
    const latin = /^[a-z]$/.test(letter) ? letter : russianLetters[letter];
    if (latin === undefined) {
      return '';
    }

    result += latin;
  }
  return result;
}

export function getStudentLoginBase(
  name: string,
  lastName: string,
): string | null {
  const [firstLetter = ''] = name.normalize();
  const initial = transliterate(firstLetter);
  const surname = transliterate(
    lastName.normalize().replace(/[\s\u2010\u2011-]/g, ''),
  );

  return surname && initial ? `${surname}.${initial}` : null;
}
