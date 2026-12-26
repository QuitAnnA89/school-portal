import { HttpErrorResponse } from '@angular/common/http';

export function getLoginErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    switch (error.status) {
      case 400:
        return 'Проверьте формат логина или email и длину пароля.';
      case 401:
        return 'Неверный логин или пароль.';
      case 429:
        return 'Слишком много попыток входа. Повторите через минуту.';
    }
  }
  return 'Не удалось войти. Попробуйте ещё раз.';
}
