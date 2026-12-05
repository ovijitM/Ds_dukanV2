import { Injectable } from '@nestjs/common';
import { DeterministicMockTopupAdapter } from './topup-adapter.interface';

@Injectable()
export class FreefireBdMockAdapter extends DeterministicMockTopupAdapter {
  readonly providerKey = 'freefire_bd_mock';
}
