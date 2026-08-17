# DSH Image Preview Plugin

Generic in-conversation image preview for DeepSeek Harness: renders the image
attachments returned by image-generation tools as thumbnail cards with
click-to-zoom (lightbox) and save-as download. The plugin only presents — it
generates nothing and uploads nothing; it takes over the tool result card and
shows the image attachments inside it.

[中文](./README.zh-CN.md)

## Features

- Takes over image-tool result cards through the `tool.call.toolview` slot and
  shows image thumbnails right in the chat; click any thumbnail to zoom, press
  Esc or click the backdrop to close.
- Shows the filename under each image with a "Save as" download link.
- Image bytes stay in the host-side attachment service (dsh-attachment); the
  client replays them through the plugin's own webServer route
  `/dsh-image-preview/attachment`, outside any apiproxy-whitelisted namespace.
- Two image sources are supported:
  1. native image content blocks in the tool result (`type: 'image'` +
     an `attachment` reference);
  2. the base64 / legacy JSON attachment markers that dsh-aliyun-image writes
     into result text.
- Non-destructive when there is no image: the tool's text result is shown as-is.
- Decoupled from any specific generator: `aliyun-image-generate` is taken over
  by default; add other tool names in the `PREVIEW_TOOL_KEYS` constant of
  `lib/client.js`.

## Install

### Prerequisites

- [Node.js](https://nodejs.org/) 22.19.x or 24+.
- [Git](https://git-scm.com/) and pnpm (`dsh plugin` invokes pnpm inside the profile directory).

### Option 1: from GitHub (once published)

```powershell
npx --yes -p @deepseek-ai/dsh dsh plugin --profile web add github:<your-account>/dsh-image-preview
```

### Option 2: local source (recommended for development)

From the DeepSeek Harness source root, adjust paths as needed:

```powershell
cd D:\deepseek-harness
pnpm dsh plugin --profile web add ../code/dsh/dsh-image-preview
```

Restart `dsh web` (default http://127.0.0.1:3080) after installing. The
`dsh.bundle` declaration makes DSH add the plugin to the Web profile
automatically; no manual `cordis.patch.yml` edits are needed.

### Uninstall

```powershell
pnpm dsh plugin --profile web remove dsh-image-preview
```

## Usage

1. Install and restart `dsh web`.
2. Ask the model to call a taken-over image tool, e.g.:

```text
Call aliyun-image-generate to create a vertical futuristic city movie poster.
```

3. When generation finishes, an "Image Preview" card appears in the chat:
   thumbnails, filenames and save-as links; click a thumbnail to zoom.

## Taking over more tools

Only `aliyun-image-generate` is taken over by default. To preview images from
other tools, edit the constant at the top of `lib/client.js`:

```js
const PREVIEW_TOOL_KEYS = [
  'aliyun-image-generate',
  'your-image-tool-name',
]
```

The card is tool-agnostic: any tool result whose content carries image content
blocks (or aliyun-style attachment markers) renders.

## Relationship with dsh-aliyun-image

- They can coexist: dsh-image-preview's generic card takes over the
  `aliyun-image-generate` card presentation (the slot is keyed; the latest
  registration replaces earlier ones) and also parses the attachment markers
  that dsh-aliyun-image writes.
- If you only want the built-in Aliyun card, simply do not install this plugin.

## Limitations

- Previewing is based on **session image attachments** (attachment storage); an
  arbitrary local file path cannot be shown in chat (browsers must not read the
  host filesystem freely).
- Once an attachment expires or is cleaned up, older cards may fail to load —
  the expected behavior of the attachment lifecycle.

## Development

```powershell
npm install
npm test
```

## Compatibility

Built against the public dual-half plugin, attachment storage, client slot
(`tool.call.toolview`) and WebServer lifecycle interfaces of DeepSeek Harness
`0.1.0-rc.6`. The harness is still in Developer Preview; if the plugin stops
loading after an upgrade, check those interfaces and the `dsh.client.inject`
declaration first.

## License

[MIT](./LICENSE)
