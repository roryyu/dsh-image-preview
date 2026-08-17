/**
 * dsh-image-preview — 聊天内图片预览插件（host 半）。
 *
 * 职责只有一个：把客户端预览卡要展示的图片附件按 ImageAttachmentRef 回放成
 * HTTP 响应。图片数据在宿主侧由 attachments 服务（dsh-attachment）保管，客户端
 * 通过插件自有 webServer 路由 /dsh-image-preview/attachment 取回，无需触碰
 * apiproxy 白名单之外的命名空间。
 *
 * 客户端半（lib/client.js）通过 tool.call.toolview 插槽接管生图类工具的结果
 * 卡片：解析结果中的图片附件（image content block 或 aliyun-image 文本
 * marker），渲染缩略图 + 点击放大 + 另存为。
 *
 * 顶层零外部依赖（纯函数可直接 node 测试）；@deepseek-ai/* 在 apply 内动态导入，
 * deps 为测试注入点。
 */

export const name = 'image-preview'
export const inject = []

const ATTACHMENT_ID_PATTERN = /^sha256:[a-f0-9]{64}$/
const MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/* ------------------------------------------------------------------ *
 * 纯函数（可测试）
 * ------------------------------------------------------------------ */

/** 从请求 URL 解析并校验图片附件引用（ImageAttachmentRef 的传输形态）。 */
export function imageRefFromUrl(url) {
  const attachmentId = url.searchParams.get('id') ?? ''
  const mediaType = url.searchParams.get('mediaType') ?? ''
  const bytes = Number(url.searchParams.get('bytes'))
  const width = Number(url.searchParams.get('width'))
  const height = Number(url.searchParams.get('height'))
  if (!ATTACHMENT_ID_PATTERN.test(attachmentId)) throw new Error('附件 id 不合法')
  if (!MEDIA_TYPES.includes(mediaType)) throw new Error('附件类型不合法')
  if (![bytes, width, height].every(value => Number.isInteger(value) && value > 0)) {
    throw new Error('附件元数据不合法')
  }
  return { attachmentId, mediaType, bytes, width, height }
}

/** 把图片附件引用编码成插件路由的查询串 URL。 */
export function attachmentUrlOf(attachment) {
  const query = new URLSearchParams({
    id: String(attachment.attachmentId ?? ''),
    mediaType: String(attachment.mediaType ?? ''),
    bytes: String(attachment.bytes ?? ''),
    width: String(attachment.width ?? ''),
    height: String(attachment.height ?? ''),
  })
  return '/dsh-image-preview/attachment?' + query.toString()
}

function respondJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

/* ------------------------------------------------------------------ *
 * 运行期（需要 ctx）
 * ------------------------------------------------------------------ */

/**
 * GET /dsh-image-preview/attachment → 按附件引用回放图片字节。
 * 校验不通过 400；附件服务缺失 503；读不到或校验失败 404。
 */
export async function handleImagePreviewHttp(ctx, req, res) {
  const url = new URL(req.url ?? '/', 'http://dsh-image-preview.local')
  if (req.method !== 'GET' || url.pathname !== '/dsh-image-preview/attachment') {
    respondJson(res, 404, {
      ok: false,
      error: { code: 'not-found', message: '未知路由：' + (req.method ?? '') + ' ' + url.pathname },
    })
    return
  }
  let ref
  try {
    ref = imageRefFromUrl(url)
  } catch (error) {
    respondJson(res, 400, {
      ok: false,
      error: { code: 'bad-request', message: error instanceof Error ? error.message : String(error) },
    })
    return
  }
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    respondJson(res, 503, { ok: false, error: { code: 'unavailable', message: '附件服务不可用' } })
    return
  }
  let stored
  try {
    stored = await attachments.readImage(ref)
  } catch (error) {
    respondJson(res, 404, {
      ok: false,
      error: { code: 'attachment-not-found', message: error instanceof Error ? error.message : String(error) },
    })
    return
  }
  const canonical = stored.ref ?? ref
  const data = Buffer.from(stored.data)
  res.writeHead(200, {
    'content-type': canonical.mediaType,
    'content-length': String(data.length),
    'cache-control': 'private, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  })
  res.end(data)
}

/* ------------------------------------------------------------------ *
 * apply
 * ------------------------------------------------------------------ */

export async function apply(ctx, config = {}) {
  void config
  // webServer 可能晚于插件挂载；用注入回调随服务生命周期注册/注销路由。
  ctx.inject(['webServer'], (httpCtx) => {
    httpCtx.effect(() => httpCtx.webServer.register({
      kind: 'prefix',
      path: '/dsh-image-preview',
      handler: (req, res) => handleImagePreviewHttp(ctx, req, res),
    }))
  })
}

export const __test = Object.freeze({
  imageRefFromUrl,
  attachmentUrlOf,
})

export default { name, inject, apply }
