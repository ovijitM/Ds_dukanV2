import type { GroupRoutingRule } from '../group-profile.types';

export const supercellLoginTopUpGroup: GroupRoutingRule = {
  folderKey: 'supercell-login-top-up',
  displayName: 'Supercell Login Top-Up',
  targetKind: 'category',
  targetSlug: 'supercell-login-top-up',
  flow: 'LOGIN_OTP',
  cardHeader: 'SUPERCELL LOGIN TOP-UP',
  gameFooter: 'SUPERCELL LOGIN',
  aliases: ['supercell login top up', 'supercell login topup', 'supercell login', 'supercell'],
};
