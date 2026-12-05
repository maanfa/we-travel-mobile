# 安卓端「发现电脑端新编辑 + 从电脑端同步」

状态：方案已确认，未改代码。日期 2026-12-06。

## 已确认的决策（2026-12-06）

1. 桌面端新增 `GET /api/rev`，桌面发 rc4。
2. 同步默认**包含照片**（仍可在同步前选择不下照片）。
3. 电脑端已删除的行程：手机端**提示「覆盖 / 拒绝」**——覆盖即删除手机本地副本，拒绝即保留本地副本。手机端目前没有编辑能力，所以不存在合并问题。

## 目标

电脑端改完行程后，手机不必再导一次 ZIP：手机能发现「电脑端有更新」，点一下就把改动同步到手机本地，之后离线也能看。

## 结论：两端都要改

只改手机做不到可靠发现。证据（均为当前代码事实）：

1. 桌面 `packages/core/src/store.ts` 的 `listTrips()` 只读 `trip.json` 并附加 `itemCount`，`GET /api/trips` 因此只暴露 `updatedAt` + `itemCount`。
2. `trip.updatedAt` 只在这几处被写：`createTrip`(473)、`updateTrip`(523)、`deleteItem` 且该条目被路线引用时(747)、`addCity`(773)、`deleteCity`(791)。
   `addItem`（写 `items.json`:628）、`updateItem`（:728）、附件增删（826–930）**都不改** `trip.updatedAt`。
   → 改条目内容、换照片、删未被路线引用的条目，手机用现有列表接口**发现不了**。
3. 桌面没有附件清单端点，只有 `GET /api/trips/:id/attachments/:name`。同名照片被替换无法察觉。
4. 手机 `src/mobile-data.ts` 的配对只活在本会话（`let server: Lan | undefined`），App 重启即丢，无法主动检查。
5. 手机本地唯一的写路径是 `importMobileZip()`（ZIP 导入），没有「从局域网写入 IndexedDB」的路径。

## 语义

- 同步是**单向快照**：把电脑端当前版本整趟拉到手机本地。手机端只读，不做合并。
- 有更新的行程：直接覆盖手机本地副本（本地没有可丢的编辑）。
- 电脑端已删除的行程：提示「覆盖 / 拒绝」，由用户决定删本地副本还是保留。
- 电脑端没有的 ID（ZIP 导入的）保留，不提示。
- 两种模式并存：`局域网 · 在线` 读实时；`本地 · 离线` 读上次同步的快照。
- 不在同一局域网时发现不了更新，界面显示「上次同步时间」而不是假装最新。

## 桌面端改动（`D:\openworks\we-travel`，小、只读、不动写路径）

1. 新增 `GET /api/rev`（GET + token，走现有只读门禁，无需改门禁）：
   每趟行程一个指纹 = `trip.json`、`items.json`、`attachments/*` 的 `max(mtimeMs, size)` 组合。
   响应：`{ rev: string, trips: [{ id, rev, updatedAt, itemCount, attachmentCount }] }`。
   不写盘、不升 `schemaVersion`、不写迁移。
2. `/api/health` 的 `features` 增加 `'rev'`，手机据此判断服务端是否支持发现更新。
3. 不改：token 机制（`getReadToken` 存在 meta 文件，跨重启稳定，只有 `POST /api/pair/rotate` 会吊销）、非 GET 一律 403 的只读门禁、各写路径的 `updatedAt` 行为。
4. 版本：四处 manifest + `CHANGELOG.md` → `1.0.0-rc4`。

## 手机端改动（`D:\openworks\we-travel-mobile`）

1. 配对持久化：IndexedDB `wetravel-mobile` 升到 v2，新增 object store `pairing`，存 `{ origin, token, pairedAt }`；启动恢复；新增「断开配对」清除；收到 401 提示重新扫码。
2. `checkDesktopUpdates()`：`GET /api/rev`，与本地 `summaries` 里记录的 `syncedRev` 比较，产出三类：新增 / 有更新 / 电脑端已删除。
3. `syncFromDesktop(ids?)`：对有更新的行程 `GET /api/trips/:id`，用现有 `referencedPhotos()` 找附件名，用现有 `lanPhoto()`（浏览器 `fetch` / 原生 `CapacitorHttp` 双路径）+ `photoBlob()` 校验拉取照片（默认含照片），单事务写 `details` + `summaries`，并记 `syncedRev`、`syncedAt`。
4. 电脑端已删除的行程：弹「覆盖 / 拒绝」——覆盖则删本地 `details` + `summaries` 记录并 `clearImages(id)`；拒绝则保留并记 `removedOnDesktop`，下次检查不再重复提示（除非指纹变化）。
5. 预算沿用现有常量：`MAX_PHOTOS = 200`、`MAX_EXPANDED_BYTES = 96 MiB`、`MAX_PHOTO_BYTES = 4 MiB`；照片拉不全时行程数据照常可读，缺图显示占位。
6. 界面（`src/MobileSources.vue` + 行程列表）：状态行「上次同步 HH:mm · 有 N 项更新」，按钮「检查更新」「同步」，每趟行程「已更新」角标；同步前显示预计照片数量/体积，可选「只同步行程数据，不下照片」。
7. 服务端无 `rev` feature 时降级：不做增量发现，只提供「全量拉取」或提示升级桌面端。

## 实施顺序

1. 桌面先做（手机依赖 `/api/rev`）：`/api/rev` + `features` + e2e 用例 → `pnpm typecheck`、`pnpm e2e` → 重启 serve → 提交 + tag `v1.0.0-rc4`（npm 发布仍等本机登录）。
2. 手机后做：pairing 持久化 → `checkDesktopUpdates` → `syncFromDesktop` → 删除提示 → UI → `pnpm android:sync` + `:app:assembleDebug` → 真机验证 → tag `v1.0.0-rc4`。
3. 交叉验证：旧桌面 + 新手机、新桌面 + 旧手机各跑一次降级路径。

## 验证

- 桌面：`pnpm typecheck`、`pnpm e2e`（加 `/api/rev` 用例，期望 18/18 + 7/7 之外新增项全绿）；改 `packages/core|cli` 后必须重启 serve。
- 手机：`pnpm android:sync` → `cd android && ./gradlew.bat :app:assembleDebug`；真机走一遍：电脑改条目 → 手机「检查更新」→ 同步 → 飞行模式可看。
- 删除路径：电脑删行程 → 手机提示 → 分别验证「覆盖」「拒绝」。

## 风险

- 指纹基于 mtime：备份恢复、拷贝目录会误报「有更新」，多拉一次，无害。
- token 持久化后是长期只读凭证：提供「断开配对」，电脑端 `POST /api/pair/rotate` 可吊销。
- 整趟照片可能很大：同步前给出体积预估，允许跳过照片。

## 实现记录（2026-12-06）

与上面的计划有出入的地方，按实际代码为准：

- 行程列表角标没做。所有同步界面都放在 `src/MobileSources.vue`（配对状态、待同步清单、已删除提示、照片开关），不 patch 上游 `Home.vue` 的列表渲染。
- 「拒绝」后记 `removedOnDesktop`，只要电脑端没再出现这趟行程就不再提示；电脑端重新出现时同步会清掉标记。
- 照片开关关闭时**保留本地已有照片**，只更新文字数据，不会把已下载的图片清空。
- 照片拉取失败或超预算时沿用本地旧图，计入 `photosSkipped` 并在结果里提示。
- 体积预估只给附件数量（指纹里有 `attachmentCount`，没有字节数），实际体积在同步完成后回报。
- 旧版电脑端（没有 `/api/rev`）降级为「全量同步」，同步后 `syncedRev` 为空，下次连到新版电脑会再提示一次同步。
- 桌面端配套改动在 `maanfa/we-travel` 提交 `0d09fbd`（`/api/rev` + `features` 含 `rev`，1.0.0-rc4）。
