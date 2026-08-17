/**
 * dsh-image-preview — 聊天内图片预览插件（浏览器半）。
 *
 * 通过 tool.call.toolview 插槽接管生图类工具的结果卡片，把结果中的图片附件
 * 渲染为缩略图 + 点击放大（lightbox）+ 另存为。与具体生图工具解耦：
 *  - 支持原生 image content block（type === 'image'，含 attachment 引用）；
 *  - 兼容 dsh-aliyun-image 写入文本的 base64 / legacy JSON 附件 marker；
 *  - 无图片时保留工具返回的文本结果，不做破坏性接管。
 *
 * 图片数据通过 host 半的 /dsh-image-preview/attachment 路由按附件引用回放，
 * 不走 apiproxy 白名单外的命名空间。
 */
window.__ModuleLoader__.load({
  id: 'dsh-image-preview',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const { createElement: h, useEffect, useState } = React

    /** 默认接管的工具名（wire tool name）。给别的生图工具加一行即可。 */
    const PREVIEW_TOOL_KEYS = [
      'aliyun-image-generate',
    ]

    const zh = {
      title: '图片预览',
      generating: '生成中',
      waiting: '正在等待图片生成',
      noImages: '工具没有返回可显示的图片附件',
      viewLarge: '查看大图',
      download: '另存为',
      close: '关闭预览',
      loadFailed: '预览加载失败',
      loading: '加载中',
      imagesUnit: '张',
    }

    const en = {
      title: 'Image Preview',
      generating: 'Generating',
      waiting: 'Waiting for the image tool',
      noImages: 'The tool returned no displayable image attachments',
      viewLarge: 'View full size',
      download: 'Save as',
      close: 'Close preview',
      loadFailed: 'Preview failed to load',
      loading: 'Loading',
      imagesUnit: 'image(s)',
    }

    /* ------------------------- 纯函数（__test） ------------------------- */

    function objectOf(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
    }

    /** 解析工具调用的原始参数对象（JSON 字符串）。 */
    function toolArgsOf(block) {
      const raw = block?.call?.argsRaw ?? block?.argsRaw
      if (typeof raw !== 'string' || raw === '') return {}
      try {
        return objectOf(JSON.parse(raw))
      } catch {
        return {}
      }
    }

    /** 从工具结果节点提取图片附件引用（去重，保持出现顺序）。 */
    function imageAttachmentsOf(block) {
      const images = []
      for (const content of Array.isArray(block?.content) ? block.content : []) {
        if (content?.type === 'image' && content.attachment !== undefined) images.push(content.attachment)
        if (content?.type !== 'text' || typeof content.text !== 'string') continue
        const base64Pattern = /<!-- aliyun-image-attachments-base64:([A-Za-z0-9+/=]+) -->/g
        for (const match of content.text.matchAll(base64Pattern)) {
          try {
            const binary = atob(match[1])
            const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
            const parsed = JSON.parse(new TextDecoder().decode(bytes))
            if (!Array.isArray(parsed)) continue
            for (const image of parsed) {
              if (image !== null && typeof image === 'object' && typeof image.attachmentId === 'string') {
                images.push(image)
              }
            }
          } catch {
            // Ignore malformed markers and fall back to text.
          }
        }
        const legacyPattern = /<!-- aliyun-image-attachments:([[^\r\n]*]) -->/g
        for (const match of content.text.matchAll(legacyPattern)) {
          try {
            const parsed = JSON.parse(match[1])
            if (!Array.isArray(parsed)) continue
            for (const image of parsed) {
              if (image !== null && typeof image === 'object' && typeof image.attachmentId === 'string') {
                images.push(image)
              }
            }
          } catch {
            // Keep cards from older plugin revisions best-effort compatible.
          }
        }
      }
      const unique = new Map(images.map(image => [image.attachmentId, image]))
      return [...unique.values()]
    }

    /** 把图片附件引用编码成 host 回放路由的查询串 URL。 */
    function attachmentUrlOf(attachment) {
      const query = new URLSearchParams({
        id: String(attachment.attachmentId ?? ''),
        mediaType: String(attachment.mediaType ?? ''),
        bytes: String(attachment.bytes ?? ''),
        width: String(attachment.width ?? ''),
        height: String(attachment.height ?? ''),
      })
      return '/dsh-image-preview/attachment?' + query.toString()
    }

    function imageExtensionOf(mediaType) {
      if (String(mediaType).includes('jpeg') || String(mediaType).includes('jpg')) return 'jpg'
      if (String(mediaType).includes('webp')) return 'webp'
      if (String(mediaType).includes('gif')) return 'gif'
      return 'png'
    }

    function imageFilenameOf(attachment, index) {
      const declared = typeof attachment?.name === 'string' ? attachment.name.trim() : ''
      return declared !== '' ? declared : 'image-' + (index + 1) + '.' + imageExtensionOf(attachment?.mediaType)
    }

    function imageMetaOf(attachments, args, t) {
      const first = attachments[0]
      const size = Number.isInteger(first?.width) && Number.isInteger(first?.height)
        ? first.width + '×' + first.height
        : (typeof args?.size === 'string' ? args.size : '')
      return attachments.length + ' ' + t('imagesUnit') + (size === '' ? '' : ' · ' + size)
    }

    /** 工具结果里的纯文本内容（无图时的降级展示）。 */
    function textContentOf(block) {
      return (Array.isArray(block?.content) ? block.content : [])
        .filter(content => content?.type === 'text' && typeof content.text === 'string')
        .map(content => content.text)
        .join('\n')
    }

    /** 从调用参数里挑一个可显示的提示词（prompt/description）。 */
    function promptOf(args) {
      if (typeof args?.prompt === 'string' && args.prompt !== '') return args.prompt
      if (typeof args?.description === 'string' && args.description !== '') return args.description
      return ''
    }

    /* ------------------------------ 组件 ------------------------------ */

    function ImagePreviewToolView(props) {
      const { block, t } = props
      const done = block?.kind !== undefined
      const attachments = imageAttachmentsOf(block)
      const args = toolArgsOf(block)
      const [lightbox, setLightbox] = useState(null)

      useEffect(() => {
        if (lightbox === null || typeof window === 'undefined') return undefined
        const closeOnEscape = (event) => { if (event.key === 'Escape') setLightbox(null) }
        window.addEventListener('keydown', closeOnEscape)
        return () => window.removeEventListener('keydown', closeOnEscape)
      }, [lightbox])

      const prompt = promptOf(args)

      if (!done) {
        return h('div', { className: 'dsh-ip-card' },
          h('div', { className: 'dsh-ip-head' },
            h('strong', null, t('title')),
            h('span', { className: 'dsh-ip-meta' }, t('generating'))),
          prompt !== ''
            ? h('p', { className: 'dsh-ip-prompt' }, prompt)
            : null,
          h('div', { className: 'dsh-ip-running' },
            h('span', { className: 'dsh-ip-spinner', 'aria-hidden': true }),
            t('waiting')))
      }

      if (attachments.length === 0) {
        const text = textContentOf(block)
        return h('div', { className: 'dsh-ip-card' },
          h('div', { className: 'dsh-ip-head' },
            h('strong', null, t('title')),
            h('span', { className: 'dsh-ip-meta' }, block?.isError ? '✕' : '—')),
          text !== ''
            ? h('p', { className: 'dsh-ip-text' }, text)
            : h('p', { className: 'dsh-ip-text dsh-ip-text-muted' }, t('noImages')))
      }

      const active = lightbox === null ? undefined : attachments[lightbox]
      const meta = imageMetaOf(attachments, args, t)
      return h('div', { className: 'dsh-ip-card' },
        h('div', { className: 'dsh-ip-head' },
          h('strong', null, t('title')),
          h('span', { className: 'dsh-ip-meta' }, meta)),
        prompt !== ''
          ? h('p', { className: 'dsh-ip-prompt' }, prompt)
          : null,
        h('div', { className: 'dsh-ip-grid' },
          ...attachments.map((attachment, index) => {
            const url = attachmentUrlOf(attachment)
            const filename = imageFilenameOf(attachment, index)
            return h('div', {
              className: 'dsh-ip-item',
              key: attachment.attachmentId ?? index,
            },
            h('button', {
              type: 'button',
              className: 'dsh-ip-cell',
              onClick: () => setLightbox(index),
              title: t('viewLarge'),
            }, h('img', {
              className: 'dsh-ip-thumb',
              src: url,
              alt: prompt !== '' ? prompt : t('title') + ' ' + (index + 1),
              loading: 'lazy',
            })),
            h('div', { className: 'dsh-ip-file-row' },
              h('span', { className: 'dsh-ip-filename', title: filename }, filename),
              h('a', {
                className: 'dsh-ip-download',
                href: url,
                download: filename,
              }, t('download'))))
          })),
        active !== undefined
          ? h('div', {
              className: 'dsh-ip-overlay',
              role: 'dialog',
              'aria-modal': true,
              'aria-label': t('title'),
              onClick: () => setLightbox(null),
            },
            h('button', {
              type: 'button',
              className: 'dsh-ip-close',
              'aria-label': t('close'),
              onClick: event => { event.stopPropagation(); setLightbox(null) },
            }, '×'),
            h('img', {
              className: 'dsh-ip-full',
              src: attachmentUrlOf(active),
              alt: prompt !== '' ? prompt : t('title'),
            }))
          : null)
    }

    /* ----------------------------- 样式 ----------------------------- */

    const css = `
      .dsh-ip-card{box-sizing:border-box;max-width:720px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-module-platform);display:flex;flex-direction:column;gap:10px}
      .dsh-ip-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary)}
      .dsh-ip-meta{font-size:12px;line-height:18px;font-weight:400;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
      .dsh-ip-prompt,.dsh-ip-text{margin:0;font-size:12px;line-height:18px;word-break:break-word}
      .dsh-ip-prompt{color:var(--dsw-alias-label-secondary);max-height:54px;overflow:hidden}
      .dsh-ip-text{color:var(--dsw-alias-label-primary);white-space:pre-wrap}
      .dsh-ip-text-muted{color:var(--dsw-alias-label-tertiary)}
      .dsh-ip-running{display:flex;align-items:center;gap:7px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
      .dsh-ip-spinner{box-sizing:border-box;width:12px;height:12px;border:2px solid var(--dsw-alias-border-l3);border-top-color:var(--dsw-alias-brand-primary);border-radius:50%;animation:dsh-ip-spin .9s linear infinite}
      @keyframes dsh-ip-spin{to{transform:rotate(360deg)}}
      .dsh-ip-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,248px));gap:10px}
      .dsh-ip-item{display:flex;flex-direction:column;gap:6px;min-width:0}
      .dsh-ip-cell{box-sizing:border-box;width:100%;appearance:none;padding:0;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;overflow:hidden;background:var(--dsw-alias-bg-layer-1);min-width:0;aspect-ratio:1/1;cursor:zoom-in}
      .dsh-ip-cell:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .dsh-ip-thumb{display:block;width:100%;height:100%;aspect-ratio:1/1;object-fit:cover}
      .dsh-ip-file-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
      .dsh-ip-filename{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:28px;color:var(--dsw-alias-label-tertiary)}
      .dsh-ip-download{box-sizing:border-box;display:inline-flex;flex:none;align-items:center;justify-content:center;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;text-decoration:none}
      .dsh-ip-download:hover{background:var(--dsw-alias-interactive-bg-hover-solid)}
      .dsh-ip-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:32px;background:rgba(8,10,16,.82);cursor:zoom-out}
      .dsh-ip-full{display:block;max-width:92vw;max-height:86vh;border-radius:8px;box-shadow:0 12px 48px rgba(0,0,0,.5)}
      .dsh-ip-close{position:absolute;top:16px;right:20px;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:rgba(255,255,255,.14);color:#fff;font:inherit;font-size:20px;line-height:1;cursor:pointer}
      .dsh-ip-close:hover{background:rgba(255,255,255,.26)}
    `
    if (typeof document !== 'undefined') {
      const style = document.createElement('style')
      style.textContent = css
      style.dataset.plugin = 'dsh-image-preview'
      document.head.appendChild(style)
    }

    /* ------------------------------ apply ------------------------------ */

    const inject = ['slots', 'locale']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register('imagePreview', { zh, en }), 'image-preview: locale')
      for (const toolName of PREVIEW_TOOL_KEYS) {
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: toolName,
          locale: 'imagePreview',
        }, ImagePreviewToolView))
      }
    }

    exports.apply = apply
    exports.inject = inject
    exports.__test = {
      imageAttachmentsOf,
      attachmentUrlOf,
      imageFilenameOf,
      imageMetaOf,
      toolArgsOf,
      textContentOf,
      promptOf,
      PREVIEW_TOOL_KEYS,
    }
    return module.exports
  },
})
