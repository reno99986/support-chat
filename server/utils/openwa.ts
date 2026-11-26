import { createOpenwaClient, type OpenwaClient } from '../services/openwa'

let client: OpenwaClient | undefined

export function useOpenwa(): OpenwaClient {
  if (!client) {
    const { baseUrl, apiKey, session } = useRuntimeConfig().openwa
    client = createOpenwaClient({ baseUrl, apiKey, session })
  }
  return client
}
