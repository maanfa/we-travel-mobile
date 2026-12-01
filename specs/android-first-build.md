# Android 首版 APK

## 目标与边界

在独立移动工程复用桌面版 Vue 和 MapLibre。手机端只读，支持含附件 ZIP 离线查阅和局域网配对，不做同步。

## 实现结构

```text
../we-travel/apps/web  → scripts/prepare-web.mjs → .generated/web → dist → android
src/MobileSources.vue → 首页数据源切换
src/mobile-data.ts    → ZIP / IndexedDB 和局域网只读读取
```

- 本地 ZIP：校验路径、文件数量和解包大小；行程及图片存 IndexedDB。同 ID 重新导入会替换该行程。
- 局域网：用配对链接连接电脑服务；Capacitor 原生 HTTP 读取行程和图片，配对凭据只保留在当前会话。

## 当前进度

- [x] Vue 生产构建与 `cap sync android` 成功。
- [x] Gradle Wrapper 下载 8.11.1，进入项目配置。
- [x] 已定位 Android SDK Platform 35 和 Build-Tools 34.0.0，Gradle `assembleDebug` 成功。
- [x] 调试 APK 验签通过；包名 `com.maanfa.wetravel.mobile`，最低 API 23，目标 API 35。包内含网页入口、MapLibre worker 和省界数据。
- [ ] 真机验证 ZIP、离线照片及地图、局域网配对和返回本地。

SDK 安装要求和构建命令见 [README.md](../README.md)。调试 APK 已生成，尚未做真机验收。
