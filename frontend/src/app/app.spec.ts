import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from './app.routes';

function setInputValue(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Вход в портал', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let form: HTMLFormElement;
  let identifier: HTMLInputElement;
  let password: HTMLInputElement;

  function element<T extends Element>(selector: string): T {
    const found = harness.routeNativeElement?.querySelector<T>(selector);
    if (!found) {
      throw new Error(`Элемент не найден: ${selector}`);
    }
    return found;
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter(routes)],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create('/login');
    form = element('form');
    identifier = element('#identifier');
    password = element('#password');
  });

  afterEach(() => http.verify());

  it('при двойной отправке входит один раз и показывает профиль ученика', async () => {
    setInputValue(identifier, ' orlov.m ');
    setInputValue(password, ' x ');
    element<HTMLInputElement>('input[type=checkbox]').click();

    form.dispatchEvent(new Event('submit'));
    form.dispatchEvent(new Event('submit'));
    harness.detectChanges();

    const login = http.expectOne({ method: 'POST', url: '/api/auth/login' });
    expect(login.request.body).toEqual({
      identifier: 'orlov.m',
      password: ' x ',
      rememberMe: true,
    });
    expect(element<HTMLFieldSetElement>('fieldset').disabled).toBe(true);

    login.flush({ accessToken: 'test' });
    await expect.poll(() => TestBed.inject(Router).url).toBe('/profile');
    await harness.fixture.whenStable();

    const profile = http.expectOne({ method: 'GET', url: '/api/users/me' });
    expect(profile.request.headers.get('Authorization')).toBe('Bearer test');
    profile.flush({
      id: '460c55cf-aa4a-4c36-ab66-71f112ab9ea7',
      email: null,
      login: 'orlov.m',
      name: 'Максим',
      middleName: null,
      lastName: 'Орлов',
      roles: ['student'],
    });
    await expect.poll(() => harness.routeNativeElement?.textContent).toContain('Орлов Максим');
  });

  it('при логине из пробелов возвращает фокус в поле без запроса', () => {
    setInputValue(identifier, '   ');
    setInputValue(password, 'pass');
    form.requestSubmit();
    harness.detectChanges();
    expect(document.activeElement).toBe(identifier);
    expect(element('[role=alert]').textContent).toBe('Введите логин или email и пароль.');
  });

  it('показывает и скрывает пароль без отправки формы', () => {
    setInputValue(identifier, 'orlov.m');
    setInputValue(password, 'pass');
    const toggle = element<HTMLButtonElement>('[aria-controls=password]');
    expect(password.type).toBe('password');
    toggle.click();
    harness.detectChanges();
    expect(password.type).toBe('text');
    toggle.click();
    harness.detectChanges();
    expect(password.type).toBe('password');
  });

  it('после отказа позволяет исправить пароль и повторить вход по email', async () => {
    setInputValue(identifier, 'parent@school.test');
    setInputValue(password, 'wrong');
    form.requestSubmit();
    http.expectOne('/api/auth/login').flush(null, { status: 401, statusText: 'Unauthorized' });
    await expect
      .poll(() => form.querySelector('[role=alert]')?.textContent)
      .toBe('Неверный логин или пароль.');

    setInputValue(password, 'correct');
    harness.detectChanges();
    expect(form.querySelector('[role=alert]')).toBeNull();
    element<HTMLButtonElement>('button[type=submit]').click();
    const retry = http.expectOne({ method: 'POST', url: '/api/auth/login' });
    expect(retry.request.body).toEqual({
      identifier: 'parent@school.test',
      password: 'correct',
      rememberMe: false,
    });
    retry.flush(null, { status: 503, statusText: 'Unavailable' });
    await expect
      .poll(() => form.querySelector('[role=alert]')?.textContent)
      .toBe('Не удалось войти. Попробуйте ещё раз.');
  });

  it('показывает предупреждение о лимите и остаётся на форме входа без повтора', async () => {
    setInputValue(identifier, 'parent@school.test');
    setInputValue(password, 'wrong');
    form.requestSubmit();
    http.expectOne({ method: 'POST', url: '/api/auth/login' }).flush(
      { message: 'Произвольное сообщение сервера' },
      {
        status: 429,
        statusText: 'Too Many Requests',
      },
    );

    await expect
      .poll(() => form.querySelector('[role=alert]')?.textContent)
      .toBe('Слишком много попыток входа. Повторите через минуту.');
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/login');
  });
});
