export type ConversationFilter = 'all' | 'waiting' | 'unresolved' | 'resolved' | 'group' | 'internal'

export interface ConversationSummary {
  id: number
  chatId: string
  type: 'individual' | 'group'
  title: string
  phone: string | null
  status: 'open' | 'resolved'
  unreadCount: number
  lastMessageAt: string | null
  lastMessagePreview: string | null
  lastMessageDirection: 'in' | 'out' | null
  /** Jumlah pesan masuk belum selesai. `status` = openCount > 0 ? 'open' : 'resolved'. */
  openCount: number
  /** Bagian dari openCount yang sedang dikerjakan / sedang dites. */
  progressCount: number
  testingCount: number
  /** Tiket aktif di percakapan ini (bagian dari openCount: 1 tiket aktif = 1 belum selesai). */
  ticketCount: number
  lastResolvedAt: string | null
  lastResolvedBy: { id: number; name: string } | null
  /** 'off' = tidak pernah dikirimi pengingat ke grup. */
  forwardMode: 'default' | 'off'
  /** Grup internal (tujuan pengingat): disembunyikan dari inbox kecuali filter Internal. */
  isInternal: boolean
}

export interface ConversationListResponse {
  items: ConversationSummary[]
  nextCursor: string | null
}

export interface ContactInfo {
  id: number
  waId: string
  phone: string | null
  pushName: string | null
  displayName: string | null
}

export interface ConversationDetail extends ConversationSummary {
  contact: ContactInfo | null
  /** Pesan percakapan ini yang ada di Sampah. */
  trashedMessageCount: number
}

export interface AttachmentInfo {
  id: number
  mimetype: string
  filename: string | null
  sizeBytes: number | null
  status: 'pending' | 'stored' | 'failed' | 'too_large'
}

export interface QuotedMessage {
  waMessageId: string
  body: string | null
  type: string
  direction: 'in' | 'out'
  senderName: string | null
}

export interface ChatMessage {
  id: number
  waMessageId: string | null
  direction: 'in' | 'out'
  source: 'customer' | 'staff' | 'phone' | 'auto_reply' | 'forward'
  user: { id: number; name: string } | null
  senderWaId: string | null
  senderName: string | null
  type: string
  body: string | null
  quoted: QuotedMessage | null
  ackStatus: 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | null
  isRevoked: boolean
  editedAt: string | null
  reactions: Record<string, string> | null
  at: string
  attachments: AttachmentInfo[]
  resolvedAt: string | null
  resolvedBy: { id: number; name: string } | null
  resolution: 'staff' | 'auto_import' | 'legacy' | 'ticket' | null
  imported: boolean
  /** Tahap kerja pesan masuk yang belum selesai. */
  workStatus: 'in_progress' | 'testing' | null
  workStatusAt: string | null
  workStatusBy: { id: number; name: string } | null
  /** Tiket yang memuat pesan ini. */
  ticket: { id: number; number: string; status: TicketStatus } | null
}

/** Status pesan di dropdown. */
export type MessageStatus = 'open' | 'in_progress' | 'testing' | 'resolved'
/** Status tiket: status pesan + dibatalkan. Aktif = open / in_progress / testing. */
export type TicketStatus = MessageStatus | 'cancelled'

export interface ResolveResponse {
  messageIds: number[]
  /** Hanya dari endpoint status: pesan yang dilewati karena diselesaikan staff lain. */
  skipped?: number
  conversation: ConversationDetail
}

export interface MessageListResponse {
  items: ChatMessage[]
  hasMore: boolean
}

export type PresenceState = 'viewing' | 'typing'

export interface PresenceUser {
  userId: number
  name: string
  state: PresenceState
}

export interface WaStatus {
  status: string
  reason: string | null
  updatedAt: string | null
}

export interface Features {
  groups: boolean
  notes: boolean
  canned_responses: boolean
  notifications: boolean
  auto_reply: boolean
}

export interface UserRow {
  id: number
  name: string
  username: string
  role: 'admin' | 'staff'
  isActive: boolean
  lastSeenAt: string | null
  createdAt: string
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface TimeRange {
  start: string // HH:mm
  end: string // HH:mm
}

export interface BusinessHours {
  timezone: string
  days: Record<Weekday, TimeRange[]>
}

export interface AutoReplySettings {
  message: string
  cooldownHours: number
  includeGroups: boolean
}

export interface AdminSettings {
  features: Features
  uploadMaxMb: number
  businessHours: BusinessHours
  autoReply: AutoReplySettings
}

export interface WaSessionStatus {
  reachable: boolean
  configured: boolean
  status: string | null
  phone: string | null
  pushName: string | null
  lastError: string | null
  error: string | null
}

export interface NoteItem {
  id: number
  conversationId: number
  body: string
  user: { id: number; name: string }
  createdAt: string
}

export interface CannedResponse {
  id: number
  shortcut: string
  title: string
  body: string
  updatedAt: string
}

// --- tiket (SPEC-UPDATE-02 §E) --------------------------------------------------------------------

export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent'

export interface TicketSummary {
  id: number
  /** "T-0012" */
  number: string
  conversationId: number
  conversationTitle: string
  conversationType: 'individual' | 'group'
  title: string
  status: TicketStatus
  priority: TicketPriority
  assignee: { id: number; name: string } | null
  createdBy: { id: number; name: string } | null
  resolvedBy: { id: number; name: string } | null
  messageCount: number
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
}

export interface TicketMessage {
  id: number
  body: string | null
  type: string
  senderName: string | null
  at: string
  status: MessageStatus | null
  isRevoked: boolean
}

export interface TicketEvent {
  id: number
  type: 'created' | 'status' | 'priority' | 'assignee' | 'title' | 'description' | 'messages_added' | 'messages_removed'
  user: { id: number; name: string } | null
  data: Record<string, unknown>
  at: string
}

export interface TicketDetail extends TicketSummary {
  description: string | null
  messages: TicketMessage[]
  events: TicketEvent[]
}

export interface TicketListResponse {
  items: TicketSummary[]
  nextCursor: string | null
}

export interface TicketMutationResponse {
  ticket: TicketDetail
  messageIds: number[]
  skipped: number
  conversation: ConversationDetail | null
}

// --- Sampah (milestone 12 §A) ---------------------------------------------------------------------

export interface TrashConversationItem {
  id: number
  title: string
  type: 'individual' | 'group'
  messageCount: number
  lastMessagePreview: string | null
  deletedAt: string
  deletedBy: { id: number; name: string } | null
}

export interface TrashMessageItem {
  id: number
  conversationId: number
  conversationTitle: string
  direction: 'in' | 'out'
  senderName: string | null
  type: string
  body: string | null
  at: string
  ticket: { id: number; number: string } | null
  deletedAt: string
  deletedBy: { id: number; name: string } | null
}

export type TrashListResponse =
  | { type: 'conversation'; items: TrashConversationItem[]; nextCursor: string | null; counts: TrashCounts }
  | { type: 'message'; items: TrashMessageItem[]; nextCursor: string | null; counts: TrashCounts }

export interface TrashCounts {
  conversations: number
  messages: number
}

export interface TrashMutationResponse {
  conversationId: number
  messageIds: number[]
  conversation: ConversationDetail | null
}

// --- pengingat ke grup (SPEC-UPDATE-04) -----------------------------------------------------------

export interface ForwardSettings {
  enabled: boolean
  /** Pesan masuk yang belum dibuka/dibalas selama ini memicu pengingat. */
  delayMinutes: number
  /** Chat ID grup tujuan (…@g.us). */
  targetChatId: string | null
  /** Hanya kirim di jam kerja (`business_hours`). */
  businessHoursOnly: boolean
  /** Maks percakapan yang dirinci per pesan pengingat. */
  maxPerRun: number
  /** Percakapan asal (chat ID grup/pribadi) yang boleh memicu pengingat. Kosong = semua percakapan. */
  sourceChatIds: string[]
}

export interface ForwardTargetOption {
  conversationId: number
  chatId: string
  title: string
  isInternal: boolean
}

export interface ForwardSourceOption {
  conversationId: number
  chatId: string
  title: string
  type: 'individual' | 'group'
}

export interface ForwardAdminResponse {
  settings: ForwardSettings
  targets: ForwardTargetOption[]
  /** Pilihan percakapan asal (bukan internal, bukan di Sampah) + yang sudah terpilih. */
  sources: ForwardSourceOption[]
  /** NUXT_PUBLIC_APP_URL terisi (link ke percakapan). */
  appUrlConfigured: boolean
  recent: { id: number; conversationId: number; conversationTitle: string; status: 'sent' | 'failed' | 'skipped'; error: string | null; at: string }[]
}
