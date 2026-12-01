import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = process.env.WETRAVEL_WEB_SOURCE || path.resolve(root, '../we-travel/apps/web')
const target = path.join(root, '.generated/web')
await mkdir(target, { recursive: true })
for (const name of ['index.html', 'src', 'public']) {
  await cp(path.join(source, name), path.join(target, name), { recursive: true })
}
await cp(path.join(root, 'src'), path.join(target, 'src/mobile'), { recursive: true })

async function transform(name, changes) {
  const file = path.join(target, 'src', name)
  let text = (await readFile(path.join(source, 'src', name), 'utf8')).replaceAll('\r\n', '\n')
  for (const [before, after] of changes) {
    if (text.split(before).length !== 2) throw new Error(`Upstream integration changed: ${name}: ${before}`)
    text = text.replace(before, () => after)
  }
  await writeFile(file, text)
}

await transform('App.vue', [
  ["import Home from './views/Home.vue'", "import Home from './views/Home.vue'\nimport MobileSources from './mobile/MobileSources.vue'\nimport { syncStatusBar } from './mobile/theme-bars'\nconst sourceRevision = ref(0)"],
  ['    root.style.colorScheme = value', '    root.style.colorScheme = value\n    syncStatusBar(value)'],
  ['      class="z-20 shrink-0 border-b border-border bg-background/85', '      :class="{ \'md:hidden\': route.view === \'trip\' }"\n      class="z-20 shrink-0 border-b border-border bg-background/85'],
  ['class="flex h-14 w-full items-center justify-between px-5 md:px-6"', 'class="flex h-14 w-full items-center justify-between gap-3 px-4 md:px-6"'],
  ['        <a\n          class="inline-flex items-baseline gap-[3px]', '        <a\n          v-if="route.view === \'home\'"\n          class="inline-flex shrink-0 items-baseline gap-[3px]'],
  ['        <Button\n          variant="ghost"', '        <div id="mobile-trip-header" class="min-w-0 flex-1 md:hidden" :class="{ hidden: route.view === \'home\' }" />\n        <Button\n          v-if="route.view === \'home\'"\n          variant="ghost"'],
  ['<Home v-if="route.view === \'home\'" />', '<div v-if="route.view === \'home\'" class="flex h-full min-h-0 flex-col">\n        <MobileSources @changed="sourceRevision++" />\n        <div class="min-h-0 flex-1"><Home :key="sourceRevision" /></div>\n      </div>'],
])
await transform('api.ts', [
  ["import type { City", "import { mobileRead, mobileAttachmentUrl } from './mobile/mobile-data'\nimport type { City"],
  ["  const token = readToken()\n  const response = await fetch(url, {\n    ...init,\n    headers: {\n      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),\n      ...(token ? { 'x-wetravel-token': token } : {}),\n      ...init?.headers,\n    },\n  })", "  if (init && init.method && init.method !== 'GET') throw new Error('移动版仅支持查阅')\n  const response = await mobileRead(url)"],
  ['    `/api/trips/${id}/attachments/${encodeURIComponent(name)}`,', '    mobileAttachmentUrl(`/api/trips/${id}/attachments/${encodeURIComponent(name)}`),'],
])
await writeFile(path.join(target, 'src/access.ts'), "import { ref } from 'vue'\nexport const readOnly = ref(true)\nexport function initAccess() { readOnly.value = true }\n")
await transform('views/Home.vue', [
  [':href="api.exportUrl()"', 'v-if="!readOnly"\n           :href="api.exportUrl()"'],
])
await transform('views/Trip.vue', [
  [':href="api.exportUrl(props.tripId)"', 'v-if="!readOnly"\n           :href="api.exportUrl(props.tripId)"'],
  ['<!-- 手机：一行标题 -->\n      <div class="flex items-center gap-2 px-4 pt-3 pb-2 md:hidden">', '<Teleport to="#mobile-trip-header">\n      <div class="flex min-w-0 items-center gap-2 md:hidden">'],
  ['<a class="text-[12.5px] text-muted-foreground no-underline" href="#/">←</a>', '<Button as="a" href="#/" variant="ghost" size="icon" class="shrink-0" aria-label="回到行程列表"><AppIcon name="reply" :size="18" /></Button>'],
  ['<Badge :variant="statusVariant" class="text-[11px] font-normal">{{\n          STATUS_LABEL[status]\n        }}</Badge>\n      </div>', '<Badge v-if="trip" :variant="statusVariant" class="shrink-0 text-[11px] font-normal">{{\n          STATUS_LABEL[status]\n        }}</Badge>\n      </div>\n      </Teleport>'],
  ['overflow-x-auto px-1.5 pb-2 md:flex-col', 'overflow-x-auto px-1.5 py-2 md:flex-col'],
  ['<header class="shrink-0 border-b border-border">', '<header class="hidden shrink-0 border-b border-border md:block">'],
  ['<div class="min-h-0 flex-1 overflow-y-auto">', '<div class="min-h-0 flex-1 overflow-y-auto" :class="{ \'mobile-place-scroll\': active === \'place\' && cityGroups.length && !loading }">'],
  ['<div v-else-if="trip" class="mx-auto w-full max-w-[1180px] px-4 py-5 md:px-7 md:py-6">', '<div v-else-if="trip" class="mx-auto w-full max-w-[1180px] px-4 py-5 md:px-7 md:py-6" :class="{ \'mobile-place-content\': active === \'place\' && cityGroups.length }">'],
  ['class="mt-3 flex flex-col gap-3 max-lg:mt-0 max-lg:gap-0 lg:grid', 'class="mobile-place-layout mt-3 flex flex-col gap-3 max-lg:mt-0 max-lg:gap-0 lg:grid'],
  ['            <div\n              ref="cityRail"', '            <div class="mobile-place-cards lg:contents">\n            <div\n              ref="cityRail"'],
  ['            <div\n              v-if="cityGroups.length"\n              class="max-lg:fixed', '            </div>\n            <div\n              v-if="cityGroups.length"\n              class="max-lg:fixed'],
  ['  railIndex.value = Math.min(\n    Math.max(Math.round(el.scrollLeft / el.clientWidth), 0),\n    Math.max(cityGroups.value.length - 1, 0),\n  )', `  const center = el.getBoundingClientRect().left + el.clientWidth / 2
  let nearest = Infinity
  Array.from(el.children).forEach((card, index) => {
    const rect = card.getBoundingClientRect()
    const distance = Math.abs(rect.left + rect.width / 2 - center)
    if (distance < nearest) {
      nearest = distance
      railIndex.value = index
    }
  })`],
  ["  el.scrollTo({ left: el.clientWidth * index, behavior: 'smooth' })\n  railIndex.value = index", `  const card = el.children[index]
  if (!card) return
  const rect = card.getBoundingClientRect()
  const left = el.scrollLeft + rect.left - el.getBoundingClientRect().left
  el.scrollTo({ left: left + (rect.width - el.clientWidth) / 2, behavior: 'smooth' })`],
  ['ref="cityRail"\n              class="no-scrollbar', 'ref="cityRail"\n              class="mobile-city-rail no-scrollbar'],
  ['v-for="group in cityGroups"\n                :key="group.key', 'v-for="(group, index) in cityGroups"\n                :class="{ \'mobile-city-current\': index === railIndex }"\n                :key="group.key'],
  ['max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-20 max-lg:h-[40vh] max-lg:overflow-hidden lg:sticky lg:top-4', 'mobile-place-map max-lg:overflow-hidden lg:sticky lg:top-4'],
  ['class="pointer-events-none absolute inset-x-0 bottom-0 h-10', ':class="{ \'max-lg:hidden\': active === \'place\' }"\n        class="pointer-events-none absolute inset-x-0 bottom-0 h-10'],
])
await transform('components/CityCard.vue', [
  ['const localCollapsed = ref(false)\nconst collapsed = computed(() => (props.city.id ? props.city.open === false : localCollapsed.value))\nconst canToggle = computed(() => props.editable && Boolean(props.city.id))', 'const localCollapsed = ref<boolean>()\nconst canToggle = computed(() => props.editable && Boolean(props.city.id))\nconst collapsed = computed(() => canToggle.value\n  ? props.city.open === false\n  : (localCollapsed.value ?? (props.city.open === false)))'],
  [":class=\"active ? 'border-primary/45 ring-1 ring-primary/15' : 'border-border'\"", ":class=\"[active ? 'border-primary/45 ring-1 ring-primary/15' : 'border-border', { 'mobile-city-collapsed': collapsed }]\""],
  ['class="flex flex-col max-lg:h-full sm:flex-row"', 'class="flex min-h-0 flex-col max-lg:h-full sm:flex-row"'],
  ['max-lg:h-[15vh] max-lg:shrink-0 max-lg:overflow-hidden', 'max-lg:max-h-[55%] max-lg:shrink-0 max-lg:overflow-y-auto'],
  ['class="no-scrollbar min-w-0 flex-1 border-t', 'class="no-scrollbar min-h-0 min-w-0 flex-1 border-t'],
  [':aria-label="`折叠 ${city.name}`"', ':aria-label="`折叠 ${city.name}`"\n                :aria-expanded="!collapsed"'],
  [':aria-label="`展开 ${city.name}`"', ':aria-label="`展开 ${city.name}`"\n        :aria-expanded="!collapsed"'],
])
await transform('main.ts', [["import './style.css'", "import './style.css'\nimport './mobile/mobile.css'"]])
