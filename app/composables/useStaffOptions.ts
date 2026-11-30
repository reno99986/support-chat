/** Daftar staff aktif untuk pilihan penanggung jawab tiket (dimuat sekali per sesi). */
export function useStaffOptions() {
  const staff = useState<{ id: number; name: string }[] | null>('staff-options', () => null)
  if (import.meta.client && !staff.value) {
    $fetch<{ id: number; name: string }[]>('/api/users/options')
      .then((list) => (staff.value = list))
      .catch(() => {})
  }
  return staff
}
