# WeTravel Mobile

WeTravel 的安卓只读客户端。复用桌面版 Vue 界面和 MapLibre 地图，不修改桌面项目源码。

- **本地**：选择 WeTravel 导出的 ZIP，将行程和包内图片保存到手机应用数据中，之后可离线查阅。建议使用桌面版 rc2 或更新版本导出。再次导入同 ID 的行程会替换手机上的该行程。
- **局域网**：电脑打开 WeTravel 的「手机」面板。安卓端点「连接电脑 → 扫码配对」，扫描二维码并确认地址；也可以粘贴配对链接。两台设备须在同一局域网，只连接自己信任的电脑。配对会保存在手机里，下次打开自动恢复；「断开配对」清除它，电脑端 `POST /api/pair/rotate` 可随时吊销。
- **同步**：配对后点「检查更新」，手机会向电脑要一份行程指纹（桌面版 1.0.0-rc4 起提供 `/api/rev`），列出新增、有更新和电脑端已删除的行程。点「同步」把有变化的行程连同照片整趟拉到手机，之后离线可看。电脑端删掉的行程会问「删除本地副本」还是「保留」，选保留后不再重复提示。电脑端版本较旧时没有指纹，只能「全量同步」。手机端始终只读，不会改动电脑上的数据。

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

## 推送标签发布 APK

首次发布前，在仓库 **Settings → Secrets and variables → Actions** 添加 4 个 repository secrets：

| Secret | 值 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | 专用 Android 签名 keystore 的 Base64 文本 |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 密码 |
| `ANDROID_KEY_ALIAS` | 签名密钥别名 |
| `ANDROID_KEY_PASSWORD` | 签名密钥密码 |

离线备份同一份签名密钥；不要把密钥、密码或 Base64 放进 Git 或聊天。签名不同的旧调试包不能直接覆盖安装，卸载前先保留原始行程 ZIP。

1. 更新 [package.json](package.json) 的版本，以及 [android/app/build.gradle](android/app/build.gradle) 的 `versionName` 和 `versionCode`。前两者必须与标签一致，`versionCode` 必须比上次发布大。
2. 提交后打新标签并推送，例如 `v1.0.0-rc3`。已有 `v1.0.0-rc2` 不会自动补跑，不需要移动旧标签。
3. [发布工作流](.github/workflows/android-release.yml) 固定检出桌面端源码提交，构建、签名和校验 APK，再添加到对应的 GitHub Release。RC 标记为预发布，不占用 Latest。

Release 只上传一个 APK。当前无原生 `.so`，所以包不限制设备架构，支持 ARM64；以后加入原生库时，只允许 `arm64-v8a` 库进入包内。若更新桌面端固定提交，需确认移动端的网页生成脚本仍兼容。

## 真机验收

1. 导入带图片的 ZIP，切飞行模式，重新打开应用，查看行程、图片和地点地图。
2. 恢复 Wi-Fi，粘贴电脑配对链接，查看同一行程和图片；点「返回本地」确认离线行程仍在。
3. 检查地点页横滑、列表纵滚和地图缩放是否互相抢手势。
4. 同步：电脑端改一条行程的标题或条目 → 手机点「检查更新」→ 应列出「有更新」→ 点「同步」→ 切飞行模式确认新内容可看。
5. 电脑端删掉一趟已同步的行程 → 手机「检查更新」→ 出现「删除本地副本 / 保留」，两种选择各验一次；选保留后再次检查不应重复提示。
6. 关掉「同步时带上照片」再同步一次，本地已有的照片不应消失。
7. 杀掉应用重开：配对应自动恢复（电脑在同一局域网时直接进入在线模式）；点「断开配对」后不再自动连接。
