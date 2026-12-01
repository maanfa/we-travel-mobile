<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '../components/ui/button'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { importMobileZip, mobileMode, scannedPairOrigin, setMobileServer, useMobileLocal } from './mobile-data'

const scanner = registerPlugin<{ scan(): Promise<{ value?: string }> }>('PairScanner')
const canScan = Capacitor.isPluginAvailable('PairScanner')

const emit = defineEmits<{ changed: [] }>()
const mode = ref(mobileMode())
const showConnect = ref(false)
const address = ref('')
const fileInput = ref<HTMLInputElement>()
const busy = ref(false)
const status = ref('')
const error = ref(false)

async function run(action: () => Promise<string>) {
  if (busy.value) return
  busy.value = true
  status.value = ''
  error.value = false
  try {
    status.value = await action()
    mode.value = mobileMode()
    emit('changed')
  } catch (reason) {
    error.value = true
    status.value = reason instanceof Error ? reason.message : '操作失败，请重试'
  } finally {
    busy.value = false
  }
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
      <p v-if="busy || status" class="mt-2 text-xs" :class="error ? 'text-destructive' : 'text-muted-foreground'" :role="error ? 'alert' : 'status'">{{ busy ? '处理中…' : status }}</p>
    </div>
  </section>
</template>
