import { Injectable } from '@nestjs/common';
import { DeterministicMockTopupAdapter } from './topup-adapter.interface';

@Injectable()
export class PubgMockAdapter extends DeterministicMockTopupAdapter {
  readonly providerKey = 'pubg_mock';
}
