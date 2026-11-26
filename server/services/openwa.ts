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
    getGroupInfo: (groupId: string) =>
      request<OpenwaGroupInfo>(`/sessions/${session}/groups/${encodeURIComponent(groupId)}`),
  }
}

export type OpenwaClient = ReturnType<typeof createOpenwaClient>
