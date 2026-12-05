<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Button } from '../components/ui/button'
import { Capacitor, registerPlugin } from '@capacitor/core'
import {
  checkDesktopUpdates,
  forgetPairing,
  importMobileZip,
  keepLocalTrip,
  mobileMode,
  pairingInfo,
  removeLocalTrip,
  restorePairing,
  scannedPairOrigin,
  setMobileServer,
  syncFromDesktop,
  useMobileLocal,
  type DesktopUpdate,
  type UpdateReport,
} from './mobile-data'

const scanner = registerPlugin<{ scan(): Promise<{ value?: string }> }>('PairScanner')
const canScan = Capacitor.isPluginAvailable('PairScanner')

const emit = defineEmits<{ changed: [] }>()
const mode = ref(mobileMode())
const showConnect = ref(false)
const address = ref('')
const fileInput = ref<HTMLInputElement>()
const busy = ref(false)
const status = ref('')
const progress = ref('')
const error = ref(false)
const withPhotos = ref(true)
const paired = ref<{ origin: string; lastSyncedAt?: string }>()
const report = ref<UpdateReport>()

const pending = computed<DesktopUpdate[]>(() =>
  report.value ? [...report.value.added, ...report.value.updated] : [],
)
const removed = computed<DesktopUpdate[]>(() => report.value?.removed ?? [])
const pendingPhotos = computed(() => pending.value.reduce((sum, item) => sum + item.attachmentCount, 0))

async function run(action: () => Promise<string>, notify = true) {
  if (busy.value) return
  busy.value = true
  status.value = ''
  progress.value = ''
  error.value = false
  try {
    status.value = await action()
    mode.value = mobileMode()
    if (notify) emit('changed')
  } catch (reason) {
    error.value = true
    status.value = reason instanceof Error ? reason.message : '操作失败，请重试'
  } finally {
    busy.value = false
    progress.value = ''
  }
}

function formatTime(iso?: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

async function refreshPairing() {
  const info = await pairingInfo()
  paired.value = info ? { origin: info.origin, lastSyncedAt: info.lastSyncedAt } : undefined
}

function summarize(next: UpdateReport): string {
  if (!next.supported) return '这台电脑的 WeTravel 版本较旧，无法发现更新，只能全量同步'
  return `电脑端检查完成：新增 ${next.added.length} · 有更新 ${next.updated.length} · 已删除 ${next.removed.length} · 未变 ${next.unchanged}`
}

function importFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file) return
  void run(async () => {
    const count = await importMobileZip(file)
    useMobileLocal()
    showConnect.value = false
    return `已导入 ${count} 趟行程，可离线查阅`
  })
}

const scannedOrigin = ref('')
let scannedLink = ''

function clearScan() {
  scannedLink = ''
  scannedOrigin.value = ''
}

function toggleConnect() {
  clearScan()
  showConnect.value = !showConnect.value
}

async function scan() {
  if (busy.value) return
  clearScan()
  busy.value = true
  status.value = ''
  error.value = false
  try {
    const { value } = await scanner.scan()
    if (value) {
      scannedOrigin.value = scannedPairOrigin(value)
      scannedLink = value
    }
  } catch (reason) {
    error.value = true
    status.value = reason instanceof Error ? reason.message : '无法扫码，请改用粘贴链接'
  } finally {
    busy.value = false
  }
}

function connect(link: string) {
  void run(async () => {
    await setMobileServer(link.trim())
    address.value = ''
    clearScan()
    showConnect.value = false
    await refreshPairing()
    const next = await checkDesktopUpdates().catch(() => undefined)
    if (next) report.value = next
    return '已连接电脑，可只读查阅'
  })
}

function disconnect() {
  useMobileLocal()
  mode.value = mobileMode()
  showConnect.value = false
  clearScan()
  status.value = ''
  error.value = false
  emit('changed')
}

function check() {
  void run(async () => {
    const next = await checkDesktopUpdates()
    report.value = next
    await refreshPairing()
    return summarize(next)
  }, false)
}

function sync(ids?: string[]) {
  void run(async () => {
    const result = await syncFromDesktop({
      ids,
      photos: withPhotos.value,
      onProgress: (done, total) => {
        progress.value = total > 1 ? `同步中 ${done}/${total}` : '同步中'
      },
    })
    const next = await checkDesktopUpdates().catch(() => undefined)
    if (next) report.value = next
    await refreshPairing()
    const skipped = result.photosSkipped ? `，${result.photosSkipped} 张照片没拉下来` : ''
    return `已同步 ${result.trips} 趟行程、${result.photos} 张照片（${formatBytes(result.bytes)}）${skipped}`
  })
}

function resolveRemoved(id: string, drop: boolean) {
  void run(async () => {
    if (drop) await removeLocalTrip(id)
    else await keepLocalTrip(id)
    if (report.value) {
      report.value = { ...report.value, removed: report.value.removed.filter((item) => item.id !== id) }
    }
    return drop ? '已删除本地副本' : '已保留本地副本，之后不再提示'
  })
}

function forget() {
  void run(async () => {
    await forgetPairing()
    report.value = undefined
    paired.value = undefined
    showConnect.value = false
    return '已断开配对'
  })
}

onMounted(async () => {
  try {
    const restored = await restorePairing()
    mode.value = restored
    await refreshPairing()
    if (paired.value) {
      const next = await checkDesktopUpdates().catch(() => undefined)
      if (next) report.value = next
    }
    if (restored === 'lan') emit('changed')
  } catch {
    // 读不到就按未配对处理，不挡首页
  }
})
</script>

<template>
  <section class="shrink-0 border-b border-border" aria-label="行程来源">
    <div class="mx-auto max-w-[1040px] px-5 py-3 md:px-8">
      <div class="flex flex-wrap items-center gap-2">
        <span class="mr-auto text-xs text-muted-foreground">{{ mode === 'local' ? '本地 · 离线' : '局域网 · 在线' }}</span>
        <Button variant="outline" size="sm" :disabled="busy" @click="fileInput?.click()">导入 ZIP</Button>
        <Button v-if="mode === 'lan'" variant="outline" size="sm" :disabled="busy" @click="disconnect">返回本地</Button>
        <Button v-else variant="outline" size="sm" :aria-expanded="showConnect" :disabled="busy" @click="toggleConnect">连接电脑</Button>
        <input ref="fileInput" type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden @change="importFile" />
      </div>
      <div v-if="paired" class="mt-2 flex flex-wrap items-center gap-2">
        <span class="mr-auto min-w-0 truncate text-xs text-muted-foreground">
          已配对 {{ paired.origin }}<template v-if="paired.lastSyncedAt"> · 上次同步 {{ formatTime(paired.lastSyncedAt) }}</template>
        </span>
        <Button variant="outline" size="sm" :disabled="busy" @click="check">检查更新</Button>
        <Button v-if="pending.length" size="sm" :disabled="busy" @click="sync(pending.map((item) => item.id))">同步 {{ pending.length }} 趟</Button>
        <Button v-else-if="report && !report.supported" size="sm" :disabled="busy" @click="sync()">全量同步</Button>
        <Button variant="ghost" size="sm" :disabled="busy" @click="forget">断开配对</Button>
      </div>
      <label v-if="paired" class="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <input v-model="withPhotos" type="checkbox" class="h-4 w-4" :disabled="busy" />
        同步时带上照片<template v-if="pendingPhotos">（待同步共 {{ pendingPhotos }} 个附件）</template>
      </label>
      <ul v-if="pending.length" class="mt-2 flex flex-col gap-1">
        <li v-for="item in pending" :key="item.id" class="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-xs">
          <span class="min-w-0 grow truncate">{{ item.title }}</span>
          <span class="shrink-0 text-muted-foreground">{{ item.kind === 'added' ? '新增' : '有更新' }} · {{ item.itemCount }} 项</span>
        </li>
      </ul>
      <div v-if="removed.length" class="mt-2 rounded-md border border-border p-2">
        <p class="text-xs text-muted-foreground">电脑端已删除这些行程，本地还留着副本：</p>
        <ul class="mt-1 flex flex-col gap-1">
          <li v-for="item in removed" :key="item.id" class="flex flex-wrap items-center gap-2">
            <span class="min-w-0 grow truncate text-sm">{{ item.title }}</span>
            <Button variant="ghost" size="sm" :disabled="busy" @click="resolveRemoved(item.id, false)">保留</Button>
            <Button variant="outline" size="sm" :disabled="busy" @click="resolveRemoved(item.id, true)">删除本地副本</Button>
          </li>
        </ul>
      </div>
      <p v-if="report && !report.supported" class="mt-2 text-xs text-muted-foreground">这台电脑的 WeTravel 版本较旧，没有指纹接口，判断不了哪些行程变了，只能整库拉一遍。</p>
      <form v-if="showConnect" class="mt-3 flex flex-col gap-2" @submit.prevent="connect(address)">
        <label for="mobile-server" class="text-sm">局域网配对链接</label>
        <div class="flex gap-2">
          <input id="mobile-server" v-model="address" class="min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-base" placeholder="粘贴电脑上的配对链接" type="password" autocomplete="off" autocapitalize="off" :spellcheck="false" :disabled="busy" required />
          <Button size="sm" type="submit" :disabled="busy">连接</Button>
        </div>
        <div v-if="scannedOrigin" class="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
          <span class="min-w-0 grow break-all text-xs">连接到 {{ scannedOrigin }}？</span>
          <Button type="button" variant="ghost" size="sm" :disabled="busy" @click="clearScan">取消</Button>
          <Button type="button" size="sm" :disabled="busy" @click="connect(scannedLink)">确认连接</Button>
        </div>
        <Button v-if="canScan" type="button" variant="outline" size="sm" class="self-start" :disabled="busy" @click="scan">扫码配对</Button>
        <p class="text-xs text-muted-foreground">在电脑上点「手机」，扫描二维码或复制旁边的链接。两台设备须在同一局域网。</p>
      </form>
      <p v-if="busy || status" class="mt-2 text-xs" :class="error ? 'text-destructive' : 'text-muted-foreground'" :role="error ? 'alert' : 'status'">{{ busy ? progress || '处理中…' : status }}</p>
    </div>
  </section>
</template>
