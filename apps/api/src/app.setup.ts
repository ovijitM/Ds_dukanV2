import fastifyCookie from '@fastify/cookie';
import { RequestMethod } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';

/** Applies shared Fastify plugins, global route prefixes, and Pino logger to API instances. */
export async function configureApiApp(app: NestFastifyApplication): Promise<void> {
  app.useLogger(app.get(Logger));
  await app.register(fastifyCookie);
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'webhooks/*path', method: RequestMethod.ALL }],
  });
}
