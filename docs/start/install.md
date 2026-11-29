---
title: 下载与安装：Windows 和 macOS
description: 下载 Tidoc 最新版安装包，按系统完成安装和首次启动，并处理 Windows SmartScreen 与 macOS 的开发者验证提示。之后的更新在软件里进行。
---

# 下载与安装

Tidoc 有 Windows 和 macOS 两个安装包，装好后打开即可使用。

## 下载

选择系统，点击「下载」获取最新版安装包。页面会标出当前设备对应的系统。

<TidocDownload />

点击上方按钮没有反应时，也可以通过下面两个入口下载，内容相同：

- **直链下载**：[Windows 安装包（.exe）](https://www.bitfsae.com/api/downloads/tidoc-core/windows) · [macOS 安装包（.dmg）](https://www.bitfsae.com/api/downloads/tidoc-core/macos)
- **GitHub Releases**：打开 [Releases 页面](https://github.com/BITFSAE/tidoc/releases/latest)，在最新版本的文件列表中选择安装包。

安装包文件名如下，`{version}` 是版本号：

| 系统 | 文件 |
| --- | --- |
| Windows | `tidoc-core-windows-v{version}.exe` |
| macOS | `tidoc-core-macos-v{version}.dmg` |

## Windows

1. 双击 `.exe`，按提示安装。
2. 安装完成后，在开始菜单打开 Tidoc。

程序默认装在当前用户的目录里，安装时通常不需要管理员权限。安装器同时会设置 `.tidoc` [绑定包](/guide/concepts)的图标和打开方式。

浏览器或系统可能弹出安全提示。确认文件来自上面两个入口后：

1. Edge 下载栏选择「保留」或「仍要保留」。
2. SmartScreen 窗口选择「更多信息 → 仍要运行」。

::: tip 提示
由单位统一管理的电脑如果禁止安装，请联系设备管理员。
:::

## macOS

1. 双击 `.dmg`，把 Tidoc 拖入「应用程序」。
2. 在「应用程序」中打开 Tidoc。

首次打开时如果提示无法验证开发者，在访达中右键点击 Tidoc，选择「打开」，再确认一次。也可以前往「系统设置 → 隐私与安全性」，在安全提示旁选择允许打开。

## 首次启动

首次打开会依次要求选择报账方案、创建报账人，完成后进入主界面。BITFSAE 车队队员选「BITFSAE 车队报账」，其他团队选「通用报账」或导入团队方案文件；各方案的区别见[报账方案](/guide/schemes)。

![首次启动选择方案](/images/first-run-scheme.png)

## 以后的更新

软件会在启动后检查新版本，发现后在顶栏提示，点击即可下载并重启更新。打印导出组件和阿里云 OCR 组件在需要时再安装。详见[软件和组件更新](/update/)。
