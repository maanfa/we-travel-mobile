# WeTravel Mobile

WeTravel 的安卓只读客户端。复用桌面版 Vue 界面和 MapLibre 地图，不修改桌面项目源码。

- **本地**：选择 WeTravel 导出的 ZIP，将行程和包内图片保存到手机应用数据中，之后可离线查阅。建议使用桌面版 rc2 或更新版本导出。再次导入同 ID 的行程会替换手机上的该行程。
- **局域网**：电脑打开 WeTravel 的「手机」面板。安卓端点「连接电脑 → 扫码配对」，扫描二维码并确认地址；也可以粘贴配对链接。两台设备须在同一局域网，只连接自己信任的电脑。关闭应用后需要重新配对，不做同步。

## 构建调试 APK

需要 Node.js 24、pnpm、JDK 21、Android SDK Platform 35。当前 Android Gradle Plugin 8.7.2 默认使用 Build-Tools 34.0.0；Platform-Tools 用于 `adb` 安装和调试。Gradle Wrapper 下载项目所需 Gradle，无需另外安装 Gradle 或模拟器。

Android SDK 可通过 Android Studio 的 SDK Manager 安装。若 Gradle 找不到 SDK，可设置 `ANDROID_HOME`，或在 `android/local.properties` 写入 `sdk.dir=C:/Users/<用户名>/AppData/Local/Android/Sdk`，按实际路径修改。

构建默认读取相邻的 `../we-travel/apps/web`。如目录不同，设置 `WETRAVEL_WEB_SOURCE` 为桌面项目的 `apps/web` 路径。

在移动项目根目录执行：

```powershell
pnpm install --frozen-lockfile
pnpm android:sync
cd android
.\gradlew.bat assembleDebug
```

APK 路径为 `android/app/build/outputs/apk/debug/app-debug.apk`（相对于项目根目录）。这是侧载用调试包；尚未发布到应用商店。

## 真机验收

1. 导入带图片的 ZIP，切飞行模式，重新打开应用，查看行程、图片和地点地图。
2. 恢复 Wi-Fi，粘贴电脑配对链接，查看同一行程和图片；点「返回本地」确认离线行程仍在。
3. 检查地点页横滑、列表纵滚和地图缩放是否互相抢手势。
