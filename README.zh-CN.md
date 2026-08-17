# DSH 图片预览插件（聊天内预览）

为 DeepSeek Harness 提供通用的聊天内图片预览：把生图类工具返回的图片附件
渲染成缩略图卡片，支持点击放大（lightbox）、另存为下载。插件只负责呈现，
不生成图片、不上传文件——它接管工具结果卡片，把其中的图片附件展示出来。

[English](./README.md)

## 功能

- 通过 `tool.call.toolview` 插槽接管生图工具的结果卡片，在聊天界面直接
  显示图片缩略图，点击任意一张放大预览，Esc 键或点击遮罩关闭。
- 每张图片下方显示文件名，并提供「另存为」下载链接。
- 图片数据由宿主侧 attachments 服务（dsh-attachment）保管，客户端通过插件
  自有 webServer 路由 `/dsh-image-preview/attachment` 按附件引用回放，
  不经过 apiproxy 白名单之外的命名空间。
- 兼容两类图片来源：
  1. 工具结果里的原生 image content block（`type: 'image'` +
     `attachment` 引用）；
  2. dsh-aliyun-image 写入结果文本的 base64 / legacy JSON 附件 marker。
- 无图片时不做破坏性接管：保留工具返回的文本结果原样展示。
- 与生成工具解耦：默认接管 `aliyun-image-generate`，其他生图工具在
  `lib/client.js` 的 `PREVIEW_TOOL_KEYS` 里加一行即可。

## 安装

### 安装前准备

- 安装 [Node.js](https://nodejs.org/)。DSH 当前支持 Node.js 22.19.x 或 24 及以上版本。
- 安装 [Git](https://git-scm.com/) 与 pnpm（`dsh plugin` 会在 profile 目录中调用 pnpm）。

### 方式一：从 GitHub 安装（发布后）

```powershell
npx --yes -p @deepseek-ai/dsh dsh plugin --profile web add github:<your-account>/dsh-image-preview
```

### 方式二：本地源码安装（开发者推荐）

从 DeepSeek Harness 源码根目录执行，路径按实际情况调整：

```powershell
cd D:\deepseek-harness
pnpm dsh plugin --profile web add ../code/dsh/dsh-image-preview
```

安装完成后重启 `dsh web`（默认 http://127.0.0.1:3080）即可生效。
包内的 `dsh.bundle` 声明会让 DSH 自动把插件加入 Web profile，无需手动编辑
`cordis.patch.yml`。

### 卸载

```powershell
pnpm dsh plugin --profile web remove dsh-image-preview
```

## 使用

1. 安装并重启 `dsh web`。
2. 在会话里让模型调用被接管的生图工具，例如：

```text
调用 aliyun-image-generate，生成一张竖版的未来城市电影海报。
```

3. 生成完成后，聊天里会出现「图片预览」卡片：缩略图 + 文件名 + 另存为；
   点击缩略图放大查看。

## 接管更多工具

默认只接管 `aliyun-image-generate`。要让插件预览其他工具生成的图片，
编辑 `lib/client.js` 顶部的常量：

```js
const PREVIEW_TOOL_KEYS = [
  'aliyun-image-generate',
  'your-image-tool-name',
]
```

预览卡片与工具名无关：只要工具结果的 content 里带有 image content block
（或 aliyun 风格附件 marker），卡片就能渲染。

## 与 dsh-aliyun-image 的关系

- 两者可以共存：dsh-image-preview 的通用预览卡会接管
  `aliyun-image-generate` 的卡片呈现（slot 为 keyed，后注册者替换先注册者），
  并且兼容解析 dsh-aliyun-image 写入的附件 marker。
- 只想要阿里云生图自带卡片的话，不安装本插件即可。

## 限制

- 预览基于**会话图片附件**（attachment 存储），不支持把任意本地文件路径
  直接显示到聊天里（安全边界：浏览器不能随意读宿主文件系统）。
- 图片附件过期/被清理后，历史卡片可能加载失败，显示为浏览器原生破图；
  这是附件生命周期的预期行为。

## 开发

```powershell
npm install
npm test
```

## 兼容性

基于 DeepSeek Harness `0.1.0-rc.6` 的公开双端插件、attachment 存储、客户端
slot（`tool.call.toolview`）与 WebServer 生命周期接口开发。Harness 仍处于
Developer Preview；升级后若插件不再加载，请先检查这些接口及
`dsh.client.inject` 声明是否发生变化。

## License

[MIT](./LICENSE)
