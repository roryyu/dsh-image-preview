import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

/* ------------------------------ 清单 ------------------------------ */

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
assert.equal(manifest.name, 'dsh-image-preview')
assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(manifest.exports['./cordis.patch.yml'], './cordis.patch.yml')
assert.equal(manifest.exports['./client'], './lib/client.js')
assert.equal(manifest.files.includes('cordis.patch.yml'), true)
assert.equal(manifest.files.includes('README.md'), true)
assert.equal(manifest.files.includes('README.zh-CN.md'), true)
assert.equal(manifest.dsh.client.platform, 'web')
assert.equal(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-tool'), true)
assert.equal(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'), true)
assert.equal(manifest.peerDependencies['@deepseek-ai/cordis'], '4.0.1')
assert.equal(manifest.peerDependencies['@deepseek-ai/dsh-attachment'], '0.1.0-rc.6')
assert.equal(
  await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8'),
  '# Mount the host and Web client halves of the image preview plugin.\n'
    + '- insert:\n'
    + '    - id: image-preview\n'
    + '      name: dsh-image-preview\n',
)

/* ------------------------------ host 半 ------------------------------ */

const host = await import('../lib/index.js')
assert.equal(host.name, 'image-preview')

// imageRefFromUrl：合法引用
const validUrl = new URL('http://x.test/dsh-image-preview/attachment?id=sha256:' + 'a'.repeat(64)
  + '&mediaType=image%2Fpng&bytes=123&width=1024&height=768')
assert.deepEqual(host.__test.imageRefFromUrl(validUrl), {
  attachmentId: 'sha256:' + 'a'.repeat(64),
  mediaType: 'image/png',
  bytes: 123,
  width: 1024,
  height: 768,
})

// imageRefFromUrl：非法 id / 类型 / 元数据
for (const [name, query] of [
  ['bad id', 'id=nope&mediaType=image%2Fpng&bytes=1&width=1&height=1'],
  ['bad type', 'id=sha256:' + 'a'.repeat(64) + '&mediaType=text%2Fhtml&bytes=1&width=1&height=1'],
  ['bad bytes', 'id=sha256:' + 'a'.repeat(64) + '&mediaType=image%2Fpng&bytes=0&width=1&height=1'],
  ['bad width', 'id=sha256:' + 'a'.repeat(64) + '&mediaType=image%2Fpng&bytes=1&width=x&height=1'],
]) {
  assert.throws(() => host.__test.imageRefFromUrl(new URL('http://x.test/?' + query)), /不合法/, name)
}

// attachmentUrlOf：编码往返
const ref = { attachmentId: 'sha256:' + 'b'.repeat(64), mediaType: 'image/webp', bytes: 5, width: 2, height: 3 }
const roundTrip = host.__test.attachmentUrlOf(ref)
assert.match(roundTrip, /^\/dsh-image-preview\/attachment\?/)
const parsed = host.__test.imageRefFromUrl(new URL('http://x.test' + roundTrip))
assert.deepEqual(parsed, ref)

/* --------------------- handleImagePreviewHttp --------------------- */

function fakeRes() {
  const res = { status: 0, headers: {}, body: null }
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers }
  res.end = (body) => { res.body = body }
  return res
}

function httpReq(method, url) {
  return { method, url }
}

async function handleWith(ctx, req) {
  const res = fakeRes()
  await host.handleImagePreviewHttp(ctx, req, res)
  return res
}

// 未知路由 → 404 JSON
{
  const res = await handleWith({}, httpReq('POST', '/elsewhere'))
  assert.equal(res.status, 404)
  assert.equal(JSON.parse(res.body).error.code, 'not-found')
}

// 附件服务缺失 → 503
{
  const res = await handleWith({ get: () => undefined }, httpReq('GET', '/dsh-image-preview/attachment?' + new URLSearchParams({ id: 'sha256:' + 'c'.repeat(64), mediaType: 'image/png', bytes: 1, width: 1, height: 1 })))
  assert.equal(res.status, 503)
  assert.equal(JSON.parse(res.body).error.code, 'unavailable')
}

// 附件读不到 → 404
{
  const res = await handleWith({ get: () => ({ readImage: async () => { throw new Error('missing') } }) }, httpReq('GET', '/dsh-image-preview/attachment?' + new URLSearchParams({ id: 'sha256:' + 'c'.repeat(64), mediaType: 'image/png', bytes: 1, width: 1, height: 1 })))
  assert.equal(res.status, 404)
  assert.equal(JSON.parse(res.body).error.code, 'attachment-not-found')
}

// 正常回放 → 200 + 图片字节 + immutable 缓存头（content-type 取存储端 canonical 引用）
{
  const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47])
  const canonicalRef = { attachmentId: 'sha256:' + 'c'.repeat(64), mediaType: 'image/png', bytes: 4, width: 2, height: 2 }
  const res = await handleWith({ get: () => ({ readImage: async () => ({ ref: canonicalRef, data: bytes }) }) }, httpReq('GET', '/dsh-image-preview/attachment?' + new URLSearchParams({ id: 'sha256:' + 'c'.repeat(64), mediaType: 'image/png', bytes: 4, width: 2, height: 2 })))
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'image/png')
  assert.equal(res.headers['cache-control'], 'private, max-age=31536000, immutable')
  assert.deepEqual(Buffer.from(res.body), Buffer.from(bytes))
}

/* ---------------------------- 浏览器半 ---------------------------- */

let definition
globalThis.window = {
  __ModuleLoader__: {
    load(value) { definition = value },
  },
}
globalThis.document = {
  head: { appendChild() {} },
  createElement() { return { dataset: {}, textContent: '' } },
}

await import('../lib/client.js')
assert.equal(definition.id, 'dsh-image-preview')

const React = {
  Fragment: Symbol('Fragment'),
  createElement() {},
  useEffect() {},
  useState() {},
}
const plugin = definition.factory((id) => {
  if (id === 'react') return React
  throw new Error('unexpected dependency: ' + id)
})
const client = plugin.__test

// 默认接管 aliyun-image-generate
assert.deepEqual(client.PREVIEW_TOOL_KEYS, ['aliyun-image-generate'])

// imageAttachmentsOf：原生 image block
const imageRef = { attachmentId: 'sha256:' + 'd'.repeat(64), mediaType: 'image/png', bytes: 4, width: 1, height: 1 }
assert.deepEqual(client.imageAttachmentsOf({
  kind: 'tool-result',
  content: [{ type: 'text', text: 'done' }, { type: 'image', attachment: imageRef }],
}), [imageRef])

// imageAttachmentsOf：aliyun base64 marker + legacy marker + 去重
{
  const encoded = Buffer.from(JSON.stringify([imageRef]), 'utf8').toString('base64')
  const legacy = '<!-- aliyun-image-attachments:' + JSON.stringify([imageRef]) + ' -->'
  const block = {
    kind: 'tool-result',
    content: [{
      type: 'text',
      text: 'A <!-- aliyun-image-attachments-base64:' + encoded + ' --> B ' + legacy + ' C <!-- aliyun-image-attachments-base64:' + encoded + ' -->',
    }],
  }
  assert.deepEqual(client.imageAttachmentsOf(block), [imageRef])
}

// imageAttachmentsOf：畸形 marker 安全忽略
assert.deepEqual(client.imageAttachmentsOf({
  kind: 'tool-result',
  content: [{ type: 'text', text: '<!-- aliyun-image-attachments-base64:not-base64!! -->' }],
}), [])

// attachmentUrlOf：往返
{
  const url = client.attachmentUrlOf(imageRef)
  assert.match(url, /^\/dsh-image-preview\/attachment\?/)
  assert.ok(url.includes('id=' + encodeURIComponent(imageRef.attachmentId)))
}

// imageFilenameOf：声明名 / 默认名与扩展名
assert.equal(client.imageFilenameOf({ name: 'hello.png' }, 0), 'hello.png')
assert.equal(client.imageFilenameOf({ mediaType: 'image/webp' }, 0), 'image-1.webp')
assert.equal(client.imageFilenameOf({ mediaType: 'image/gif' }, 1), 'image-2.gif')
assert.equal(client.imageFilenameOf({ mediaType: 'image/jpeg' }, 2), 'image-3.jpg')

// imageMetaOf：附件尺寸 / args.size / 无
const t = key => ({ imagesUnit: '张' })[key]
assert.equal(client.imageMetaOf([{ width: 1024, height: 768 }], {}, t), '1 张 · 1024×768')
assert.equal(client.imageMetaOf([{}, {}], { size: '720*1280' }, t), '2 张 · 720*1280')
assert.equal(client.imageMetaOf([{}], {}, t), '1 张')

// toolArgsOf：argsRaw 解析 + 非法 JSON 安全降级
assert.deepEqual(client.toolArgsOf({ call: { argsRaw: '{"prompt":"cat"}' } }), { prompt: 'cat' })
assert.deepEqual(client.toolArgsOf({ argsRaw: '{"prompt":' }), {})
assert.deepEqual(client.toolArgsOf({}), {})

// textContentOf：只取文本块
assert.equal(client.textContentOf({ content: [{ type: 'text', text: 'a' }, { type: 'image', attachment: imageRef }, { type: 'text', text: 'b' }] }), 'a\nb')

// promptOf：prompt 优先，description 兜底
assert.equal(client.promptOf({ prompt: 'p', description: 'd' }), 'p')
assert.equal(client.promptOf({ description: 'd' }), 'd')
assert.equal(client.promptOf({}), '')

console.log('dsh-image-preview: all tests passed')
