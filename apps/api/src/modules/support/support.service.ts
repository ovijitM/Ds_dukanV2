import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { StaffRole, TicketStatus } from '@dsdukan/shared';
import { Connection, Model, Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { CreateSupportTicketDto, ReplySupportTicketDto, UpdateSupportTicketDto } from '@dsdukan/shared';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Deposit, DepositDocument } from '../payments/schemas/deposit.schema';
import { CUSTOMER_COPY } from '../notifications/customer-copy';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { StaffService } from '../staff/staff.service';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { SupportTicket, SupportTicketDocument } from './schemas/support-ticket.schema';
import { SUPPORT_MEDIA_FETCHER } from './support.types';
import { tgEmoji } from '../notifications/custom-emojis';
import { escapeHtml } from '../notifications/telegram-html.util';

export interface SupportTicketView {
  id: string;
  ticketCode: string;
  userId: string;
  topic: string;
  relatedOrderId: string | null;
  relatedDepositId: string | null;
  status: string;
  assignedStaffId: string | null;
  customerTelegramId: string | null;
  messages: Array<{ senderType: string; senderId: string; text: string; attachments: Array<Record<string, string>>; at: Date }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface SupportTicketsPageResult { items: SupportTicketView[]; total: number; page: number; limit: number }
export interface SupportTicketQuery { status?: string; topic?: string; assignedStaffId?: string; search?: string; page?: number; limit?: number }

@Injectable()
export class SupportService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(SupportTicket.name) private readonly ticketModel: Model<SupportTicketDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(Deposit.name) private readonly depositModel: Model<DepositDocument>,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly staff: StaffService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Inject(SUPPORT_MEDIA_FETCHER) private readonly mediaFetch: typeof fetch,
  ) {}

  async createCustomerTicket(userId: string, dto: CreateSupportTicketDto): Promise<SupportTicketView> {
    await this.validateLinks(userId, dto.relatedOrderId, dto.relatedDepositId);
    const options = await this.settings.getSettings();
    const user = await this.userModel.findById(userId).select('telegramId').lean().exec();
    if (!user) throw new NotFoundException('User not found');
    const session = await this.connection.startSession();
    let ticket: SupportTicketDocument | undefined;
    try {
      await session.withTransaction(async () => {
        await this.userModel.updateOne({ _id: userId }, { $inc: { supportTicketMutex: 1 } }, { session }).exec();
        const openCount = await this.ticketModel.countDocuments({ userId, status: { $in: [TicketStatus.OPEN, TicketStatus.IN_PROGRESS] } }).session(session);
        if (openCount >= options.maxOpenTicketsPerUser) throw new ConflictException('You have reached the open support ticket limit');
        const [created] = await this.ticketModel.create([{
          ticketCode: `TKT-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`,
          userId: new Types.ObjectId(userId),
          topic: dto.topic,
          relatedOrderId: dto.relatedOrderId ?? null,
          relatedDepositId: dto.relatedDepositId ?? null,
          status: TicketStatus.OPEN,
          messages: [{ senderType: 'CUSTOMER', senderId: userId, text: dto.message, attachments: dto.attachments, at: new Date() }],
        }], { session });
        ticket = created;
      });
    } finally {
      await session.endSession();
    }
    if (!ticket) throw new Error('Support ticket was not created');
    const view = await this.toView(ticket);
    await this.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      html: CUSTOMER_COPY.supportTicketCreated({ ticketCode: ticket.ticketCode }),
      jobId: `support_created_${ticket.id}`,
      metadata: { kind: 'SUPPORT_TICKET_CREATED', userId, orderId: ticket.id },
    });
    await this.sendStaffAlert(view, dto.message);
    return view;
  }

  async appendCustomerReply(userId: string, ticketId: string, dto: ReplySupportTicketDto): Promise<SupportTicketView> {
    const ticket = await this.ticketModel.findOne({ _id: ticketId, userId }).exec();
    if (!ticket) throw new NotFoundException('Support ticket not found');
    if (![TicketStatus.OPEN, TicketStatus.IN_PROGRESS].includes(ticket.status)) throw new ConflictException('This ticket is closed to replies');
    ticket.messages.push({ senderType: 'CUSTOMER', senderId: userId, text: dto.text, attachments: dto.attachments, at: new Date() } as never);
    await ticket.save();
    const view = await this.toView(ticket);
    await this.sendStaffAlert(view, dto.text);
    return view;
  }

  async listUserTickets(userId: string, page = 1, limit = 25): Promise<SupportTicketsPageResult> {
    return this.list({ userId }, page, limit);
  }
  async getUserTicketById(userId: string, ticketId: string): Promise<SupportTicketView> {
    const ticket = await this.ticketModel.findOne({ _id: ticketId, userId }).exec();
    if (!ticket) throw new NotFoundException('Support ticket not found');
    return this.toView(ticket);
  }
  async listAdminTickets(query: SupportTicketQuery): Promise<SupportTicketsPageResult> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.topic) filter.topic = query.topic;
    if (query.assignedStaffId) filter.assignedStaffId = query.assignedStaffId;
    if (query.search?.trim()) {
      const matchingUserIds = await this.userModel.find({ $or: [{ telegramId: { $regex: query.search.trim(), $options: 'i' } }, { username: { $regex: query.search.trim(), $options: 'i' } }] }).distinct('_id');
      filter.$or = [{ ticketCode: { $regex: query.search.trim(), $options: 'i' } }, { userId: { $in: matchingUserIds } }];
    }
    return this.list(filter, query.page ?? 1, query.limit ?? 25);
  }
  async listAssignableStaff(): Promise<Array<{ id: string; name: string; role: StaffRole }>> {
    const all = await this.staff.findAll();
    return all
      .filter(
        (member) =>
          member.isActive &&
          [StaffRole.SUPER_ADMIN, StaffRole.MANAGER, StaffRole.SUPPORT].includes(member.role),
      )
      .map(({ id, name, role }) => ({ id, name, role }));
  }

  async getAdminTicketById(ticketId: string): Promise<SupportTicketView> {
    const ticket = await this.ticketModel.findById(ticketId).exec();
    if (!ticket) throw new NotFoundException('Support ticket not found');
    return this.toView(ticket);
  }

  async replyAsStaff(ticketId: string, dto: ReplySupportTicketDto, actor: AuditActorMeta): Promise<SupportTicketView> {
    const ticket = await this.ticketModel.findById(ticketId).exec();
    if (!ticket) throw new NotFoundException('Support ticket not found');
    const before = { status: ticket.status, messageCount: ticket.messages.length };
    ticket.messages.push({ senderType: 'STAFF', senderId: actor.staffId, text: dto.text, attachments: dto.attachments, at: new Date() } as never);
    if (ticket.status === TicketStatus.OPEN) ticket.status = TicketStatus.IN_PROGRESS;
    await ticket.save();
    const user = await this.userModel.findById(ticket.userId).select('telegramId').lean().exec();
    if (user?.telegramId) await this.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      html: CUSTOMER_COPY.supportStaffReplied({ ticketCode: ticket.ticketCode, message: dto.text }),
      jobId: `support_reply_${ticket.id}_${ticket.messages.length}`,
      metadata: { kind: 'SUPPORT_STAFF_REPLY', orderId: ticket.id },
    });
    const view = await this.toView(ticket);
    await this.audit.record({ ...actor, action: 'SUPPORT_TICKET_STAFF_REPLY', module: 'support', targetId: ticket.id, beforeSnapshot: before, afterSnapshot: { status: ticket.status, messageCount: ticket.messages.length } });
    return view;
  }

  async updateTicket(ticketId: string, dto: UpdateSupportTicketDto, actor: AuditActorMeta): Promise<SupportTicketView> {
    const ticket = await this.ticketModel.findById(ticketId).exec();
    if (!ticket) throw new NotFoundException('Support ticket not found');
    const before = { status: ticket.status, assignedStaffId: ticket.assignedStaffId?.toString() ?? null };
    if (dto.assignedStaffId) {
      const assigned = await this.staff.findById(dto.assignedStaffId);
      if (!assigned || !assigned.isActive) throw new NotFoundException('Active assigned staff not found');
      ticket.assignedStaffId = new Types.ObjectId(dto.assignedStaffId);
    } else if (dto.assignedStaffId === null) ticket.assignedStaffId = null;
    if (dto.status) ticket.status = dto.status;
    await ticket.save();
    const after = { status: ticket.status, assignedStaffId: ticket.assignedStaffId?.toString() ?? null };
    await this.audit.record({ ...actor, action: 'SUPPORT_TICKET_UPDATED', module: 'support', targetId: ticket.id, beforeSnapshot: before, afterSnapshot: after });
    if (before.status !== after.status) {
      const user = await this.userModel.findById(ticket.userId).select('telegramId').lean().exec();
      if (user?.telegramId) await this.notifications.enqueueCustomerMessage({
        chatId: user.telegramId,
        html: CUSTOMER_COPY.supportStatusUpdated({ ticketCode: ticket.ticketCode, status: ticket.status }),
        jobId: `support_status_${ticket.id}_${ticket.updatedAt.getTime()}`,
      });
    }
    return this.toView(ticket);
  }

  async streamAttachmentForAdmin(ticketId: string, fileId: string): Promise<{ bytes: Buffer; contentType: string; fileName: string }> {
    const ticket = await this.ticketModel.findById(ticketId).exec();
    const attachment = ticket?.messages.flatMap((message) => message.attachments).find((item) => item.telegramFileId === fileId);
    if (!ticket || !attachment) throw new NotFoundException('Attachment not found');
    const token = this.config.get<string>('CUSTOMER_BOT_TOKEN')?.trim();
    if (!token) throw new ServiceUnavailableException('Telegram media service is unavailable');
    const timeout = Number(this.config.get<string>('TELEGRAM_API_TIMEOUT_MS', '8000'));
    try {
      const metadataResponse = await this.mediaFetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`, { signal: AbortSignal.timeout(timeout) });
      if (!metadataResponse.ok) throw new Error('Telegram file lookup failed');
      const metadata = await metadataResponse.json() as { ok?: boolean; result?: { file_path?: string } };
      const path = metadata.result?.file_path;
      if (!metadata.ok || !path || path.includes('..')) throw new Error('Telegram file lookup failed');
      const mediaResponse = await this.mediaFetch(`https://api.telegram.org/file/bot${token}/${path}`, { signal: AbortSignal.timeout(timeout) });
      if (!mediaResponse.ok) throw new Error('Telegram media download failed');
      const bytes = Buffer.from(await mediaResponse.arrayBuffer());
      return { bytes, contentType: attachment.mimeType || mediaResponse.headers.get('content-type') || 'application/octet-stream', fileName: attachment.fileName };
    } catch {
      throw new ServiceUnavailableException('Telegram media is temporarily unavailable');
    }
  }

  private async validateLinks(userId: string, orderId?: string | null, depositId?: string | null): Promise<void> {
    if (orderId) {
      const order = await this.orderModel.findById(orderId).select('userId').lean().exec();
      if (!order || order.userId.toString() !== userId) throw new ForbiddenException('Linked order is not owned by this customer');
    }
    if (depositId) {
      const deposit = await this.depositModel.findById(depositId).select('userId').lean().exec();
      if (!deposit || deposit.userId.toString() !== userId) throw new ForbiddenException('Linked deposit is not owned by this customer');
    }
  }

  private async sendStaffAlert(ticket: SupportTicketView, snippet: string): Promise<void> {
    const options = await this.settings.getSettings();
    if (!options.staffSupportGroupChatId) return;
    const adminUrl = this.config.get<string>('ADMIN_PUBLIC_URL', 'http://localhost:3000').replace(/\/$/, '');
    const safeSnippet = snippet.trim().slice(0, 300);
    const link = `${adminUrl}/support?ticketId=${encodeURIComponent(ticket.id)}`;
    await this.notifications.enqueueCustomerMessage({
      chatId: options.staffSupportGroupChatId,
      html: `${tgEmoji('🛟')} <b>${escapeHtml(ticket.ticketCode)}</b> · ${escapeHtml(ticket.topic)}\nCustomer: <code>${escapeHtml(ticket.customerTelegramId ?? ticket.userId)}</code>\n${safeSnippet ? escapeHtml(safeSnippet) : '(attachment)'}\n<a href="${escapeHtml(link)}">Open ticket</a>`,
      jobId: `support_alert_${ticket.id}_${Date.now()}`,
    });
  }

  private async list(filter: Record<string, unknown>, page: number, limit: number): Promise<SupportTicketsPageResult> {
    const normalizedPage = Math.max(1, Math.trunc(page));
    const normalizedLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
    const [docs, total] = await Promise.all([
      this.ticketModel.find(filter).sort({ updatedAt: -1 }).skip((normalizedPage - 1) * normalizedLimit).limit(normalizedLimit).exec(),
      this.ticketModel.countDocuments(filter),
    ]);
    return { items: await Promise.all(docs.map((doc) => this.toView(doc))), total, page: normalizedPage, limit: normalizedLimit };
  }

  private async toView(doc: SupportTicketDocument): Promise<SupportTicketView> {
    const user = await this.userModel.findById(doc.userId).select('telegramId').lean().exec();
    return {
      id: doc.id,
      ticketCode: doc.ticketCode,
      userId: doc.userId.toString(),
      topic: doc.topic,
      relatedOrderId: doc.relatedOrderId?.toString() ?? null,
      relatedDepositId: doc.relatedDepositId?.toString() ?? null,
      status: doc.status,
      assignedStaffId: doc.assignedStaffId?.toString() ?? null,
      customerTelegramId: user?.telegramId ?? null,
      messages: doc.messages.map((message) => ({
        senderType: message.senderType,
        senderId: message.senderId,
        text: message.text,
        attachments: message.attachments.map((attachment) => ({
          telegramFileId: attachment.telegramFileId,
          mimeType: attachment.mimeType,
          fileName: attachment.fileName,
          mediaType: attachment.mediaType,
        })),
        at: message.at,
      })),
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }
}
