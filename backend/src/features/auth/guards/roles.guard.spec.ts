import { type Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { Roles } from '../decorators/index.js';
import { type JwtPayload } from '../interfaces/index.js';
import { RolesGuard } from './roles.guard.js';

class FakeController {
  withoutRoles(this: void) {}

  @Roles('director')
  withRoles(this: void) {}
}

@Roles('teacher')
class FakeClassAndMethodRolesController {
  @Roles('deputy')
  withMethodAndClassRoles(this: void) {}
}

@Roles('teacher')
class FakeClassRolesController {
  withClassRoles(this: void) {}
}

function createContext(
  controllerClass: Type,
  handler: () => void,
  user: JwtPayload | undefined,
): ExecutionContextHost {
  return new ExecutionContextHost([{ user }], controllerClass, handler);
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  it('пропускает, если @Roles нет', () => {
    const context = createContext(
      FakeController,
      FakeController.prototype.withoutRoles,
      undefined,
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it('не пропускает, если @Roles есть, а user в запросе нет', () => {
    const context = createContext(
      FakeController,
      FakeController.prototype.withRoles,
      undefined,
    );

    expect(guard.canActivate(context)).toBe(false);
  });

  it('пропускает, если подходит хотя бы одна роль', () => {
    const user: JwtPayload = {
      sub: 'user-1',
      roles: ['teacher', 'director'],
      sid: 'session-1',
    };
    const context = createContext(
      FakeController,
      FakeController.prototype.withRoles,
      user,
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it('не пропускает, если ни одна роль не подходит', () => {
    const user: JwtPayload = {
      sub: 'user-2',
      roles: ['student'],
      sid: 'session-2',
    };
    const context = createContext(
      FakeController,
      FakeController.prototype.withRoles,
      user,
    );

    expect(guard.canActivate(context)).toBe(false);
  });

  it('если @Roles есть и на классе, и на методе — действует только тот, что на методе', () => {
    const user1: JwtPayload = {
      sub: 'user-3',
      roles: ['teacher'],
      sid: 'session-3',
    };
    const user2: JwtPayload = {
      sub: 'user-4',
      roles: ['deputy', 'teacher'],
      sid: 'session-4',
    };

    const contextUser1 = createContext(
      FakeClassAndMethodRolesController,
      FakeClassAndMethodRolesController.prototype.withMethodAndClassRoles,
      user1,
    );
    const contextUser2 = createContext(
      FakeClassAndMethodRolesController,
      FakeClassAndMethodRolesController.prototype.withMethodAndClassRoles,
      user2,
    );
    expect(guard.canActivate(contextUser1)).toBe(false);
    expect(guard.canActivate(contextUser2)).toBe(true);
  });

  it('если на методе @Roles нет — применяет роли с класса', () => {
    const user1: JwtPayload = {
      sub: 'user-5',
      roles: ['teacher'],
      sid: 'session-5',
    };
    const user2: JwtPayload = {
      sub: 'user-6',
      roles: ['student'],
      sid: 'session-6',
    };
    const context1 = createContext(
      FakeClassRolesController,
      FakeClassRolesController.prototype.withClassRoles,
      user1,
    );
    const context2 = createContext(
      FakeClassRolesController,
      FakeClassRolesController.prototype.withClassRoles,
      user2,
    );
    expect(guard.canActivate(context1)).toBe(true);
    expect(guard.canActivate(context2)).toBe(false);
  });

  it('роль admin проходит везде, даже если его роли нет в @Roles', () => {
    const user: JwtPayload = {
      sub: 'user-8',
      roles: ['admin'],
      sid: 'session-8',
    };

    const context = createContext(
      FakeController,
      FakeController.prototype.withRoles,
      user,
    );
    expect(guard.canActivate(context)).toBe(true);
  });
});
