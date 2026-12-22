import type { Role } from '@/infrastructure/db/schema/index.js';
import type { Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { Roles } from '../decorators/index.js';
import type { JwtPayload } from '../interfaces/index.js';
import { RolesGuard } from './roles.guard.js';

class TestController {
  withoutRoles(this: void) {}

  @Roles('director')
  withMethodRoles(this: void) {}
}

@Roles('teacher')
class TestControllerWithRoles {
  withClassRoles(this: void) {}

  @Roles('deputy')
  withMethodRoles(this: void) {}
}

function createContext(
  controller: Type,
  handler: () => void,
  roles?: Role[],
): ExecutionContextHost {
  const user: JwtPayload | undefined =
    roles === undefined
      ? undefined
      : { sub: 'user-id', sid: 'session-id', roles };
  return new ExecutionContextHost([{ user }], controller, handler);
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  describe('canActivate', () => {
    it('пропускает запрос без пользователя на маршрут без @Roles', () => {
      const context = createContext(
        TestController,
        TestController.prototype.withoutRoles,
      );

      expect(guard.canActivate(context)).toBe(true);
    });

    it.each<[string, Role[] | undefined, boolean]>([
      ['отклоняет запрос без пользователя', undefined, false],
      ['пропускает при совпадении одной роли', ['teacher', 'director'], true],
      ['отклоняет при отсутствии подходящей роли', ['student'], false],
      ['отклоняет администратора без совпадения ролей', ['admin'], false],
    ])('%s при @Roles на методе', (_name, roles, allowed) => {
      const context = createContext(
        TestController,
        TestController.prototype.withMethodRoles,
        roles,
      );

      expect(guard.canActivate(context)).toBe(allowed);
    });

    it.each<[string, Role[], boolean]>([
      ['отклоняет при совпадении только с ролью класса', ['teacher'], false],
      ['пропускает при совпадении с ролью метода', ['deputy', 'teacher'], true],
    ])('%s при @Roles на классе и методе', (_name, roles, allowed) => {
      const context = createContext(
        TestControllerWithRoles,
        TestControllerWithRoles.prototype.withMethodRoles,
        roles,
      );

      expect(guard.canActivate(context)).toBe(allowed);
    });

    it.each<[string, Role[], boolean]>([
      ['пропускает при совпадении с ролью класса', ['teacher'], true],
      ['отклоняет при отсутствии роли класса', ['student'], false],
    ])('%s при @Roles только на классе', (_name, roles, allowed) => {
      const context = createContext(
        TestControllerWithRoles,
        TestControllerWithRoles.prototype.withClassRoles,
        roles,
      );

      expect(guard.canActivate(context)).toBe(allowed);
    });
  });
});
