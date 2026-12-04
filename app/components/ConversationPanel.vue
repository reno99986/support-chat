<script setup lang="ts">
import type { ConversationDetail, NoteItem } from '#shared/types/api'

const props = defineProps<{ conversation: ConversationDetail }>()
const emit = defineEmits<{ close: [] }>()

const toast = useToast()
const { user } = useUserSession()
const { me } = useMe()
const realtime = useRealtime()
const notesEnabled = computed(() => !!me.value?.features.notes)
const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Coba lagi.'

// --- pengingat ke grup (SPEC-UPDATE-04) -----------------------------------------------------------
const reminderOn = ref(props.conversation.forwardMode !== 'off')
watch(
  () => props.conversation.forwardMode,
  (m) => (reminderOn.value = m !== 'off'),
)
const savingReminder = ref(false)
async function setReminder(on: boolean) {
  reminderOn.value = on
  savingReminder.value = true
  try {
    await $fetch(`/api/conversations/${props.conversation.id}`, { method: 'PATCH', body: { forwardMode: on ? 'default' : 'off' } })
  } catch (err) {
    reminderOn.value = !on
    toast.add({ title: 'Gagal menyimpan', description: errorOf(err), color: 'error' })
  } finally {
    savingReminder.value = false
  }
}

// --- nama tampilan kontak -----------------------------------------------------------------------------
const editingName = ref(false)
const nameDraft = ref('')
const savingName = ref(false)
function startEditName() {
  nameDraft.value = props.conversation.contact?.displayName ?? ''
  editingName.value = true
}
async function saveName() {
  const contact = props.conversation.contact
  if (!contact) return
  savingName.value = true
  try {
    await $fetch(`/api/contacts/${contact.id}`, { method: 'PATCH', body: { displayName: nameDraft.value.trim() || null } })
    editingName.value = false
  } catch (err) {
    toast.add({ title: 'Gagal menyimpan nama', description: errorOf(err), color: 'error' })
  } finally {
    savingName.value = false
  }
}

// --- catatan internal ---------------------------------------------------------------------------------
const notes = ref<NoteItem[]>([])
const loadingNotes = ref(false)
const draft = ref('')
const savingNote = ref(false)

async function loadNotes() {
  if (!notesEnabled.value) return
  loadingNotes.value = !notes.value.length
  try {
    notes.value = await $fetch<NoteItem[]>(`/api/conversations/${props.conversation.id}/notes`)
  } catch {
    // fitur bisa saja baru dimatikan; daftar dikosongkan lewat watcher notesEnabled
  } finally {
    loadingNotes.value = false
  }
}

async function addNote() {
  const body = draft.value.trim()
  if (!body || savingNote.value) return
  savingNote.value = true
  try {
    const note = await $fetch<NoteItem>(`/api/conversations/${props.conversation.id}/notes`, { method: 'POST', body: { body } })
    if (!notes.value.some((n) => n.id === note.id)) notes.value.push(note)
    draft.value = ''
  } catch (err) {
    toast.add({ title: 'Gagal menyimpan catatan', description: errorOf(err), color: 'error' })
  } finally {
    savingNote.value = false
  }
}

async function removeNote(n: NoteItem) {
  if (!confirm('Hapus catatan ini?')) return
  try {
    await $fetch(`/api/notes/${n.id}`, { method: 'DELETE' })
    notes.value = notes.value.filter((x) => x.id !== n.id)
  } catch (err) {
    toast.add({ title: 'Gagal menghapus catatan', description: errorOf(err), color: 'error' })
  }
}

function onNoteKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    addNote()
  }
}

watch(() => props.conversation.id, () => {
  notes.value = []
  editingName.value = false
  loadNotes()
}, { immediate: true })
watch(notesEnabled, (on) => (on ? loadNotes() : (notes.value = [])))
realtime.on('notes.changed', (d: { conversationId: number }) => {
  if (d.conversationId === props.conversation.id) loadNotes()
})
realtime.on('reconnect', loadNotes)
</script>

<template>
  <div class="flex flex-col h-full min-h-0 bg-default">
    <div class="flex items-center justify-between gap-2 px-4 h-14 border-b border-default shrink-0">
      <h2 class="font-medium">Info {{ conversation.type === 'group' ? 'grup' : 'kontak' }}</h2>
      <UButton icon="i-lucide-x" color="neutral" variant="ghost" aria-label="Tutup panel" @click="emit('close')" />
    </div>

    <div class="flex-1 overflow-y-auto min-h-0">
      <section class="px-4 py-4 space-y-3 border-b border-default">
        <div class="flex items-center gap-3">
          <UAvatar
            size="lg"
            :text="conversation.type === 'group' ? undefined : initials(conversation.title)"
            :icon="conversation.type === 'group' ? 'i-lucide-users' : undefined"
          />
          <div class="min-w-0">
            <div class="font-medium truncate">{{ conversation.title }}</div>
            <div class="text-xs text-muted truncate">
              {{ conversation.phone ? `+${conversation.phone}` : conversation.chatId }}
            </div>
          </div>
        </div>

        <template v-if="conversation.contact">
          <div class="text-sm space-y-1">
            <div class="flex gap-2">
              <span class="text-muted w-24 shrink-0">Nama WA</span>
              <span class="truncate">{{ conversation.contact.pushName ?? '–' }}</span>
            </div>
            <div class="flex gap-2 items-center">
              <span class="text-muted w-24 shrink-0">Nama tampilan</span>
              <span v-if="!editingName" class="truncate flex-1">{{ conversation.contact.displayName ?? '–' }}</span>
              <UButton
                v-if="!editingName"
                size="xs"
                color="neutral"
                variant="ghost"
                icon="i-lucide-pencil"
                aria-label="Ubah nama tampilan"
                @click="startEditName"
              />
            </div>
          </div>
          <form v-if="editingName" class="flex gap-2" @submit.prevent="saveName">
            <UInput v-model="nameDraft" size="sm" class="flex-1" placeholder="Kosongkan untuk pakai nama WA" autofocus />
            <UButton type="submit" size="sm" :loading="savingName">Simpan</UButton>
            <UButton size="sm" color="neutral" variant="ghost" @click="editingName = false">Batal</UButton>
          </form>
        </template>

        <div v-if="conversation.isInternal" class="text-xs text-muted flex items-start gap-1.5">
          <UIcon name="i-lucide-bell-ring" class="size-4 shrink-0 text-primary" />
          Grup internal: tujuan pengingat "belum dibalas". Tidak memicu pengingat atau auto-reply.
        </div>
        <div v-else class="flex items-start justify-between gap-3">
          <div>
            <div class="text-sm">Pengingat ke grup</div>
            <p class="text-xs text-muted">Kirim pengingat ke grup tim kalau pesan di sini lama belum dibuka/dibalas.</p>
          </div>
          <USwitch :model-value="reminderOn" :loading="savingReminder" aria-label="Pengingat ke grup" @update:model-value="setReminder" />
        </div>
      </section>

      <section v-if="notesEnabled" class="px-4 py-4 space-y-3">
        <div>
          <h3 class="text-sm font-medium flex items-center gap-1.5">
            <UIcon name="i-lucide-sticky-note" class="size-4" /> Catatan internal
          </h3>
          <p class="text-xs text-muted">Hanya terlihat oleh staff, tidak dikirim ke pelanggan.</p>
        </div>

        <div v-if="loadingNotes" class="text-sm text-muted">Memuat…</div>
        <p v-else-if="!notes.length" class="text-sm text-muted">Belum ada catatan.</p>
        <ul v-else class="space-y-2">
          <li
            v-for="n in notes"
            :key="n.id"
            class="group rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-3 py-2"
          >
            <div class="flex items-center gap-2 text-xs text-muted">
              <span class="font-medium text-default">{{ n.user.name }}</span>
              <span>{{ new Date(n.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) }}</span>
              <UButton
                v-if="n.user.id === user?.id || user?.role === 'admin'"
                class="ml-auto opacity-60 group-hover:opacity-100"
                size="xs"
                color="neutral"
                variant="ghost"
                icon="i-lucide-trash-2"
                aria-label="Hapus catatan"
                @click="removeNote(n)"
              />
            </div>
            <p class="text-sm whitespace-pre-wrap break-words">{{ n.body }}</p>
          </li>
        </ul>

        <form class="space-y-2" @submit.prevent="addNote">
          <UTextarea
            v-model="draft"
            :rows="2"
            :maxrows="6"
            autoresize
            placeholder="Tulis catatan… (Ctrl+Enter simpan)"
            class="w-full"
            :maxlength="2000"
            @keydown="onNoteKeydown"
          />
          <div class="flex justify-end">
            <UButton type="submit" size="sm" icon="i-lucide-plus" :loading="savingNote" :disabled="!draft.trim()">
              Tambah catatan
            </UButton>
          </div>
        </form>
      </section>
    </div>
  </div>
</template>
