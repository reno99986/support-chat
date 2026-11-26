import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { extensionFor, isInlineSafe, mediaKindFor, resolveStoredPath, saveFile } from '../server/lib/storage'

describe('storage', () => {
  const dirs: string[] = []
  afterAll(async () => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))

  it('picks extensions from mimetype, then a safe filename extension', () => {
    expect(extensionFor('image/jpeg')).toBe('.jpg')
    expect(extensionFor('audio/ogg; codecs=opus')).toBe('.ogg')
    expect(extensionFor('application/x-unknown', 'laporan.CSV')).toBe('.csv')
    expect(extensionFor('application/x-unknown', 'evil.ph p')).toBe('.bin')
    expect(extensionFor('application/x-unknown')).toBe('.bin')
  })

  it('saves under YYYY/MM with a uuid name and resolves it back', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sc-storage-'))
    dirs.push(root)
    const rel = await saveFile(root, Buffer.from('halo'), 'text/plain', '../../etc/passwd')
    expect(rel).toMatch(/^\d{4}\/\d{2}\/[0-9a-f-]{36}\.txt$/)
    expect(await readFile(resolveStoredPath(root, rel), 'utf8')).toBe('halo')
  })

  it('refuses paths escaping the storage root', () => {
    expect(() => resolveStoredPath('/srv/storage', '../secret')).toThrow()
    expect(() => resolveStoredPath('/srv/storage', '/etc/passwd')).toThrow()
    expect(() => resolveStoredPath('/srv/storage', '')).toThrow()
  })

  it('routes mimetypes to the right OpenWA send endpoint', () => {
    expect(mediaKindFor('image/png')).toBe('image')
    expect(mediaKindFor('image/gif')).toBe('document')
    expect(mediaKindFor('image/svg+xml')).toBe('document')
    expect(mediaKindFor('video/mp4')).toBe('video')
    expect(mediaKindFor('video/quicktime')).toBe('document')
    expect(mediaKindFor('audio/ogg')).toBe('audio')
    expect(mediaKindFor('application/pdf')).toBe('document')
  })

  it('only serves known media types inline', () => {
    expect(isInlineSafe('image/jpeg')).toBe(true)
    expect(isInlineSafe('image/svg+xml')).toBe(false)
    expect(isInlineSafe('text/html')).toBe(false)
    expect(isInlineSafe('application/pdf')).toBe(false)
  })
})
