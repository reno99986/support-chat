# SPEC UPDATE 02 — Forward notifikasi ke WhatsApp staff & Tiket

Status: **disetujui** (30 Nov 2026, semua rekomendasi dipakai)
Tanggal: 30 November 2026
Dasar: `SPEC.md`, `SPEC-UPDATE-01.md` (resolve per pesan, status dikerjakan/dites).

## Ringkasan

| Fitur | Inti | Milestone |
|---|---|---|
| D. Forward ke WhatsApp staff | Tiap akun punya nomor WA. Kalau ada chat masuk yang belum dibuka siapa pun selama 10 menit, SupportChat mengirim pengingat ke nomor staff yang mengaktifkan forward. | 10 |
| E. Tiket ✅ selesai di kode (milestone 11) | Beberapa pesan (dari satu percakapan) dikelompokkan jadi satu tiket bernomor, dengan judul, penanggung jawab, prioritas, dan status. Status tiket menggerakkan status pesan-pesannya. | 11 |

Bagian yang ditandai **Rekomendasi** sudah disetujui dan menjadi keputusan.

---

## D. Forward notifikasi ke WhatsApp staff

### D.1 Alur

```
Pesan masuk ─► percakapan unread > 0
                     │  (staff membuka chat / ada balasan → unread = 0, batal)
                     ▼
        10 menit tanpa dibuka & tanpa balasan
                     ▼
Scheduler (tiap 1 menit) ─► kumpulkan percakapan "terlantar"
                     ▼
Untuk tiap staff aktif dengan forward ON (+ sesuai jamnya):
   kirim 1 pesan ringkasan dari nomor support ke nomor WA staff
                     ▼
Tandai percakapan sudah di-forward (tidak dikirim ulang sampai episode berikutnya)
```

### D.2 Definisi "belum dibaca"

**Rekomendasi:** pakai `conversations.unread_count` yang sudah ada. Percakapan dianggap terlantar kalau:

- `unread_count > 0`, dan
- pesan masuk **pertama yang belum dibaca** sudah berumur ≥ *N* menit (default 10, diatur admin), dan
- belum di-forward pada episode unread ini.

`unread_count` kembali ke 0 kalau ada staff yang membuka chat atau ada balasan (dari staff, HP, atau auto-reply).
Read state per user tidak dibuat (sesuai SPEC §5), jadi cukup satu staff membuka chat untuk membatalkan forward.

Kolom baru di `conversations`:
- `unread_since` (datetime): waktu pesan masuk pertama sejak unread terakhir 0. Diisi saat ingest, dikosongkan saat unread jadi 0.
- `forwarded_at` (datetime): kapan episode ini sudah di-forward. Dikosongkan bersamaan dengan `unread_since`.

### D.3 Pengaturan

**Per akun** (halaman profil sendiri, dan admin bisa mengubah di Admin → Users):

| Field | Keterangan |
|---|---|
| Nomor WhatsApp | Dinormalisasi seperti "Chat baru" (`08…` jadi `628…`), lalu dicek ke OpenWA `contacts/check`. Unik antar akun. |
| Forward aktif | On/off. Default off. |
| Hanya di jam kerja | **Rekomendasi:** default on. Memakai jam kerja yang sudah ada di pengaturan auto-reply. |
| Termasuk grup | Default on. |

**Global** (Admin → Pengaturan, feature flag baru `forward_unread`, default off):
- Batas waktu: 10 menit (pilihan 5–120).
- Isi pratinjau pesan: on/off. **Rekomendasi:** on, dipotong 80 karakter.
- Maksimum 1 pesan forward per staff per 5 menit (anti-spam / risiko ban).

### D.4 Isi pesan forward

Satu pesan ringkasan per staff per putaran scheduler (bukan satu pesan per chat):

```
🔔 SupportChat: 3 chat belum dibuka > 10 menit

• Rina Toko Maju (2 pesan, 14 menit): "printer tidak bisa…"
• Tim Cabang [grup] (1 pesan, 11 menit): "stok cabang 3…"
• +62 812-3456-7890 (1 pesan, 10 menit)

Buka: https://support.inotive.my.id/?c=12
```

Link `?c=` mengarah ke chat terlama. Kalau ada lebih dari 5 chat, sisanya diringkas jadi "+N chat lain".

### D.5 Hal penting yang ikut dibuat

1. **Nomor staff tidak boleh masuk inbox.** Pesan forward dikirim dari nomor support ke nomor staff, sehingga
   OpenWA mengirim echo `message.sent`. Kalau staff membalas, juga ada `message.received`. Ingest harus
   **mengabaikan** chat dengan nomor yang terdaftar di akun mana pun (aktif maupun nonaktif). Event itu tidak
   membuat percakapan dan tidak memicu auto-reply.
2. **Risiko ban WhatsApp:** pesan otomatis ke nomor yang sama berulang-ulang bisa dianggap spam. Karena itu:
   satu pesan ringkasan, jeda per staff, dan default off. Staff disarankan menyimpan nomor support di
   kontaknya.
3. **Session WA tidak ready** (`wa_status` ≠ ready): scheduler tidak mengirim apa pun, cukup mencatat ke log.
4. **Scheduler:** plugin Nitro dengan `setInterval` 60 detik dan guard supaya tidak berjalan dobel, memakai
   pola yang sama dengan `cleanup.ts`. Aman karena aplikasi berjalan satu instance (SPEC §9).
5. **Log forward:** tabel `notification_forwards` (user_id, conversation_ids JSON, wa_message_id, status
   sent/failed, error, created_at) untuk audit dan untuk menghitung jeda. Dibersihkan setelah 30 hari.

### D.6 API & UI

- `GET/PATCH /api/me` — nama, nomor WA, preferensi forward (user sendiri).
- `PATCH /api/users/:id` — admin bisa mengisi nomor dan preferensi akun lain.
- `POST /api/me/forward-test` — kirim pesan uji ke nomor sendiri, dibatasi 1 per menit.
- UI: menu akun di header berisi **Profil & notifikasi** (form nomor + toggle + tombol "Kirim pesan uji").
  Di Admin → Users ada kolom nomor dan status forward.

### D.7 Kriteria terima

- Chat masuk yang tidak dibuka 10 menit → staff dengan forward ON menerima tepat satu pesan WA.
- Kalau ada staff yang membuka chat di menit ke-9 → tidak ada forward.
- Setelah di-forward, pesan baru di chat yang sama tidak memicu forward lagi sampai chat dibuka (episode baru).
- Balasan staff ke nomor support dari HP pribadinya tidak muncul di inbox.
- Feature flag off atau session WA tidak ready → tidak ada pengiriman.

---

## E. Tiket

### E.1 Konsep

Tiket = satu masalah pelanggan yang perlu ditindaklanjuti. Isinya beberapa pesan masuk yang dipilih staff.
Contoh: di grup "Tim Cabang", tiga pesan Dedi soal printer menjadi tiket **#T-0012 "Printer struk cabang 2
mati"**.

- **Rekomendasi:** satu tiket hanya berisi pesan dari **satu percakapan**. Satu percakapan boleh punya banyak
  tiket. Pesan hanya bisa masuk ke **satu** tiket.
- Status tiket memakai status yang sama dengan pesan: **Belum selesai · Sedang dikerjakan · Sedang dites ·
  Selesai**. Status pesan di dalam tiket mengikuti status tiketnya (lihat E.4).

### E.2 Membuat tiket

1. Di chat, masuk **mode pilih** (klik kanan / tahan → Pilih beberapa pesan), pilih pesan-pesan masuk.
2. Klik **Buat tiket**. Muncul form:
   - Judul: wajib, otomatis diisi dari pesan pertama (60 karakter).
   - Deskripsi: opsional.
   - Prioritas: Rendah / Normal / Tinggi / Mendesak (default Normal).
   - Penanggung jawab: daftar staff (default kamu).
   - Status awal: default **Sedang dikerjakan**.
3. Pesan yang sudah ada di tiket lain ditolak, dengan keterangan "sudah di #T-0009".

Juga ada **Tambah ke tiket…** di menu bubble / mode pilih (pilih tiket terbuka di percakapan itu) dan **Keluarkan
dari tiket**.

### E.3 Tampilan

- **Bubble**: chip kecil `#T-0012` di bawah bubble. Klik chip untuk membuka panel tiket.
- **Header chat**: tombol **Tiket (2)** membuka panel kanan berisi daftar tiket percakapan ini.
- **Halaman `/tickets`** (menu baru di header, untuk semua staff):
  - tabel/daftar: nomor, judul, percakapan, prioritas, status, penanggung jawab, umur;
  - filter status, prioritas, penanggung jawab ("Tiket saya"), dan pencarian.
- **Detail tiket** (`/tickets/:id` atau panel):
  - judul dan deskripsi bisa diedit;
  - dropdown status, prioritas, dan penanggung jawab;
  - daftar pesan yang dikelompokkan (klik untuk lompat ke pesan di chat);
  - riwayat aktivitas (dibuat, status berubah, pesan ditambah, penanggung jawab diganti), siapa dan kapan.
- **Inbox**: badge jumlah tiket terbuka per percakapan (opsional, kalau tidak terlalu ramai).

### E.4 Hubungan status tiket ↔ status pesan

**Rekomendasi:** tiket memegang status. Saat status tiket diubah, semua pesannya ikut diubah lewat
`setMessagesStatus` yang sudah ada:

| Status tiket | Pesan di dalamnya |
|---|---|
| Belum selesai | `open` |
| Sedang dikerjakan | `in_progress` oleh yang mengubah |
| Sedang dites | `testing` |
| Selesai | `resolved`, label "Diselesaikan oleh X" |

- Mengubah status **satu pesan** yang ada di dalam tiket tetap boleh, tapi muncul keterangan "bagian dari
  #T-0012". Status tiket tidak berubah otomatis, kecuali semua pesannya sudah selesai: tiket ikut ditandai
  Selesai.
- Membuka lagi tiket yang sudah Selesai mengikuti aturan yang sama dengan membuka lagi pesan (penyelesai
  atau admin).
- `open_count`, `progress_count`, dan `testing_count` percakapan tetap dihitung dari pesan, jadi tidak ada
  penghitungan ganda.

### E.5 Nomor tiket

`T-` diikuti id tiket 4 digit (`T-0001`; lebih dari 9999 menjadi `T-12345`). Nomornya diturunkan langsung dari
`tickets.id` (auto-increment), jadi tidak perlu counter terpisah dan tidak mungkin ada nomor ganda. Pencarian
menerima `T-0012`, `t12`, `#12`, atau `12`.

### E.6 Memberi tahu pelanggan (opsional)

Checkbox di form tiket: **Kirim nomor tiket ke pelanggan**. Isinya:
"Laporan Anda kami catat dengan nomor #T-0012. Kami kabari setelah selesai." Template bisa diatur admin.
Saat tiket Selesai, ada tombol opsional **Kabari pelanggan**.
**Rekomendasi:** default **off**, karena pesan ke pelanggan sebaiknya disengaja.

### E.7 Model data

```
tickets
  id, number (unik, "T-0012"), conversation_id → conversations (cascade)
  title varchar(191), description text null
  status enum(open, in_progress, testing, resolved)
  priority enum(low, normal, high, urgent) default normal
  assignee_user_id → users (set null), created_by_user_id → users (set null)
  resolved_at, resolved_by_user_id, created_at, updated_at
  index (status, priority), (assignee_user_id, status), (conversation_id)

ticket_messages
  ticket_id → tickets (cascade), message_id → messages (cascade) UNIQUE   -- 1 pesan = 1 tiket

ticket_events
  id, ticket_id → tickets (cascade), user_id → users (set null)
  type enum(created, status, priority, assignee, title, messages_added, messages_removed, comment)
  data JSON, created_at
```

Menghapus percakapan ikut menghapus tiketnya (cascade).

### E.8 API

- `GET /api/tickets?status&priority&assignee=me|id&q&cursor`
- `POST /api/tickets` `{ conversationId, messageIds, title, description?, priority?, assigneeUserId?, status?, notifyCustomer? }`
- `GET /api/tickets/:id` (detail + pesan + aktivitas)
- `PATCH /api/tickets/:id` (title, description, priority, assigneeUserId, status)
- `POST /api/tickets/:id/messages` `{ messageIds }` / `DELETE /api/tickets/:id/messages` `{ messageIds }`
- `GET /api/conversations/:id/tickets`
- `DELETE /api/tickets/:id` (admin) — menghapus tiket, pesannya tetap ada.
- SSE: `ticket.updated { ticketId, conversationId }`
- Pesan di `GET …/messages` mendapat field `ticket: { id, number } | null`.

### E.9 Kriteria terima

- Pilih 3 pesan → Buat tiket → muncul `#T-0001`, chip di ketiga bubble, dan pesan berstatus sedang dikerjakan.
- Tiket diubah ke Selesai → ketiga pesan selesai, label "Diselesaikan oleh X", `open_count` turun 3.
- Pesan yang sudah di tiket lain tidak bisa ditambahkan ke tiket kedua.
- Halaman `/tickets` menampilkan filter "Tiket saya" dan perubahan status muncul realtime di browser lain.
- Semua perubahan tercatat di riwayat aktivitas.

---

## Keputusan (disetujui: semua rekomendasi)

| # | Pertanyaan | Rekomendasi |
|---|---|---|
| 1 | Forward dihitung dari "belum dibuka siapa pun" (unread global) atau "belum dibalas / belum selesai"? | Belum dibuka siapa pun (unread global) |
| 2 | Forward ke semua staff yang ON, atau hanya penanggung jawab chat/tiket? | Semua staff yang ON (belum ada assign chat) |
| 3 | Forward hanya di jam kerja? | Default ya, per akun bisa diubah |
| 4 | Satu tiket hanya dari satu percakapan? | Ya, satu percakapan |
| 5 | Status tiket menggerakkan status pesan? | Ya |
| 6 | Format nomor tiket | `T-0001` |
| 7 | Kirim nomor tiket ke pelanggan | Opsional, default off |

## Milestone

10. **Forward**: kolom nomor dan preferensi di `users`, `unread_since`/`forwarded_at`, ingest mengabaikan nomor
    staff, scheduler, halaman profil, pesan uji, test (episode, jeda, jam kerja, abaikan nomor staff).
11. **Tiket**: tabel dan migrasi, service (buat/tambah/keluarkan/ubah status yang tersinkron ke pesan, nomor
    urut), API dan SSE, UI (mode pilih → Buat tiket, chip di bubble, panel tiket di chat, halaman
    `/tickets`, detail + aktivitas), test.

Milestone 10 dan 11 tidak saling bergantung. Aku sarankan **11 (tiket) dikerjakan dulu**, karena hanya
melibatkan SupportChat. Forward butuh uji kirim WA sungguhan ke nomor staff di server.
