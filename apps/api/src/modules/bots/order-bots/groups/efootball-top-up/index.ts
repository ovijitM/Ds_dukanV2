import type { GroupRoutingRule } from '../group-profile.types';

export const efootballTopUpGroup: GroupRoutingRule = {
  folderKey: 'efootball-top-up',
  displayName: 'eFootball Top-Up',
  targetKind: 'category',
  targetSlug: 'login-efootball',
  flow: 'LOGIN_OTP',
  cardHeader: 'EFOOTBALL LOGIN TOP-UP',
  gameFooter: 'EFOOTBALL',
  aliases: ['efootball top up', 'efootball topup', 'efootball login', 'efootball'],
};
