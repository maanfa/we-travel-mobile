---
lang: zh
title: WeTravel 安卓端：Flutter 能还原到什么程度？
file: wetravel-android-options
cols: 2
---
Lead: 能做，但纯 Flutter 基本是重写一套前端。首期若要保留现有体验，优先用 Capacitor 复用 Vue。

## A 哪些地方难还原？ {span=2}

| 部分 | 纯 Flutter | 复用 Vue + Capacitor |
|---|---|---|
| 响应式布局 | 可按宽度重做断点。Vue 组件和 CSS 不能直接复用。 | 保留现有布局。真机检查安全区、字体和横竖屏。 |
| 交互手感 | 城市卡横滑吸附、列表纵滚和地图手势要重新调。 | 保留现有交互。重点检查 WebView 是否抢手势。 |
| 小地图 | 可换 Flutter 地图库，复用 GeoJSON。城市标签避让、路线和镜头行为仍要移植。 | 继续使用现有 MapLibre GL JS。真机验证 WebGL、触控和离线资源。 |

## B Flutter 壳 + WebView 呢？

也能保留 Vue 和地图。Flutter 只负责外壳，不必重写行程页。但仍要接文件选择、附件读取和局域网访问。除非明确要用 Flutter 做原生页面，否则首期用 Capacitor 更直接。

## C 首期怎么落地？

同一套 Vue 界面接两种数据源：ZIP 解包后读本地 JSON 和图片；连局域网时读电脑 API。不做双向同步。先用安卓真机验证一页「地点」：飞行模式能看图，横滑和纵滚不抢手势，地图能缩放。再验证同一页能从局域网读数据。

当前只讨论选型。未建工程，未跑真机。
