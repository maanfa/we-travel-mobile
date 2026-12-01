# AGENTS.md

- 本项目为独立的 Capacitor Android 客户端。桌面项目 `../we-travel` 是上游；移动端适配在 `src/` 和 `scripts/prepare-web.mjs`，不要为移动端改上游源码。
- 不手改 `.generated/`、`dist/` 和同步到 Android 的网页资源。改动后用 `pnpm android:sync` 重建。
- 首期只读：本地 ZIP 与局域网是独立数据源，不做同步。验证导入时优先用脱敏数据；不要提交真实行程、附件、配对链接或 `android/local.properties`。
- Android 依赖、构建命令和真机验收项见 [README.md](README.md)。Vite 构建成功不等于 APK 已生成，APK 生成也不等于真机验收通过。
