import { $fetch, type FetchOptions } from 'ofetch'

export interface OpenwaConfig {
  baseUrl: string
  apiKey: string
  session: string
}

export interface OpenwaGroupInfo {
  id: string
  name?: string
}

export interface OpenwaSendResult {
  messageId: string
  timestamp?: number
}

export interface OpenwaSessionInfo {
  id: string
  name: string
  status: string
  phone?: string | null
  pushName?: string | null
  lastError?: string | null
}

/** Client REST OpenWA. Semua path relatif ke `/api`, dan selalu memakai session dari config. */
export function createOpenwaClient(config: OpenwaConfig) {
  const session = encodeURIComponent(config.session)
  const request = <T>(path: string, opts: FetchOptions<'json'> = {}) =>
    $fetch<T>(path, {
      baseURL: config.baseUrl.replace(/\/+$/, ''),
      timeout: 20_000,
      ...opts,
      headers: { 'X-API-Key': config.apiKey, ...(opts.headers as Record<string, string>) },
    })

  return {
    getSession: () => request<OpenwaSessionInfo>(`/sessions/${session}`),
    getQr: () => request<{ qrCode: string; status: string }>(`/sessions/${session}/qr`),
    sendText: (input: { chatId: string; text: string; quotedMessageId?: string }) =>
      request<OpenwaSendResult>(`/sessions/${session}/messages/send-text`, { method: 'POST', body: input }),
    sendMedia: (
      kind: 'image' | 'video' | 'audio' | 'document',
      input: {
        chatId: string
        base64: string
        mimetype: string
        filename?: string
        caption?: string
        quotedMessageId?: string
      },
    ) => request<OpenwaSendResult>(`/sessions/${session}/messages/send-${kind}`, { method: 'POST', body: input, timeout: 120_000 }),
    /** Unduh media pesan yang tersimpan di OpenWA. 404 berarti tidak ada yang tersimpan. */
    downloadMedia: async (chatId: string, messageId: string): Promise<Buffer> => {
      const data = await request<ArrayBuffer>(
        `/sessions/${session}/messages/${encodeURIComponent(chatId)}/${encodeURIComponent(messageId)}/media`,
        { responseType: 'arrayBuffer', timeout: 120_000 } as unknown as FetchOptions<'json'>,
      )
      return Buffer.from(data)
    },
    /** Cek apakah nomor terdaftar di WhatsApp; `whatsappId` adalah chat ID kanonis (atau null). */
    checkNumber: (number: string) =>
      request<{ number: string; exists: boolean; whatsappId: string | null }>(
        `/sessions/${session}/contacts/check/${encodeURIComponent(number)}`,
      ),
    getGroupInfo: (groupId: string) =>
      request<OpenwaGroupInfo>(`/sessions/${session}/groups/${encodeURIComponent(groupId)}`),
  }
}

export type OpenwaClient = ReturnType<typeof createOpenwaClient>

/** Pesan error OpenWA yang aman ditampilkan ke staff. */
export function describeOpenwaError(err: unknown): { statusCode: number; message: string } {
  const e = err as { status?: number; statusCode?: number; data?: { message?: string | string[] } }
  const status = e.status ?? e.statusCode
  if (!status) return { statusCode: 502, message: 'Tidak bisa menghubungi OpenWA' }
  if (status === 401 || status === 403) return { statusCode: 502, message: 'API key OpenWA ditolak, hubungi admin' }
  const detail = Array.isArray(e.data?.message) ? e.data.message.join(', ') : e.data?.message
  if (status === 409 || status === 503 || (status === 400 && /not (started|ready)/i.test(detail ?? ''))) {
    return { statusCode: 503, message: 'WhatsApp sedang tidak tersambung, coba lagi sebentar' }
  }
  if (status === 413) return { statusCode: 413, message: 'Pesan atau file terlalu besar' }
  return { statusCode: 502, message: detail ? `OpenWA: ${detail}` : `OpenWA membalas error ${status}` }
}
