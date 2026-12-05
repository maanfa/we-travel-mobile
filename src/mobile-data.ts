import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { Inflate } from 'fflate'

const SCHEMA_VERSION = 4
const MiB = 1024 * 1024
const MAX_ZIP_BYTES = 64 * MiB
const MAX_EXPANDED_BYTES = 96 * MiB
const MAX_JSON_BYTES = 4 * MiB
const MAX_PHOTO_BYTES = 4 * MiB
const MAX_ENTRIES = 3000
const MAX_PHOTOS = 200
const MAX_TRIP_URL_CACHES = 4
const LAN_PHOTO_BUDGET = 24 * MiB
const ID = /^[A-Za-z0-9_-]{1,128}$/
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/
const DATA_DIR = 'trips/'
const MANIFEST = 'wetravel-export.json'

type JsonObject = Record<string, unknown>
type Trip = JsonObject & { id: string; title: string; startDate: string; createdAt: string }
type TripDetail = { trip: Trip; items: JsonObject[] }
type SavedTrip = TripDetail & { id: string; photos: Map<string, Blob> }
type TripSummary = Trip & {
  itemCount: number
  /** 从电脑端同步下来的指纹；没有就是 ZIP 导入或从未同步过 */
  syncedRev?: string
  syncedAt?: string
  /** 电脑端已删除、用户选择保留本地副本 */
  removedOnDesktop?: boolean
}
type Lan = { origin: string; token: string }
type Pairing = {
  id: 'current'
  origin: string
  token: string
  pairedAt: string
  lastCheckedAt?: string
  lastSyncedAt?: string
}

/** 一趟待同步的行程：新增 / 有更新 / 电脑端已删除 */
export interface DesktopUpdate {
  id: string
  title: string
  kind: 'added' | 'updated' | 'removed'
  itemCount: number
  attachmentCount: number
}

export interface UpdateReport {
  /** 电脑端没有 /api/rev 时为 false，只能全量同步 */
  supported: boolean
  origin: string
  added: DesktopUpdate[]
  updated: DesktopUpdate[]
  removed: DesktopUpdate[]
  unchanged: number
  checkedAt: string
}

export interface SyncResult {
  trips: number
  photos: number
  photosSkipped: number
  bytes: number
}
type Route = { kind: 'health' } | { kind: 'list' } | { kind: 'detail'; id: string } | { kind: 'photo'; id: string; name: string }
type ZipEntry = { name: string; start: number; end: number; length: number; method: number; crc: number }

let server: Lan | undefined
let selection = 0
let dbPromise: Promise<IDBDatabase> | undefined
const imageUrls = new Map<string, Map<string, { url: string; bytes: number }>>()
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

function route(url: string): Route | undefined {
  if (!url.startsWith('/api/') || /[\\#\u0000-\u0020\u007f]/.test(url)) return
  const path = url.split('?', 1)[0]
  if (path === '/api/health') return { kind: 'health' }
  if (path === '/api/trips') return { kind: 'list' }
  const parts = path.split('/')
  if (parts[2] !== 'trips') return
  try {
    const id = decodeURIComponent(parts[3] ?? '')
    if (!ID.test(id)) return
    if (parts.length === 4) return { kind: 'detail', id }
    if (parts.length === 6 && parts[4] === 'attachments') {
      const name = decodeURIComponent(parts[5] ?? '')
      if (FILE.test(name)) return { kind: 'photo', id, name }
    }
  } catch { /* invalid percent encoding */ }
}

function apiPath(r: Route): string {
  if (r.kind === 'health') return '/api/health'
  if (r.kind === 'list') return '/api/trips'
  if (r.kind === 'detail') return `/api/trips/${r.id}`
  if (r.kind === 'photo') return `/api/trips/${r.id}/attachments/${encodeURIComponent(r.name)}`
  throw new Error('未知移动端接口')
}

function database(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('wetravel-mobile', 2)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('details')) db.createObjectStore('details', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('summaries')) db.createObjectStore('summaries', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('pairing')) db.createObjectStore('pairing', { keyPath: 'id' })
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          dbPromise = undefined
        }
        resolve(db)
      }
    }).catch((error: unknown) => {
      dbPromise = undefined
      throw error
    })
  }
  return dbPromise
}

function idbResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function idbDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('本地存储事务已取消'))
  })
}

function clearImages(id?: string): void {
  for (const [tripId, urls] of imageUrls) {
    if (id !== undefined && id !== tripId) continue
    for (const { url } of urls.values()) URL.revokeObjectURL(url)
    imageUrls.delete(tripId)
  }
}

function cacheImages(id: string, photos: ReadonlyMap<string, Blob>): void {
  // Keep existing URLs stable for repeated reads. Import/source changes invalidate explicitly.
  const urls = imageUrls.get(id) ?? new Map<string, string>()
  imageUrls.delete(id)
  for (const [name, blob] of photos) {
    if (!urls.has(name)) urls.set(name, { url: URL.createObjectURL(blob), bytes: blob.size })
  }
  imageUrls.set(id, urls)
  while (imageUrls.size > MAX_TRIP_URL_CACHES) clearImages(imageUrls.keys().next().value as string)
}

function photoType(name: string): string | undefined {
  switch (name.split('.').pop()?.toLowerCase()) {
    case 'jpg':
    case 'jpeg': return 'image/jpeg'
    case 'png': return 'image/png'
    case 'webp': return 'image/webp'
    case 'gif': return 'image/gif'
  }
}

function hasRasterSignature(bytes: Uint8Array, type: string): boolean {
  const starts = (...magic: number[]) => magic.every((byte, i) => bytes[i] === byte)
  switch (type) {
    case 'image/jpeg': return starts(0xff, 0xd8, 0xff)
    case 'image/png': return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    case 'image/gif': return starts(0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
    case 'image/webp': return starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    default: return false
  }
}

function photoBlob(name: string, bytes: Uint8Array): Blob | undefined {
  // Old servers chose an extension from the upload header; accept actual raster type,
  // not active content renamed to a photo extension.
  const preferred = photoType(name)
  if (!preferred || bytes.length > MAX_PHOTO_BYTES) return
  const actual = [preferred, 'image/jpeg', 'image/png', 'image/webp', 'image/gif']
    .find((type) => hasRasterSignature(bytes, type))
  if (actual) return new Blob([new Uint8Array(bytes)], { type: actual })
}

function parsePair(input: string): Lan {
  const text = input.trim()
  if (!text || /[\\\u0000-\u0020\u007f]/.test(text)) throw new Error('请输入有效的 WeTravel 配对地址')
  let url: URL
  try {
    url = new URL(text.includes('://') ? text : `http://${text}`)
  } catch {
    throw new Error('请输入有效的 WeTravel 配对地址')
  }
  const token = url.searchParams.get('k') ?? ''
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password ||
      url.pathname !== '/' || url.hash || Array.from(url.searchParams.keys()).some((key) => key !== 'k') ||
      url.searchParams.getAll('k').length > 1 || (token && !/^[A-Za-z0-9_-]{1,256}$/.test(token))) {
    throw new Error('请输入电脑端生成的 WeTravel 配对链接')
  }
  return { origin: url.origin, token }
}

export function scannedPairOrigin(input: string): string {
  const link = parsePair(input)
  if (!/^https?:\/\//i.test(input.trim()) || !link.token) {
    throw new Error('请扫描电脑端「手机」面板中的配对二维码')
  }
  return link.origin
}

async function lanJson(link: Lan, path: string): Promise<Response> {
  const url = `${link.origin}${path}`
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (link.token) headers['x-wetravel-token'] = link.token
  if (!Capacitor.isNativePlatform()) {
    return fetch(url, { headers, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000) })
  }
  const result = await CapacitorHttp.get({ url, headers, disableRedirects: true, connectTimeout: 5000, readTimeout: 8000 })
  if (result.status < 200 || result.status > 599) throw new Error('电脑返回了无效的 HTTP 状态')
  if (result.status === 204 || result.status === 205 || result.status === 304) {
    return new Response(null, { status: result.status })
  }
  if (result.status >= 300 && result.status < 400) return json({ error: '电脑地址不能重定向' }, result.status)
  if (typeof result.data === 'string') {
    return new Response(result.data, { status: result.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
  return json(result.data ?? null, result.status)
}

async function lanPhoto(link: Lan, id: string, name: string): Promise<Blob | undefined> {
  const url = `${link.origin}${apiPath({ kind: 'photo', id, name })}`
  const headers: Record<string, string> = {}
  if (link.token) headers['x-wetravel-token'] = link.token
  try {
    if (!Capacitor.isNativePlatform()) {
      const response = await fetch(url, { headers, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(3000) })
      if (!response.ok) return
      const reader = response.body?.getReader()
      if (!reader) return
      const chunks: Uint8Array[] = []
      let length = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          length += value.length
          if (length > MAX_PHOTO_BYTES) { await reader.cancel(); return }
          chunks.push(value)
        }
      } finally {
        reader.releaseLock()
      }
      const bytes = new Uint8Array(length)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
      return photoBlob(name, bytes)
    }
    const response = await CapacitorHttp.get({
      url, headers, responseType: 'arraybuffer', disableRedirects: true, connectTimeout: 3000, readTimeout: 3000,
    })
    if (response.status !== 200 || typeof response.data !== 'string') return
    const maxBase64 = Math.ceil(MAX_PHOTO_BYTES / 3) * 4
    // Android Base64.DEFAULT adds line breaks, including a final newline.
    if (response.data.length > maxBase64 + Math.ceil(maxBase64 / 76) * 2) return
    const base64 = response.data.replace(/[\t\n\f\r ]/g, '')
    if (base64.length > maxBase64) return
    const decoded = atob(base64)
    const bytes = new Uint8Array(decoded.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = decoded.charCodeAt(i)
    return photoBlob(name, bytes)
  } catch {
    // A missing / unreachable individual photo must not prevent reading itinerary data.
    return undefined
  }
}

function referencedPhotos(payload: unknown): string[] {
  const names = new Set<string>()
  const add = (value: unknown) => {
    if (names.size < MAX_PHOTOS && typeof value === 'string' && FILE.test(value) && photoType(value)) names.add(value)
  }
  if (!isObject(payload)) return []
  if (isObject(payload.trip) && Array.isArray(payload.trip.cities)) {
    for (const city of payload.trip.cities) if (isObject(city)) add(city.photo)
  }
  if (Array.isArray(payload.items)) {
    for (const item of payload.items) {
      if (!isObject(item)) continue
      add(item.photo)
      if (Array.isArray(item.photos)) for (const photo of item.photos) add(photo)
      if (names.size >= MAX_PHOTOS) break
    }
  }
  return [...names]
}

async function primeLanPhotos(link: Lan, id: string, payload: unknown): Promise<void> {
  const names = referencedPhotos(payload).filter((name) => !imageUrls.get(id)?.has(name))
  const photos = new Map<string, Blob>()
  const deadline = Date.now() + 6000
  let size = [...(imageUrls.get(id)?.values() ?? [])].reduce((total, image) => total + image.bytes, 0)
  let cursor = 0
  async function worker(): Promise<void> {
    while (server === link && Date.now() < deadline && size < LAN_PHOTO_BUDGET && cursor < names.length) {
      const name = names[cursor++]!
      const blob = await lanPhoto(link, id, name)
      if (blob && size + blob.size <= LAN_PHOTO_BUDGET) {
        size += blob.size
        photos.set(name, blob)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, names.length) }, worker))
  if (server === link) cacheImages(id, photos)
}

/** Current source: live read from the paired desktop, or the local snapshot. */
export function mobileMode(): 'local' | 'lan' {
  return server ? 'lan' : 'local'
}

export function useMobileLocal(): void {
  selection++
  if (server) clearImages()
  server = undefined
}

async function readPairing(): Promise<Pairing | undefined> {
  const db = await database()
  const row = await idbResult<Pairing | undefined>(
    db.transaction('pairing').objectStore('pairing').get('current'),
  )
  return row && row.id === 'current' && typeof row.origin === 'string' ? row : undefined
}

async function writePairing(row: Pairing): Promise<void> {
  const db = await database()
  const tx = db.transaction('pairing', 'readwrite')
  const done = idbDone(tx)
  tx.objectStore('pairing').put(row)
  await done
}

async function dropPairing(): Promise<void> {
  const db = await database()
  const tx = db.transaction('pairing', 'readwrite')
  const done = idbDone(tx)
  tx.objectStore('pairing').delete('current')
  await done
}

async function touchPairing(patch: Partial<Pick<Pairing, 'lastCheckedAt' | 'lastSyncedAt'>>): Promise<void> {
  const row = await readPairing()
  if (row) await writePairing({ ...row, ...patch })
}

/** Paired desktop address (no token) plus sync timestamps, for display. */
export async function pairingInfo(): Promise<
  { origin: string; pairedAt: string; lastCheckedAt?: string; lastSyncedAt?: string } | undefined
> {
  const row = await readPairing()
  return row
    ? { origin: row.origin, pairedAt: row.pairedAt, lastCheckedAt: row.lastCheckedAt, lastSyncedAt: row.lastSyncedAt }
    : undefined
}

/** Forget the pairing and its read token, and return to the local snapshot. */
export async function forgetPairing(): Promise<void> {
  selection++
  if (server) clearImages()
  server = undefined
  await dropPairing()
}

/**
 * Restore a stored pairing at startup. A network failure keeps the pairing (retry later);
 * an expired token drops it. Returns the resulting mode.
 */
export async function restorePairing(): Promise<'local' | 'lan'> {
  const row = await readPairing()
  if (!row) return 'local'
  const link: Lan = { origin: row.origin, token: row.token }
  const attempt = ++selection
  try {
    const response = await lanJson(link, '/api/trips')
    if (response.status === 401) {
      await dropPairing()
      return 'local'
    }
    if (!response.ok) return 'local'
    const data: unknown = await response.json().catch(() => null)
    if (!isObject(data) || !Array.isArray(data.trips)) return 'local'
    if (attempt !== selection) return mobileMode()
    clearImages()
    server = link
    return 'lan'
  } catch {
    // 电脑不在同一局域网：留着配对，下次再试
    return 'local'
  }
}

/** Validate real list access (health is public); failed pairing leaves current source intact. */
export async function setMobileServer(input: string): Promise<void> {
  const link = parsePair(input)
  const attempt = ++selection
  const response = await lanJson(link, '/api/trips')
  if (response.status === 401) throw new Error('配对链接已失效，请从电脑端获取新链接')
  if (!response.ok) throw new Error(`无法连接 WeTravel（HTTP ${response.status}）`)
  const data: unknown = await response.json().catch(() => null)
  if (!isObject(data) || !Array.isArray(data.trips)) throw new Error('地址未返回 WeTravel 行程列表')
  if (attempt !== selection) throw new Error('配对已取消')
  clearImages()
  server = link
  await writePairing({ id: 'current', origin: link.origin, token: link.token, pairedAt: new Date().toISOString() })
}

async function pairedLink(): Promise<Lan> {
  if (server) return server
  const row = await readPairing()
  if (!row) throw new Error('还没有配对电脑，请先扫码或粘贴配对链接')
  return { origin: row.origin, token: row.token }
}

/** 电脑端指纹表；旧版本电脑没有 /api/rev 时返回空表。 */
async function fetchRevisions(link: Lan): Promise<Map<string, string>> {
  const revisions = new Map<string, string>()
  const response = await lanJson(link, '/api/rev').catch(() => undefined)
  if (!response?.ok) return revisions
  const data: unknown = await response.json().catch(() => null)
  if (!isObject(data) || !Array.isArray(data.trips)) return revisions
  for (const row of data.trips) {
    if (isObject(row) && typeof row.id === 'string' && typeof row.rev === 'string') revisions.set(row.id, row.rev)
  }
  return revisions
}

/** 对比电脑端指纹与本地快照，列出新增 / 有更新 / 电脑端已删除的行程。 */
export async function checkDesktopUpdates(): Promise<UpdateReport> {
  const link = await pairedLink()
  const [revResponse, listResponse] = await Promise.all([
    lanJson(link, '/api/rev').catch(() => undefined),
    lanJson(link, '/api/trips'),
  ])
  if (listResponse.status === 401 || revResponse?.status === 401) {
    throw new Error('配对链接已失效，请从电脑端获取新链接')
  }
  if (!listResponse.ok) throw new Error(`无法连接 WeTravel（HTTP ${listResponse.status}）`)
  const listData: unknown = await listResponse.json().catch(() => null)
  if (!isObject(listData) || !Array.isArray(listData.trips)) throw new Error('地址未返回 WeTravel 行程列表')
  const titles = new Map<string, string>()
  for (const row of listData.trips) {
    if (isObject(row) && typeof row.id === 'string' && typeof row.title === 'string') titles.set(row.id, row.title)
  }
  const checkedAt = new Date().toISOString()
  await touchPairing({ lastCheckedAt: checkedAt })

  const empty: UpdateReport = {
    supported: false,
    origin: link.origin,
    added: [],
    updated: [],
    removed: [],
    unchanged: 0,
    checkedAt,
  }
  if (!revResponse?.ok) return empty
  const revData: unknown = await revResponse.json().catch(() => null)
  if (!isObject(revData) || !Array.isArray(revData.trips)) return empty

  const db = await database()
  const local = await idbResult<TripSummary[]>(db.transaction('summaries').objectStore('summaries').getAll())
  const localById = new Map(local.map((row) => [row.id, row]))
  const seen = new Set<string>()
  const added: DesktopUpdate[] = []
  const updated: DesktopUpdate[] = []
  let unchanged = 0
  for (const row of revData.trips) {
    if (!isObject(row) || typeof row.id !== 'string' || typeof row.rev !== 'string') continue
    seen.add(row.id)
    const mine = localById.get(row.id)
    const entry: DesktopUpdate = {
      id: row.id,
      title: titles.get(row.id) ?? mine?.title ?? '未命名行程',
      kind: 'added',
      itemCount: typeof row.itemCount === 'number' ? row.itemCount : 0,
      attachmentCount: typeof row.attachmentCount === 'number' ? row.attachmentCount : 0,
    }
    if (!mine) added.push(entry)
    else if (mine.syncedRev !== row.rev) updated.push({ ...entry, kind: 'updated' })
    else unchanged++
  }
  const removed: DesktopUpdate[] = []
  for (const row of local) {
    // 只管同步下来的行程；ZIP 导入、电脑端本来就没有的不提示
    if (seen.has(row.id) || row.removedOnDesktop || row.syncedRev === undefined) continue
    removed.push({ id: row.id, title: row.title, kind: 'removed', itemCount: row.itemCount, attachmentCount: 0 })
  }
  return { supported: true, origin: link.origin, added, updated, removed, unchanged, checkedAt }
}

/** ZIP 导入与电脑端同步共用的行程归一化，规则只有这一份。 */
function normalizeTrip(raw: JsonObject, id: string): Trip {
  const trip: Trip = {
    ...raw,
    id,
    title: typeof raw.title === 'string' ? raw.title : '',
    startDate: typeof raw.startDate === 'string' ? raw.startDate : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
  }
  delete trip.itemCount
  for (const key of ['origins', 'destinations', 'returns', 'cities', 'journeys']) {
    if (!Array.isArray(trip[key])) trip[key] = []
  }
  return trip
}

async function fetchTripDetail(link: Lan, id: string): Promise<{ trip: Trip; items: JsonObject[] }> {
  const response = await lanJson(link, `/api/trips/${id}`)
  if (response.status === 401) throw new Error('配对链接已失效，请从电脑端获取新链接')
  if (!response.ok) throw new Error(`读取行程失败（HTTP ${response.status}）`)
  const text = await response.text()
  if (text.length > MAX_JSON_BYTES) throw new Error('行程数据超过移动端大小限制')
  let payload: unknown
  try {
    payload = JSON.parse(text) as unknown
  } catch {
    throw new Error('电脑返回的行程数据无法解析')
  }
  if (!isObject(payload) || !isObject(payload.trip) || payload.trip.id !== id ||
      !Array.isArray(payload.items) || !payload.items.every(isObject)) {
    throw new Error('电脑返回的行程数据无效')
  }
  return { trip: normalizeTrip(payload.trip, id), items: payload.items }
}

async function fetchTripPhotos(
  link: Lan,
  id: string,
  payload: unknown,
  keep: ReadonlyMap<string, Blob> | undefined,
  result: SyncResult,
): Promise<Map<string, Blob>> {
  const photos = new Map<string, Blob>()
  const names = referencedPhotos(payload)
  let cursor = 0
  let size = 0
  async function worker(): Promise<void> {
    while (cursor < names.length) {
      const name = names[cursor++]!
      const blob = await lanPhoto(link, id, name)
      if (!blob) {
        // 拉不到就沿用本地旧图，别把已经有的照片弄丢
        const old = keep?.get(name)
        if (old) photos.set(name, old)
        else result.photosSkipped++
        continue
      }
      if (photos.size >= MAX_PHOTOS || size + blob.size > MAX_EXPANDED_BYTES) {
        result.photosSkipped++
        continue
      }
      size += blob.size
      photos.set(name, blob)
      result.photos++
      result.bytes += blob.size
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, names.length) }, worker))
  return photos
}

/**
 * 把电脑端的行程整趟拉到本地（单向快照，电脑端覆盖手机）。
 * 不传 ids 就是全量同步；旧版本电脑没有指纹时也走这条路。
 */
export async function syncFromDesktop(
  options: { ids?: string[]; photos?: boolean; onProgress?: (done: number, total: number) => void } = {},
): Promise<SyncResult> {
  const link = await pairedLink()
  const withPhotos = options.photos !== false
  let ids = options.ids
  if (!ids) {
    const response = await lanJson(link, '/api/trips')
    if (response.status === 401) throw new Error('配对链接已失效，请从电脑端获取新链接')
    if (!response.ok) throw new Error(`无法连接 WeTravel（HTTP ${response.status}）`)
    const data: unknown = await response.json().catch(() => null)
    if (!isObject(data) || !Array.isArray(data.trips)) throw new Error('地址未返回 WeTravel 行程列表')
    ids = data.trips
      .filter((row): row is { id: string } => isObject(row) && typeof row.id === 'string' && ID.test(row.id))
      .map((row) => row.id)
  }
  const revisions = await fetchRevisions(link)
  const db = await database()
  const result: SyncResult = { trips: 0, photos: 0, photosSkipped: 0, bytes: 0 }
  let done = 0
  for (const id of ids) {
    options.onProgress?.(done, ids.length)
    if (!ID.test(id)) throw new Error('非法的行程 id')
    const detail = await fetchTripDetail(link, id)
    const existing = await idbResult<SavedTrip | undefined>(
      db.transaction('details').objectStore('details').get(id),
    )
    const photos = withPhotos
      ? await fetchTripPhotos(link, id, { trip: detail.trip, items: detail.items }, existing?.photos, result)
      // 关掉照片开关时不动本地已有的照片，只更新文字数据
      : new Map<string, Blob>(existing?.photos ?? [])
    const syncedAt = new Date().toISOString()
    const tx = db.transaction(['details', 'summaries'], 'readwrite')
    const finished = idbDone(tx)
    tx.objectStore('details').put({ id, trip: detail.trip, items: detail.items, photos } satisfies SavedTrip)
    tx.objectStore('summaries').put({
      ...detail.trip,
      itemCount: detail.items.length,
      syncedRev: revisions.get(id),
      syncedAt,
      removedOnDesktop: false,
    } satisfies TripSummary)
    await finished
    clearImages(id)
    result.trips++
    done++
  }
  options.onProgress?.(done, ids.length)
  await touchPairing({ lastSyncedAt: new Date().toISOString() })
  return result
}

/** 电脑端已删除、用户选「覆盖」：删掉本地副本。 */
export async function removeLocalTrip(id: string): Promise<void> {
  if (!ID.test(id)) throw new Error('非法的行程 id')
  const db = await database()
  const tx = db.transaction(['details', 'summaries'], 'readwrite')
  const done = idbDone(tx)
  tx.objectStore('details').delete(id)
  tx.objectStore('summaries').delete(id)
  await done
  clearImages(id)
}

/** 电脑端已删除、用户选「拒绝」：保留本地副本，之后不再重复提示。 */
export async function keepLocalTrip(id: string): Promise<void> {
  if (!ID.test(id)) throw new Error('非法的行程 id')
  const db = await database()
  const row = await idbResult<TripSummary | undefined>(
    db.transaction('summaries').objectStore('summaries').get(id),
  )
  if (!row) return
  const tx = db.transaction('summaries', 'readwrite')
  const done = idbDone(tx)
  tx.objectStore('summaries').put({ ...row, removedOnDesktop: true } satisfies TripSummary)
  await done
}

/** Resolve a previously read trip's attachment to a safe object URL. Missing photos return ''. */
export function mobileAttachmentUrl(url: string): string {
  const r = route(url)
  return r?.kind === 'photo' ? imageUrls.get(r.id)?.get(r.name)?.url ?? '' : ''
}

/** Read-only subset of the desktop API, preserving its Response shapes. */
export async function mobileRead(url: string): Promise<Response> {
  const r = route(url)
  if (!r) return json({ error: '不支持的移动端只读接口' }, 404)
  const link = server
  const epoch = selection
  if (r.kind === 'health') {
    if (!link) return json({ ok: true, schemaVersion: SCHEMA_VERSION, features: [], readOnly: true })
    const response = await lanJson(link, apiPath(r))
    if (!response.ok) return response
    const payload: unknown = await response.json()
    return json({ ...(isObject(payload) ? payload : {}), readOnly: true }, response.status)
  }
  if (link) {
    if (r.kind === 'photo') {
      const blob = await lanPhoto(link, r.id, r.name)
      if (!blob) return json({ error: '照片不存在或无法读取' }, 404)
      if (server === link) cacheImages(r.id, new Map([[r.name, blob]]))
      return new Response(blob)
    }
    const response = await lanJson(link, apiPath(r))
    if (response.ok && r.kind === 'detail') {
      const payload: unknown = await response.clone().json().catch(() => null)
      await primeLanPhotos(link, r.id, payload)
    }
    return response
  }
  const db = await database()
  if (r.kind === 'list') {
    const trips = await idbResult<TripSummary[]>(db.transaction('summaries').objectStore('summaries').getAll())
    trips.sort((a, b) => b.startDate.localeCompare(a.startDate) || b.createdAt.localeCompare(a.createdAt))
    return json({ trips })
  }
  if (r.kind === 'photo' || r.kind === 'detail') {
    const saved = await idbResult<SavedTrip | undefined>(db.transaction('details').objectStore('details').get(r.id))
    if (!saved) return json({ error: '行程不存在' }, 404)
    if (!server && epoch === selection) cacheImages(r.id, saved.photos)
    if (r.kind === 'detail') return json({ trip: saved.trip, items: saved.items })
    const blob = saved.photos.get(r.name)
    return blob ? new Response(blob) : json({ error: '照片不存在' }, 404)
  }
  return json({ error: '不支持的移动端只读接口' }, 404)
}

function malformed(message = 'ZIP 格式无效或不是 WeTravel 导出包'): never {
  throw new Error(message)
}

function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (offset: number) => view.getUint16(offset, true)
  const u32 = (offset: number) => view.getUint32(offset, true)
  let footer = bytes.length - 22
  const earliest = Math.max(0, footer - 65535)
  while (footer >= earliest && (u32(footer) !== 0x06054b50 || footer + 22 + u16(footer + 20) !== bytes.length)) footer--
  if (footer < earliest) malformed()
  const count = u16(footer + 10)
  const directory = u32(footer + 16)
  if (u16(footer + 4) || u16(footer + 6) || u16(footer + 8) !== count ||
      !count || count > MAX_ENTRIES || directory + u32(footer + 12) !== footer) malformed()
  const entries = new Map<string, ZipEntry>()
  const ranges: { start: number; end: number }[] = []
  let expanded = 0
  let p = directory
  for (let i = 0; i < count; i++) {
    if (p + 46 > footer || u32(p) !== 0x02014b50) malformed()
    const flags = u16(p + 8), method = u16(p + 10), crc = u32(p + 16)
    const packed = u32(p + 20), length = u32(p + 24), nameLength = u16(p + 28)
    const extra = u16(p + 30), comment = u16(p + 32), local = u32(p + 42)
    const unixMode = u16(p + 40) & 0xf000
    const next = p + 46 + nameLength + extra + comment
    if (next > footer || !nameLength || nameLength > 409 || u16(p + 34) ||
        (flags & ~0x0806) !== 0 || (method !== 0 && method !== 8) || (method === 0 && packed !== length) ||
        (unixMode !== 0 && unixMode !== 0x8000) || local + 30 > directory || u32(local) !== 0x04034b50 ||
        u16(local + 6) !== flags || u16(local + 8) !== method || u32(local + 14) !== crc ||
        u32(local + 18) !== packed || u32(local + 22) !== length || u16(local + 26) !== nameLength) malformed()
    const start = local + 30 + nameLength + u16(local + 28)
    const end = start + packed
    if (end > directory) malformed()
    const centralName = bytes.subarray(p + 46, p + 46 + nameLength)
    if (centralName.some((byte, at) => byte !== bytes[local + 30 + at])) malformed()
    const name = utf8.decode(centralName)
    const parts = name.split('/')
    const isTripFile = parts.length === 3 && ID.test(parts[1] ?? '') &&
      (parts[2] === 'trip.json' || parts[2] === 'items.json')
    const isPhoto = parts.length === 4 && ID.test(parts[1] ?? '') && parts[2] === 'attachments' && FILE.test(parts[3] ?? '')
    if ((name !== MANIFEST && !(name.startsWith(DATA_DIR) && (isTripFile || isPhoto))) || entries.has(name)) malformed()
    expanded += length
    if (length > (isPhoto ? MAX_PHOTO_BYTES : MAX_JSON_BYTES) || expanded > MAX_EXPANDED_BYTES) {
      malformed('ZIP 解压后超过移动端大小限制')
    }
    entries.set(name, { name, start, end, length, method, crc })
    ranges.push({ start: local, end })
    p = next
  }
  if (p !== footer) malformed()
  ranges.sort((a, b) => a.start - b.start)
  let end = 0
  for (const range of ranges) {
    if (range.start !== end) malformed()
    end = range.end
  }
  if (end !== directory) malformed()
  return entries
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < 8; bit++) crc = ((crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)) >>> 0
  return crc
})

function readEntry(zip: Uint8Array, entry: ZipEntry): Uint8Array {
  let output: Uint8Array
  if (entry.method === 0) {
    output = zip.subarray(entry.start, entry.end)
  } else {
    if (entry.start === entry.end) malformed()
    output = new Uint8Array(entry.length)
    let length = 0
    const inflater = new Inflate((chunk) => {
      if (length + chunk.length > output.length) malformed('ZIP 解压量与声明大小不符')
      output.set(chunk, length)
      length += chunk.length
    })
    // Never hand fflate an entire untrusted DEFLATE member. Each callback can
    // reject excess output after at most one small input chunk plus decoder state.
    for (let start = entry.start; start < entry.end; start += 2048) {
      const end = Math.min(start + 2048, entry.end)
      inflater.push(zip.subarray(start, end), end === entry.end)
    }
    if (length !== output.length) malformed('ZIP 解压量与声明大小不符')
  }
  let crc = 0xffffffff
  for (const byte of output) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!
  if (((~crc) >>> 0) !== entry.crc) malformed('ZIP 文件校验失败')
  return output
}

function readJson(zip: Uint8Array, entry: ZipEntry): unknown {
  try {
    return JSON.parse(utf8.decode(readEntry(zip, entry))) as unknown
  } catch {
    return malformed(`无法读取 ZIP 中的 ${entry.name}`)
  }
}

function archiveTrips(zip: Uint8Array): SavedTrip[] {
  const entries = zipEntries(zip)
  const manifestEntry = entries.get(MANIFEST)
  if (!manifestEntry) malformed('ZIP 缺少 WeTravel 导出清单')
  const manifest = readJson(zip, manifestEntry)
  if (!isObject(manifest) || manifest.app !== 'wetravel' || typeof manifest.schemaVersion !== 'number' ||
      !Number.isInteger(manifest.schemaVersion) || manifest.schemaVersion < 1 || manifest.schemaVersion > SCHEMA_VERSION ||
      !Array.isArray(manifest.trips) || manifest.trips.length === 0 || manifest.trips.length > entries.size - 1) malformed()
  const trips = new Map<string, SavedTrip>()
  for (const row of manifest.trips) {
    if (!isObject(row) || typeof row.id !== 'string' || !ID.test(row.id) || trips.has(row.id)) malformed()
    const id = row.id
    const tripEntry = entries.get(`${DATA_DIR}${id}/trip.json`)
    const itemsEntry = entries.get(`${DATA_DIR}${id}/items.json`)
    if (!tripEntry) malformed(`ZIP 缺少行程 ${id}`)
    const raw = readJson(zip, tripEntry)
    const doc = itemsEntry ? readJson(zip, itemsEntry) : { items: [] }
    if (!isObject(raw) || raw.id !== id || typeof raw.title !== 'string' || !raw.title.trim() ||
        !isObject(doc) || !Array.isArray(doc.items) || !doc.items.every(isObject)) malformed(`行程 ${id} 的数据无效`)
    const trip = normalizeTrip(raw, id)
    trips.set(id, { id, trip, items: doc.items, photos: new Map() })
  }
  const photoCounts = new Map<string, number>()
  for (const entry of entries.values()) {
    if (entry.name === MANIFEST) continue
    const [, id, kind, name] = entry.name.split('/')
    const trip = trips.get(id!)
    if (!trip) malformed('ZIP 含未列在清单中的行程文件')
    if (kind !== 'attachments' || !name) continue
    const count = (photoCounts.get(trip.id) ?? 0) + 1
    if (count > MAX_PHOTOS) malformed('ZIP 中单趟行程的附件过多')
    photoCounts.set(trip.id, count)
    if (!photoType(name)) continue
    const blob = photoBlob(name, readEntry(zip, entry))
    if (blob) trip.photos.set(name, blob)
  }
  return [...trips.values()]
}

/** Import an official ZIP into IndexedDB only. An existing trip ID is replaced atomically. */
export async function importMobileZip(file: File): Promise<number> {
  if (file.size < 22 || file.size > MAX_ZIP_BYTES) throw new Error('请选择不超过 64 MiB 的 WeTravel ZIP 导出包')
  const trips = archiveTrips(new Uint8Array(await file.arrayBuffer()))
  const db = await database()
  const tx = db.transaction(['details', 'summaries'], 'readwrite')
  const done = idbDone(tx)
  const details = tx.objectStore('details')
  const summaries = tx.objectStore('summaries')
  try {
    for (const saved of trips) {
      details.put(saved)
      summaries.put({ ...saved.trip, itemCount: saved.items.length } satisfies TripSummary)
    }
  } catch (error) {
    tx.abort()
    await done.catch(() => {})
    throw error
  }
  await done
  if (!server) for (const saved of trips) clearImages(saved.id)
  return trips.length
}
