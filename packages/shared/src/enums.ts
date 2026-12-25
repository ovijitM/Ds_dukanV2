export enum StaffRole {
  SUPER_ADMIN = 'SUPER_ADMIN',
  MANAGER = 'MANAGER',
  FINANCE = 'FINANCE',
  OPERATOR = 'OPERATOR',
  SUPPORT = 'SUPPORT',
}

export enum Permission {
  DASHBOARD_VIEW = 'dashboard:view',
  CATALOG_MANAGE = 'catalog:manage',
  STOCK_UPLOAD = 'stock:upload',
  STOCK_VIEW_SECRET = 'stock:view_secret',
  ORDERS_VIEW = 'orders:view',
  ORDERS_FULFILL_MANUAL = 'orders:fulfill_manual',
  ORDERS_FORCE_REASSIGN = 'orders:force_reassign',
  ORDERS_REFUND = 'orders:refund',
  USERS_VIEW = 'users:view',
  USERS_RESTRICT = 'users:restrict',
  WALLET_ADJUST_BALANCE = 'wallet:adjust_balance',
  PAYMENTS_VIEW = 'payments:view',
  PAYMENTS_RECONCILE = 'payments:reconcile',
  ORDER_BOTS_MANAGE = 'order_bots:manage',
  FULFILLMENT_GROUPS_MANAGE = 'fulfillment_groups:manage',
  SUPPORT_MANAGE = 'support:manage',
  REPORTS_VIEW_EXPORT = 'reports:view_export',
  STAFF_MANAGE = 'staff:manage',
  AUDIT_VIEW = 'audit:view',
  SETTINGS_MANAGE = 'settings:manage',
  ANNOUNCEMENTS_MANAGE = 'announcements:manage',
}

export enum UserStatus {
  ACTIVE = 'ACTIVE',
  RESTRICTED = 'RESTRICTED',
  BLOCKED = 'BLOCKED',
}

export enum OrderBotStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  WEBHOOK_ERROR = 'WEBHOOK_ERROR',
}

export enum ProductType {
  API_TOPUP = 'API_TOPUP',
  MANUAL_DIRECT = 'MANUAL_DIRECT',
  DIGITAL_STOCK = 'DIGITAL_STOCK',
  GIFT_CARD = 'GIFT_CARD',
  LOADED_ACCOUNT = 'LOADED_ACCOUNT',
}

export enum FulfillmentMode {
  AUTO_API = 'AUTO_API',
  AUTO_STOCK = 'AUTO_STOCK',
  MANUAL_GROUP = 'MANUAL_GROUP',
}

export enum StockItemStatus {
  AVAILABLE = 'AVAILABLE',
  RESERVED = 'RESERVED',
  SOLD = 'SOLD',
  INVALID = 'INVALID',
}

export enum OrderStatus {
  PAID = 'PAID',
  PROCESSING_API = 'PROCESSING_API',
  QUEUED_MANUAL = 'QUEUED_MANUAL',
  IN_PROGRESS_MANUAL = 'IN_PROGRESS_MANUAL',
  FAILED_PENDING_REFUND = 'FAILED_PENDING_REFUND',
  COMPLETED = 'COMPLETED',
  PARTIALLY_REFUNDED = 'PARTIALLY_REFUNDED',
  REFUNDED = 'REFUNDED',
  REJECTED_NO_REFUND = 'REJECTED_NO_REFUND',
}

export enum ReferralCommissionStatus {
  NONE = 'NONE',
  PENDING = 'PENDING',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
  CLAWED_BACK = 'CLAWED_BACK',
}

export enum CustomerInfoPromptType {
  OTP = 'OTP',
  CREDENTIALS = 'CREDENTIALS',
  CUSTOM = 'CUSTOM',
}

export enum WalletTxType {
  DEPOSIT = 'DEPOSIT',
  PURCHASE_DEBIT = 'PURCHASE_DEBIT',
  REFUND_CREDIT = 'REFUND_CREDIT',
  REFERRAL_COMMISSION = 'REFERRAL_COMMISSION',
  REFERRAL_CLAWBACK = 'REFERRAL_CLAWBACK',
  ADMIN_CREDIT = 'ADMIN_CREDIT',
  ADMIN_DEBIT = 'ADMIN_DEBIT',
}

export enum WalletReferenceType {
  ORDER = 'ORDER',
  DEPOSIT = 'DEPOSIT',
  REFERRAL = 'REFERRAL',
  ADMIN_ADJUSTMENT = 'ADMIN_ADJUSTMENT',
}

export enum DepositMethod {
  BINANCE_PAY_RO = 'BINANCE_PAY_RO',
  BYBIT_PAY_RO = 'BYBIT_PAY_RO',
  BEP20_USDT = 'BEP20_USDT',
}

export enum DepositStatus {
  PENDING = 'PENDING',
  CONFIRMING = 'CONFIRMING',
  VERIFIED_CREDITED = 'VERIFIED_CREDITED',
  EXPIRED = 'EXPIRED',
  EXCEPTION = 'EXCEPTION',
}

export enum DepositExceptionCode {
  NON_USDT_ASSET = 'NON_USDT_ASSET',
  EXPIRED_LOOKBACK = 'EXPIRED_LOOKBACK',
  BELOW_MIN_DEPOSIT = 'BELOW_MIN_DEPOSIT',
  SENDER_MISMATCH = 'SENDER_MISMATCH',
  OTHER = 'OTHER',
}

export enum TicketTopic {
  ORDER = 'ORDER',
  DEPOSIT = 'DEPOSIT',
  WALLET = 'WALLET',
  DELIVERY = 'DELIVERY',
  FAILED_TX = 'FAILED_TX',
  OTHER = 'OTHER',
}

export enum TicketStatus {
  OPEN = 'OPEN',
  IN_PROGRESS = 'IN_PROGRESS',
  RESOLVED = 'RESOLVED',
  CLOSED = 'CLOSED',
}

export enum InputFieldType {
  TEXT = 'TEXT',
  NUMBER = 'NUMBER',
  EMAIL = 'EMAIL',
  PASSWORD = 'PASSWORD',
  SELECT = 'SELECT',
}

export enum AnnouncementStatus {
  QUEUED = 'QUEUED',
  SENDING = 'SENDING',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  FAILED = 'FAILED',
}

export enum AnnouncementAudience {
  ALL_ACTIVE = 'ALL_ACTIVE',
  ACTIVE_LAST_30D = 'ACTIVE_LAST_30D',
  HAS_BALANCE = 'HAS_BALANCE',
  CUSTOM_TELEGRAM_IDS = 'CUSTOM_TELEGRAM_IDS',
}

export enum AnnouncementButtonType {
  NONE = 'NONE',
  STORE = 'STORE',
  PRODUCT = 'PRODUCT',
  URL = 'URL',
}
