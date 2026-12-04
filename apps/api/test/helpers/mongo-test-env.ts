import path from 'node:path';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import RedisMock from 'ioredis-mock';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AppModule } from '../../src/app.module';
import { configureApiApp } from '../../src/app.setup';
import { REDIS_CLIENT } from '../../src/common/redis/redis.module';

export interface TestApiContext {
  app: NestFastifyApplication;
  replSet: MongoMemoryReplSet | null;
  close: () => Promise<void>;
}

const TEST_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/** Boots a full NestJS Fastify app backed by an isolated rs0 MongoMemoryReplSet and ioredis-mock. */
export async function createTestApiApp(): Promise<TestApiContext> {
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

  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = mongoUri;
  process.env.DATA_ENCRYPTION_KEY = process.env.DATA_ENCRYPTION_KEY ?? TEST_KEY_HEX;

  const moduleBuilder = Test.createTestingModule({
    imports: [AppModule],
  });

  if (!process.env.TEST_REDIS_URL) {
    moduleBuilder.overrideProvider(REDIS_CLIENT).useValue(new RedisMock());
  }

  const moduleRef = await moduleBuilder.compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await configureApiApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return {
    app,
    replSet,
    close: async () => {
      await app.close();
      if (replSet) {
        await replSet.stop();
      }
    },
  };
}
