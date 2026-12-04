import { StaffRole } from '@dsdukan/shared';
import { ConflictException, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StaffService } from '../staff/staff.service';
import { SettingsService } from './settings.service';

@Injectable()
export class BootstrapService implements OnApplicationBootstrap {
  constructor(
    private readonly staffService: StaffService,
    private readonly settingsService: SettingsService,
    private readonly configService: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.bootstrapIfEmpty();
  }

  /** Seeds default system_settings and initial SUPER_ADMIN idempotently when staff_users is empty. */
  async bootstrapIfEmpty(): Promise<void> {
    await this.settingsService.ensureDefaults();

    const email = this.configService.get<string>('INITIAL_ADMIN_EMAIL')?.trim();
    const password = this.configService.get<string>('INITIAL_ADMIN_PASSWORD');
    if (!email || !password) {
      return;
    }

    const existingCount = await this.staffService.countAll();
    if (existingCount > 0) {
      return;
    }

    try {
      await this.staffService.create(
        {
          email,
          name: 'System Super Admin',
          password,
          role: StaffRole.SUPER_ADMIN,
          customPermissions: [],
          isActive: true,
        },
        {
          staffId: 'bootstrap',
          staffEmail: email.toLowerCase(),
        },
      );
    } catch (err) {
      if (!(err instanceof ConflictException)) {
        throw err;
      }
    }
  }
}
