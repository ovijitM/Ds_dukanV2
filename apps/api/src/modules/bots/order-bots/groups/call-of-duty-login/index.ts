import type { GroupRoutingRule } from '../group-profile.types';

export const callOfDutyLoginGroup: GroupRoutingRule = {
  folderKey: 'call-of-duty-login',
  displayName: 'Call of Duty Login',
  targetKind: 'category',
  targetSlug: 'login-call-of-duty',
  flow: 'LOGIN_OTP',
  cardHeader: 'CALL OF DUTY LOGIN TOP-UP',
  gameFooter: 'CALL OF DUTY MOBILE',
  aliases: ['call of duty login', 'call of duty', 'codm login', 'cod login'],
};
