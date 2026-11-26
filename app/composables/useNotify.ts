import { useLocalStorage } from '@vueuse/core'

// Preferensi notifikasi disimpan per browser (per user/perangkat), bukan di server.
const supported = typeof window !== 'undefined' && 'Notification' in window
const permission = ref<NotificationPermission>(supported ? Notification.permission : 'denied')

let audio: AudioContext | null = null
let lastSound = 0

/** Bunyi "ding" pendek dua nada lewat WebAudio, tanpa file aset. */
function ding() {
  if (Date.now() - lastSound < 1500) return
  lastSound = Date.now()
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') audio.resume().catch(() => {})
    const t = audio.currentTime
    for (const [freq, start] of [[880, 0], [1320, 0.12]] as const) {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t + start)
      gain.gain.exponentialRampToValueAtTime(0.25, t + start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + start + 0.35)
      osc.connect(gain).connect(audio.destination)
      osc.start(t + start)
      osc.stop(t + start + 0.4)
    }
  } catch {
    // browser menolak audio sebelum ada interaksi; abaikan
  }
}

// Browser hanya mengizinkan audio setelah interaksi user; siapkan context pada klik pertama.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    () => {
      try {
        audio ??= new AudioContext()
        audio.resume().catch(() => {})
      } catch {}
    },
    { once: true },
  )
}

export function useNotifyPrefs() {
  const soundOn = useLocalStorage('sc-notify-sound', true)
  const desktopOn = useLocalStorage('sc-notify-desktop', true)

  async function requestPermission() {
    if (!supported) return
    permission.value = await Notification.requestPermission()
  }

  return { supported, permission, soundOn, desktopOn, requestPermission, ding }
}
