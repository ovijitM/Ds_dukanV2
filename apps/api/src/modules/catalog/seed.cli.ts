import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { CatalogSeedService } from './catalog-seed.service';

async function runSeed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  try {
    const seeder = app.get(CatalogSeedService);
    const result = await seeder.seedDefaultTaxonomy({
      staffId: 'cli-seed',
      staffEmail: 'cli@dsdukan.local',
    });
    console.log('Catalog seeded:', result);
  } finally {
    await app.close();
  }
}

void runSeed();
