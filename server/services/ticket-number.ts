/** Nomor tiket = "T-" + id 4 digit (SPEC-UPDATE-02 §E.5). */
export const ticketNumber = (id: number) => `T-${String(id).padStart(4, '0')}`

/** "T-0012", "t12", "#12", "12" → 12 */
export function parseTicketNumber(q: string): number | null {
  const m = /^#?\s*(?:t-?)?0*(\d{1,9})$/i.exec(q.trim())
  return m ? Number(m[1]) : null
}
