/** Kalau sesi berakhir (mis. akun dinonaktifkan admin), arahkan ke halaman login. */
export default defineNuxtPlugin(() => {
  const { clear } = useUserSession()
  let redirecting = false
  globalThis.$fetch = $fetch.create({
    async onResponseError({ request, response }) {
      const url = typeof request === 'string' ? request : request.url
      if (response.status !== 401 || redirecting || url.includes('/api/auth/')) return
      if (window.location.pathname.startsWith('/login')) return
      redirecting = true
      disconnectRealtime()
      await clear()
      await navigateTo('/login')
      redirecting = false
    },
  }) as typeof $fetch
})
