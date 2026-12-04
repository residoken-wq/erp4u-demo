import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import * as bcrypt from 'bcrypt';
import { AuthController } from '../auth.controller';
import { AuthService } from '../auth.service';
import { UsersService } from '../../users/users.service';
import { JwtModule } from '@nestjs/jwt';
import { RateLimitModule, RateLimitService } from '../../common/security/rate-limit';
import { configureCoreApp } from '../../bootstrap/configure-app';

describe('TASK CORE-AUTH1: Tenant Activate & Login Security (Password hashing, Normalization)', () => {
  let app: INestApplication;
  let authService: AuthService;
  let rateLimitService: RateLimitService;

  // Test data (clearly fake test data)
  const TEST_EMAIL = 'admin.test01@example.com';
  const TEST_RAW_PASSWORD = 'ValidPassword10!';
  let testPasswordHash: string;

  const LEGACY_USER_EMAIL = 'legacy.user01@example.com';
  const LEGACY_PLAIN_PASSWORD = 'LegacyPlainPassword10!';

  // In-memory mock database for users
  let dbUsers: Record<string, any>;

  const mockUsersService = {
    findOneByUsernameForAuth: jest.fn(async (identifier: string) => {
      if (!identifier || typeof identifier !== 'string') return null;
      const lower = identifier.trim().toLowerCase();
      const user = dbUsers[lower];
      if (!user) return null;
      // return a clone including password
      return { ...user };
    }),
    updatePasswordHash: jest.fn(async (userId: number, newHash: string) => {
      for (const key of Object.keys(dbUsers)) {
        if (dbUsers[key].id === userId) {
          dbUsers[key].password = newHash;
        }
      }
    }),
  };

  beforeAll(async () => {
    testPasswordHash = await bcrypt.hash(TEST_RAW_PASSWORD, 10);

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        RateLimitModule,
        JwtModule.register({
          secret: 'test-jwt-secret-key-32-chars-minimum!!',
          signOptions: { expiresIn: '1h' },
        }),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await configureCoreApp(app as any, { skipSecurityValidation: true });
    await app.init();

    authService = moduleRef.get(AuthService);
    rateLimitService = moduleRef.get(RateLimitService);
  });

  beforeEach(async () => {
    // Reset database with fresh data
    dbUsers = {
      [TEST_EMAIL]: {
        id: 101,
        username: TEST_EMAIL,
        password: testPasswordHash,
        full_name: 'Admin Test 01',
        group: { id: 1, name: 'Admin', permissions: ['ALL'] },
      },
      [LEGACY_USER_EMAIL]: {
        id: 102,
        username: LEGACY_USER_EMAIL,
        password: LEGACY_PLAIN_PASSWORD, // Stored as legacy plaintext
        full_name: 'Legacy User 01',
        group: { id: 2, name: 'User', permissions: ['VIEW'] },
      },
      'admin': {
        id: 1,
        username: 'admin',
        password: testPasswordHash,
        full_name: 'System Admin',
        group: { id: 1, name: 'Admin', permissions: ['ALL'] },
      },
    };

    mockUsersService.updatePasswordHash.mockClear();
    await rateLimitService.clearAll();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('1. Security: Password comparison & Bcrypt enforcement', () => {
    it('gửi đúng chuỗi hash đã lưu làm mật khẩu -> 401 (pass-the-hash prevented)', async () => {
      // Attacker steals or sends the bcrypt hash string directly as the password
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          username: TEST_EMAIL,
          password: testPasswordHash, // The raw hash string: $2b$10$...
        });

      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Sai tên đăng nhập hoặc mật khẩu');
    });

    it('tài khoản plaintext cũ đăng nhập đúng -> 200 và DB đã thành bcrypt', async () => {
      // User with plaintext password logs in with the correct password
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          username: LEGACY_USER_EMAIL,
          password: LEGACY_PLAIN_PASSWORD,
        });

      expect([200, 201]).toContain(res.status);
      expect(res.body.access_token).toBeDefined();

      // Verify DB was upgraded to a valid bcrypt hash
      expect(mockUsersService.updatePasswordHash).toHaveBeenCalledTimes(1);
      const [userId, upgradedHash] = mockUsersService.updatePasswordHash.mock.calls[0];
      expect(userId).toBe(102);
      expect(upgradedHash).toMatch(/^\$2[aby]\$\d{2}\$/);

      // Verify the new hash in DB matches the password using bcrypt.compare
      const isBcryptValid = await bcrypt.compare(LEGACY_PLAIN_PASSWORD, dbUsers[LEGACY_USER_EMAIL].password);
      expect(isBcryptValid).toBe(true);

      // Subsequent login with plaintext password works using the new bcrypt hash
      const nextRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          username: LEGACY_USER_EMAIL,
          password: LEGACY_PLAIN_PASSWORD,
        });
      expect([200, 201]).toContain(nextRes.status);
    });

    it('tài khoản plaintext cũ đăng nhập sai -> 401 và không đổi DB', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          username: LEGACY_USER_EMAIL,
          password: 'WrongPassword123!',
        });

      expect(res.status).toBe(401);
      expect(mockUsersService.updatePasswordHash).not.toHaveBeenCalled();
      expect(dbUsers[LEGACY_USER_EMAIL].password).toBe(LEGACY_PLAIN_PASSWORD);
    });

    it('tài khoản bcrypt đăng nhập sai mật khẩu -> 401', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          username: TEST_EMAIL,
          password: 'IncorrectPassword!',
        });

      expect(res.status).toBe(401);
    });
  });

  describe('2. Identifier normalization (email, username, case-insensitive, body.email)', () => {
    it('email chữ hoa + khoảng trắng -> 200', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          username: '   Admin.Test01@EXAMPLE.COM   ',
          password: TEST_RAW_PASSWORD,
        });

      expect([200, 201]).toContain(res.status);
      expect(res.body.access_token).toBeDefined();
      expect(res.body.user.username).toBe(TEST_EMAIL);
    });

    it('body {email, password} -> 200', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          email: TEST_EMAIL,
          password: TEST_RAW_PASSWORD,
        });

      expect([200, 201]).toContain(res.status);
      expect(res.body.access_token).toBeDefined();
      expect(res.body.user.username).toBe(TEST_EMAIL);
    });

    it('body {email, password} với chữ hoa và khoảng trắng -> 200', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          email: '   ADMIN.TEST01@EXAMPLE.COM   ',
          password: TEST_RAW_PASSWORD,
        });

      expect([200, 201]).toContain(res.status);
      expect(res.body.access_token).toBeDefined();
    });

    it('tài khoản không phải email (admin) với chữ hoa -> tra cứu lowercase 200', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          username: '  ADMIN  ',
          password: TEST_RAW_PASSWORD,
        });

      expect([200, 201]).toContain(res.status);
      expect(res.body.user.username).toBe('admin');
    });

    it('rate limit key sử dụng identifier đã chuẩn hoá khi dùng body.email', async () => {
      const ip = '192.168.10.55';
      // Failed login with uppercase email
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .set('X-Forwarded-For', ip)
        .send({
          email: '  Admin.Test01@EXAMPLE.COM  ',
          password: 'WrongPassword!',
        });

      // The recorded user rate limit key should use the normalized identifier
      const expectedUserKey = rateLimitService.buildKey(
        'login:account',
        `${ip}:${TEST_EMAIL}`,
      );
      const check = await rateLimitService.checkLimit(expectedUserKey, 5);
      expect(check.current).toBe(1);
    });
  });
});
