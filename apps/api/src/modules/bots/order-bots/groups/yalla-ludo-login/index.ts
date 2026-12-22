import type { GroupRoutingRule } from '../group-profile.types';

export const yallaLudoLoginGroup: GroupRoutingRule = {
  folderKey: 'yalla-ludo-login',
  displayName: 'Yalla Ludo Login',
  targetKind: 'category',
  targetSlug: 'login-yalla-ludo',
  flow: 'LOGIN_OTP',
  cardHeader: 'YALLA LUDO LOGIN TOP-UP',
  gameFooter: 'YALLA LUDO',
  aliases: ['yalla ludo login', 'yalla ludu login', 'yalla ludo', 'yalla ludu'],
};
