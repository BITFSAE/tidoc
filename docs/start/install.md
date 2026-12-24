---
title: 下载与安装：Windows、macOS 和 Linux
description: 下载 Tidoc 最新版安装包，按系统完成安装和首次启动，并处理 Windows SmartScreen 与 macOS 的开发者验证提示。之后的更新在软件里进行。
---

# 下载与安装

Windows 和 macOS 可直接下载安装包。Linux x86_64 的安装步骤见下方 [Linux](#linux)。

## 下载

选择系统，点击「下载」获取最新版安装包。页面会标出当前设备对应的系统。

<TidocDownload />

::: details 备用下载方式与安装包文件名
点击上方按钮没有反应时，可以通过下面两个入口下载，内容相同：

- **直链下载**：[Windows 安装包（.exe）](https://www.bitfsae.com/api/downloads/tidoc-core/windows) · [macOS 安装包（.dmg）](https://www.bitfsae.com/api/downloads/tidoc-core/macos)
- **GitHub Releases**：打开 [Releases 页面](https://github.com/BITFSAE/tidoc/releases/latest)，在最新版本的文件列表中选择安装包。

安装包文件名如下，`{version}` 是版本号：

| 系统 | 文件 |
| --- | --- |
| Windows | `tidoc-core-windows-v{version}.exe` |
| macOS | `tidoc-core-macos-v{version}.dmg` |
:::

## Windows

1. 双击 `.exe`，按提示安装。
2. 安装完成后，在开始菜单打开 Tidoc。

程序默认装在当前用户的目录里，安装时通常不需要管理员权限。安装器同时会设置 `.tidoc` [绑定包](/guide/concepts)的图标和打开方式。

浏览器或系统可能弹出安全提示。确认文件来自官方下载入口后：

1. Edge 下载栏选择「保留」或「仍要保留」。
2. SmartScreen 窗口选择「更多信息 → 仍要运行」。

::: tip 提示
由单位统一管理的电脑如果禁止安装，请联系设备管理员。
:::

## macOS

1. 双击 `.dmg`，把 Tidoc 拖入「应用程序」。
2. 在「应用程序」中打开 Tidoc。

首次打开时如果提示无法验证开发者，在访达中右键点击 Tidoc，选择「打开」，在确认窗口中点击「仍要打开」。也可以前往「系统设置 → 隐私与安全性」，在安全提示旁点击「允许打开」。

## Linux

在 [GitHub Releases](https://github.com/BITFSAE/tidoc/releases) 展开对应版本的 Assets，选择含 Linux 文件的版本。以下命令在下载目录执行，每种格式只保留一个版本。

**Ubuntu 桌面版（x86_64）** 建议下载 `tidoc-core-linux-v{version}.deb`。在终端运行以下命令，完成后从应用菜单打开 Tidoc，也可以双击 `.tidoc` [绑定包](/guide/concepts)。

```bash
sudo apt install ./tidoc-core-linux-v*.deb
```

**AppImage** 适合已有 GTK 3、WebKitGTK 4.1、GObject Introspection 1.0 运行库和对应 GTK、WebKit 类型描述文件的 x86_64 桌面。Ubuntu 可先安装 `gir1.2-gtk-3.0 gir1.2-webkit2-4.1 libgirepository-1.0-1 xdg-utils fonts-noto-cjk`。下载后运行以下命令。

```bash
chmod +x tidoc-core-linux-appimage-v*.AppImage
./tidoc-core-linux-appimage-v*.AppImage
```

如果提示缺少 FUSE，可在启动命令末尾加 `--appimage-extract-and-run`。AppImage 不注册系统文件关联，可将绑定包拖进窗口。两个版本都包含打印导出和 OCR 组件，云识别仍需自行配置密钥。

如果扫描版查验单无法读出发票号码，可安装 `poppler-utils tesseract-ocr tesseract-ocr-eng`，再重新添加查验单。Tidoc 在本机识别第一页上方的号码。识别结果请与原件核对。

## 首次启动

首次打开 Tidoc 会引导选择报账方案并创建第一位报账人，完成后即可进入主界面。具体选项与五步上手流程见[快速入门](/start/quickstart)。

## 以后的更新

Linux 版本的更新步骤见[软件和组件更新](/update/#linux)。Windows 和 macOS 会在启动后检查新版本，发现后在顶栏提示，点击即可下载并重启更新。「打印导出组件」和「OCR 识别组件」在需要时再安装。详见[软件和组件更新](/update/)。
