import { ReloginRequiredException } from '@/common/exceptions/relogin-required.exception.js';
import { type User } from '@/infrastructure/db/schema/index.js';
import { Test } from '@nestjs/testing';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

function createUsersRepositoryMock() {
  return {
    findUserById: vi.fn<UsersRepository['findUserById']>(),
    findRolesByUserId: vi.fn<UsersRepository['findRolesByUserId']>(),
  };
}
describe('UsersService', () => {
  let usersRepository: ReturnType<typeof createUsersRepositoryMock>;
  let service: UsersService;

  beforeEach(async () => {
    usersRepository = createUsersRepositoryMock();

    const module = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: UsersRepository, useValue: usersRepository },
      ],
    }).compile();

    service = module.get(UsersService);
  });

  function makeUser(overrides: Partial<User> = {}): User {
    return {
      id: 'user-1',
      email: 'teacher@school.test',
      password_hash: 'password',
      name: 'Иван',
      middle_name: null,
      last_name: 'Петров',
      created_at: new Date(),
      updated_at: new Date(),
      deleted_at: null,
      ...overrides,
    };
  }
  describe('getMe', () => {
    it('удалённый пользователь → 401', async () => {
      const user = makeUser({ deleted_at: new Date() });
      usersRepository.findUserById.mockResolvedValue(user);
      await expect(service.getMe(user.id)).rejects.toThrow(
        ReloginRequiredException,
      );
    });
    it('пользователь найден, возвращаем его профиль', async () => {
      const user = makeUser();
      usersRepository.findUserById.mockResolvedValue(user);
      usersRepository.findRolesByUserId.mockResolvedValue(['teacher']);
      const profile = await service.getMe(user.id);
      expect(profile).toEqual({
        id: user.id,
        email: user.email,
        name: user.name,
        middleName: user.middle_name,
        lastName: user.last_name,
        roles: ['teacher'],
      });
    });
  });
});
