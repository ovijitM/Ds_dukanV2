import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AesGcmService } from './aes-gcm.service';

@Global()
@Module({
  providers: [
    {
      provide: AesGcmService,
      inject: [ConfigService],
      useFactory: (config: ConfigService): AesGcmService =>
        new AesGcmService(config.getOrThrow<string>('DATA_ENCRYPTION_KEY')),
    },
  ],
  exports: [AesGcmService],
})
export class CryptoModule {}
