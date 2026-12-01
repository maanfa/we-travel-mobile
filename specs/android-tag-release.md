---
lang: zh
title: 安卓 APK：推送标签后自动发布
file: wetravel-mobile-tag-release
cols: 2
---
Lead: 可行。建议只发布一个签名 APK，并在流水线中验证它支持 ARM64。

## 发布流程 {span=2}

```flow LR
推送版本标签 -> 构建网页和 APK
构建网页和 APK -> 验证签名与版本
验证签名与版本 -> 上传 GitHub Release
```

匹配如 `v1.0.0-rc3` 的标签。核对标签与 `versionName`，后续版本递增 `versionCode`。RC 标为 GitHub 预发布。发布任务用 `GITHUB_TOKEN` 的 `contents: write` 权限上传，不用 npm token。

## 如何固定构建输入？

移动项目的网页生成脚本读取相邻桌面仓库的 `apps/web`。CI 需额外检出桌面仓库，固定到已验证的提交，不跟随 `main`。用 Node 24、pnpm 锁文件、JDK 21、Android SDK 35 和项目的 Gradle Wrapper 构建。

## ARM64 only 有必要吗？

现有 APK 不含 `.so`，没有可裁掉的 x86 或 32 位库。单包可装在 ARM64 手机上，文件名不用写 `arm64-only`。若以后引入原生库，再用 `abiFilters` 只打包 `arm64-v8a`。如果要求禁止其他架构安装，这是另一个需求。

## 如何保住覆盖安装？

每次用同一把签名密钥。把 keystore 和密码放进 Actions Secrets，不提交到仓库。现有调试包若与新包签名不同，不能直接覆盖。首次切换签名前，先保留原 ZIP 备份。

已添加 [.github/workflows/android-release.yml](../.github/workflows/android-release.yml)，固定桌面端 `757e2f7d089bfbf91874d3c1a54e6965a853005e`。本地 Release 构建已生成未签名 APK；GitHub 签名及发布待配置 Secrets，并推送含工作流的新标签。
