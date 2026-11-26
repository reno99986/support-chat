import { resumePendingAttachments } from '../services/media'

/** Saat server start, lanjutkan download media yang tertunda. */
export default defineNitroPlugin(() => {
  setTimeout(async () => {
    try {
      const n = await resumePendingAttachments({
        db: useDb(),
        openwa: useOpenwa(),
        storageDir: useRuntimeConfig().storageDir,
      })
      if (n) console.log(`[media] melanjutkan ${n} lampiran tertunda`)
    } catch (err) {
      console.warn('[media] gagal memeriksa lampiran tertunda:', (err as Error).message)
    }
  }, 5_000).unref()
})
