import path from 'node:path';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import RedisMock from 'ioredis-mock';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AppModule } from '../../src/app.module';
import { configureApiApp } from '../../src/app.setup';
import { REDIS_CLIENT } from '../../src/common/redis/redis.module';

export interface TestApiOptions {
  env?: Record<string, string | undefined>;
}

export interface TestApiContext {
  app: NestFastifyApplication;
  replSet: MongoMemoryReplSet | null;
  close: () => Promise<void>;
}

const TEST_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_ACCESS_SECRET = 'test-jwt-access-secret-at-least-32-chars-long';
const TEST_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-chars-long';

/** Boots a full NestJS Fastify app backed by an isolated rs0 MongoMemoryReplSet and ioredis-mock. */
export async function createTestApiApp(options?: TestApiOptions): Promise<TestApiContext> {
  let replSet: MongoMemoryReplSet | null = null;
  let mongoUri = process.env.TEST_MONGODB_URI;

  if (!mongoUri) {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'rs0' },
      binary: {
        downloadDir: path.resolve(__dirname, '../../../../.cache/mongodb-binaries'),
        version: '7.0.14',
      },
    });
    mongoUri = replSet.getUri();
  }

  const managedKeys = [
    'NODE_ENV',
    'MONGODB_URI',
    'DATA_ENCRYPTION_KEY',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'COOKIE_SECURE',
    'INITIAL_ADMIN_EMAIL',
    'INITIAL_ADMIN_PASSWORD',
    ...Object.keys(options?.env ?? {}),
  ];
  const prevEnv = new Map<string, string | undefined>();
  for (const key of managedKeys) {
    prevEnv.set(key, process.env[key]);
  }

  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = mongoUri;
  process.env.DATA_ENCRYPTION_KEY = process.env.DATA_ENCRYPTION_KEY ?? TEST_KEY_HEX;
  process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET ?? TEST_ACCESS_SECRET;
  process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET ?? TEST_REFRESH_SECRET;
  process.env.COOKIE_SECURE = 'false';

  delete process.env.INITIAL_ADMIN_EMAIL;
  delete process.env.INITIAL_ADMIN_PASSWORD;

  if (options?.env) {
    for (const [k, v] of Object.entries(options.env)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }

  const moduleBuilder = Test.createTestingModule({
    imports: [AppModule],
  });

  let redisMock: InstanceType<typeof RedisMock> | null = null;
  if (!process.env.TEST_REDIS_URL) {
    redisMock = new RedisMock();
    await redisMock.flushall();
    moduleBuilder.overrideProvider(REDIS_CLIENT).useValue(redisMock);
  }

  const moduleRef = await moduleBuilder.compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ trustProxy: true }),
  );
  await configureApiApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return {
    app,
    replSet,
    close: async () => {
      if (redisMock) {
        await redisMock.flushall();
      }
      await app.close();
      if (replSet) {
        await replSet.stop();
      }
      for (const [key, val] of prevEnv.entries()) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
    },
  };
}
