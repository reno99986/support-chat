import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  datetime,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  varchar,
} from 'drizzle-orm/mysql-core'

// Semua waktu disimpan UTC (pool diset timezone 'Z'), presisi milidetik.
const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 })
const id = () => bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey()
const ref = (name: string) => bigint(name, { mode: 'number', unsigned: true })
const createdAt = () => ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`)
// Tidak memakai ON UPDATE CURRENT_TIMESTAMP: drizzle menulisnya tanpa presisi, yang ditolak MySQL
// untuk kolom DATETIME(3). Nilainya diisi aplikasi lewat $onUpdate.
const updatedAt = () =>
  ts('updated_at')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP(3)`)
    .$onUpdate(() => new Date())

export const USER_ROLES = ['admin', 'staff'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const users = mysqlTable('users', {
  id: id(),
  name: varchar('name', { length: 100 }).notNull(),
  username: varchar('username', { length: 32 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  role: mysqlEnum('role', USER_ROLES).notNull().default('staff'),
  isActive: boolean('is_active').notNull().default(true),
  lastSeenAt: ts('last_seen_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const contacts = mysqlTable('contacts', {
  id: id(),
  waId: varchar('wa_id', { length: 191 }).notNull().unique(),
  phone: varchar('phone', { length: 32 }),
  pushName: varchar('push_name', { length: 191 }),
  displayName: varchar('display_name', { length: 191 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const conversations = mysqlTable(
  'conversations',
  {
    id: id(),
    chatId: varchar('chat_id', { length: 191 }).notNull().unique(),
    type: mysqlEnum('type', ['individual', 'group']).notNull(),
    title: varchar('title', { length: 191 }),
    contactId: ref('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    status: mysqlEnum('status', ['open', 'resolved']).notNull().default('open'),
    lastMessageAt: ts('last_message_at'),
    lastMessagePreview: varchar('last_message_preview', { length: 200 }),
    lastMessageDirection: mysqlEnum('last_message_direction', ['in', 'out']),
    unreadCount: int('unread_count').notNull().default(0),
    lastRepliedByUserId: ref('last_replied_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    autoReplySentAt: ts('auto_reply_sent_at'),
    /** Jumlah pesan masuk yang belum diselesaikan. `status` selalu diturunkan dari kolom ini. */
    openCount: int('open_count').notNull().default(0),
    /** Bagian dari open_count yang sedang dikerjakan / sedang dites. */
    progressCount: int('progress_count').notNull().default(0),
    testingCount: int('testing_count').notNull().default(0),
    lastResolvedAt: ts('last_resolved_at'),
    lastResolvedByUserId: ref('last_resolved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('conversations_status_last_idx').on(t.status, t.lastMessageAt)],
)

export const ACK_STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed'] as const
/** staff: diselesaikan staff · auto_import: aturan sinkron riwayat · legacy: migrasi data sebelum resolve per pesan */
export const WORK_STATUSES = ['in_progress', 'testing'] as const
export const RESOLUTIONS = ['staff', 'auto_import', 'legacy'] as const

export const messages = mysqlTable(
  'messages',
  {
    id: id(),
    conversationId: ref('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    waMessageId: varchar('wa_message_id', { length: 191 }).unique(),
    direction: mysqlEnum('direction', ['in', 'out']).notNull(),
    source: mysqlEnum('source', ['customer', 'staff', 'phone', 'auto_reply']).notNull(),
    userId: ref('user_id').references(() => users.id, { onDelete: 'set null' }),
    senderWaId: varchar('sender_wa_id', { length: 191 }),
    senderName: varchar('sender_name', { length: 191 }),
    type: varchar('type', { length: 32 }).notNull().default('chat'),
    body: text('body'),
    quotedWaMessageId: varchar('quoted_wa_message_id', { length: 191 }),
    ackStatus: mysqlEnum('ack_status', ACK_STATUSES),
    isRevoked: boolean('is_revoked').notNull().default(false),
    editedAt: ts('edited_at'),
    reactions: json('reactions').$type<Record<string, string>>(),
    waTimestamp: ts('wa_timestamp').notNull(),
    resolvedAt: ts('resolved_at'),
    resolvedByUserId: ref('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    resolution: mysqlEnum('resolution', RESOLUTIONS),
    imported: boolean('imported').notNull().default(false),
    /** Tahap kerja pesan yang belum selesai: sedang dikerjakan / sedang dites (tetap terhitung belum selesai). */
    workStatus: mysqlEnum('work_status', WORK_STATUSES),
    workStatusAt: ts('work_status_at'),
    workStatusByUserId: ref('work_status_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('messages_conversation_time_idx').on(t.conversationId, t.waTimestamp),
    index('messages_conversation_resolved_idx').on(t.conversationId, t.resolvedAt),
  ],
)

export const attachments = mysqlTable('attachments', {
  id: id(),
  messageId: ref('message_id')
    .notNull()
    .references(() => messages.id, { onDelete: 'cascade' }),
  mimetype: varchar('mimetype', { length: 127 }).notNull(),
  filename: varchar('filename', { length: 255 }),
  sizeBytes: int('size_bytes', { unsigned: true }),
  storagePath: varchar('storage_path', { length: 255 }),
  status: mysqlEnum('status', ['pending', 'stored', 'failed', 'too_large']).notNull().default('pending'),
  error: varchar('error', { length: 255 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const notes = mysqlTable('notes', {
  id: id(),
  conversationId: ref('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  userId: ref('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  createdAt: createdAt(),
})

export const cannedResponses = mysqlTable('canned_responses', {
  id: id(),
  shortcut: varchar('shortcut', { length: 50 }).notNull().unique(),
  title: varchar('title', { length: 100 }).notNull(),
  body: text('body').notNull(),
  createdBy: ref('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const settings = mysqlTable('settings', {
  key: varchar('key', { length: 64 }).primaryKey(),
  value: json('value').notNull(),
  updatedAt: updatedAt(),
})

export const webhookEvents = mysqlTable('webhook_events', {
  idempotencyKey: varchar('idempotency_key', { length: 191 }).primaryKey(),
  event: varchar('event', { length: 64 }).notNull(),
  receivedAt: ts('received_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
})

export type User = typeof users.$inferSelect
