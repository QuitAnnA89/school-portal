import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Auth } from './auth';

describe('Auth', () => {
  let auth: Auth;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    auth = TestBed.inject(Auth);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('объединяет параллельные обновления и после 409 повторяет запрос один раз', async () => {
    const pending = [auth.restoreSession(), auth.restoreSession()];
    const refresh = { method: 'POST', url: '/api/auth/refresh' };
    http.expectOne(refresh).flush(null, { status: 409, statusText: 'Conflict' });

    const retry = await vi.waitFor(() => http.expectOne(refresh));
    retry.flush({ accessToken: 'updated' });
    expect(await Promise.all(pending)).toEqual([true, true]);
    expect(await auth.restoreSession()).toBe(true);
  });

  it('не восстанавливает старый сеанс, если ответ пришёл после выхода', async () => {
    const pending = auth.restoreSession();
    const refresh = http.expectOne('/api/auth/refresh');
    const logout = auth.logout();
    http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await logout;

    refresh.flush({ accessToken: 'expired' });
    expect(await pending).toBe(false);
    const next = auth.restoreSession();
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await next).toBe(false);
  });
});
