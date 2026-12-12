import { createHash, createHmac } from "node:crypto"
import { Config, Context, Data, Effect, Layer, Option, Redacted, Ref } from "effect"

export class StorageError extends Data.TaggedError("StorageError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

export interface PresignedUrl {
  readonly url: string
  readonly expiresAt: Date
}

export interface ObjectHead {
  readonly sizeBytes: number
  readonly contentType: string | null
}

export interface StoredTestObject {
  readonly contentType: string
  readonly sizeBytes: number
}

/** S3-compatible object storage (SeaweedFS in dev, Cloudflare R2 in production). */
export class ObjectStorage extends Context.Service<
  ObjectStorage,
  {
    readonly presignPut: (input: {
      readonly key: string
      readonly contentType: string
      readonly expiresInSeconds?: number
    }) => Effect.Effect<PresignedUrl, StorageError>
    readonly presignGet: (input: {
      readonly key: string
      readonly filename: string
      readonly inline?: boolean
      readonly expiresInSeconds?: number
    }) => Effect.Effect<PresignedUrl, StorageError>
    readonly head: (key: string) => Effect.Effect<Option.Option<ObjectHead>, StorageError>
    readonly delete: (key: string) => Effect.Effect<void, StorageError>
  }
>()("tasuki/server/ObjectStorage") {
  static readonly layer = Layer.effect(
    ObjectStorage,
    Effect.gen(function* () {
      const endpointOpt = yield* Config.String("S3_ENDPOINT").pipe(Config.option)
      const bucketOpt = yield* Config.String("S3_BUCKET").pipe(Config.option)
      const accessKeyOpt = yield* Config.String("S3_ACCESS_KEY_ID").pipe(Config.option)
      const secretKeyOpt = yield* Config.Redacted("S3_SECRET_ACCESS_KEY").pipe(Config.option)
      const region = yield* Config.String("S3_REGION").pipe(Config.withDefault("auto"))
      const forcePathStyle = yield* Config.Boolean("S3_FORCE_PATH_STYLE").pipe(
        Config.withDefault(true)
      )

      if (
        Option.isNone(endpointOpt) ||
        Option.isNone(bucketOpt) ||
        Option.isNone(accessKeyOpt) ||
        Option.isNone(secretKeyOpt)
      ) {
        yield* Effect.logWarning(
          "S3_ENDPOINT / S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY are not all set; attachment uploads are disabled"
        )
        const unconfigured = Effect.fail(
          new StorageError({ message: "Object storage is not configured on this server." })
        )
        return ObjectStorage.of({
          presignPut: () => unconfigured,
          presignGet: () => unconfigured,
          head: () => unconfigured,
          delete: () => unconfigured
        })
      }

      const cfg: S3Config = {
        endpoint: endpointOpt.value.replace(/\/+$/, ""),
        bucket: bucketOpt.value,
        accessKeyId: accessKeyOpt.value,
        secretAccessKey: Redacted.value(secretKeyOpt.value),
        region,
        forcePathStyle
      }

      // Ensure the bucket exists in dev (best effort — R2 buckets are pre-created).
      yield* ensureBucket(cfg).pipe(
        Effect.catch((err) =>
          Effect.logWarning(`Could not ensure S3 bucket "${cfg.bucket}": ${err.message}`)
        )
      )

      return ObjectStorage.of({
        presignPut: ({ key, expiresInSeconds = 300 }) =>
          Effect.sync(() => presignS3Url(cfg, { method: "PUT", key, expiresInSeconds, query: {} })),
        presignGet: ({ key, filename, inline = false, expiresInSeconds = 300 }) =>
          Effect.sync(() =>
            presignS3Url(cfg, {
              method: "GET",
              key,
              expiresInSeconds,
              query: {
                "response-content-disposition": contentDisposition(filename, inline)
              }
            })
          ),
        head: (key) =>
          Effect.tryPromise({
            try: async () => {
              const { url, headers } = signS3Request(cfg, { method: "HEAD", key })
              const res = await fetch(url, { method: "HEAD", headers })
              if (res.status === 404) return Option.none<ObjectHead>()
              if (!res.ok) {
                throw new Error(`S3 HEAD failed with status ${res.status}`)
              }
              const len = Number(res.headers.get("content-length") ?? "0")
              return Option.some<ObjectHead>({
                sizeBytes: Number.isFinite(len) ? len : 0,
                contentType: res.headers.get("content-type")
              })
            },
            catch: (cause) =>
              new StorageError({
                message: cause instanceof Error ? cause.message : "S3 HEAD failed",
                cause
              })
          }),
        delete: (key) =>
          Effect.tryPromise({
            try: async () => {
              const { url, headers } = signS3Request(cfg, { method: "DELETE", key })
              const res = await fetch(url, { method: "DELETE", headers })
              if (!res.ok && res.status !== 404) {
                throw new Error(`S3 DELETE failed with status ${res.status}`)
              }
            },
            catch: (cause) =>
              new StorageError({
                message: cause instanceof Error ? cause.message : "S3 DELETE failed",
                cause
              })
          })
      })
    })
  )

  /** In-memory S3 stub for tests; inspect or seed objects with `TestObjectStore`. */
  static readonly layerTest = Layer.effect(
    ObjectStorage,
    Effect.gen(function* () {
      const store = yield* TestObjectStore
      return ObjectStorage.of({
        presignPut: ({ key, expiresInSeconds = 300 }) =>
          Effect.sync(() => ({
            url: `https://storage.test/upload/${encodeURIPath(key)}`,
            expiresAt: new Date(Date.now() + expiresInSeconds * 1000)
          })),
        presignGet: ({ key, filename, expiresInSeconds = 300 }) =>
          Effect.sync(() => ({
            url: `https://storage.test/download/${encodeURIPath(key)}?filename=${encodeURIComponent(filename)}`,
            expiresAt: new Date(Date.now() + expiresInSeconds * 1000)
          })),
        head: (key) =>
          Ref.get(store).pipe(
            Effect.map((map) => {
              const item = map.get(key)
              return item
                ? Option.some<ObjectHead>({
                    sizeBytes: item.sizeBytes,
                    contentType: item.contentType
                  })
                : Option.none()
            })
          ),
        delete: (key) =>
          Ref.update(store, (map) => {
            const next = new Map(map)
            next.delete(key)
            return next
          })
      })
    })
  )
}

/** Objects stored in `ObjectStorage.layerTest`. */
export class TestObjectStore extends Context.Service<
  TestObjectStore,
  Ref.Ref<ReadonlyMap<string, StoredTestObject>>
>()("tasuki/server/TestObjectStore") {
  static readonly layer = Layer.effect(
    TestObjectStore,
    Ref.make<ReadonlyMap<string, StoredTestObject>>(new Map())
  )
}

// --- AWS Signature Version 4 (S3 / R2) ---------------------------------------

interface S3Config {
  readonly endpoint: string
  readonly bucket: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly region: string
  readonly forcePathStyle: boolean
}

const sha256Hex = (value: string) => createHash("sha256").update(value, "utf8").digest("hex")
const hmac = (key: Buffer | string, value: string) =>
  createHmac("sha256", key).update(value, "utf8").digest()

const rfc3986 = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )

const encodeURIPath = (path: string) => path.split("/").map(rfc3986).join("/")

const amzDates = (now = new Date()) => {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "")
  return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

const signingKey = (cfg: S3Config, dateStamp: string) => {
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp)
  const kRegion = hmac(kDate, cfg.region)
  const kService = hmac(kRegion, "s3")
  return hmac(kService, "aws4_request")
}

const buildTarget = (cfg: S3Config, key?: string) => {
  const base = new URL(cfg.endpoint)
  const encodedKey = key ? encodeURIPath(key.replace(/^\/+/, "")) : ""
  if (cfg.forcePathStyle) {
    const path = encodedKey ? `/${rfc3986(cfg.bucket)}/${encodedKey}` : `/${rfc3986(cfg.bucket)}`
    return { origin: base.origin, host: base.host, path }
  }
  const host = `${cfg.bucket}.${base.host}`
  const path = encodedKey ? `/${encodedKey}` : "/"
  return { origin: `${base.protocol}//${host}`, host, path }
}

const canonicalQuery = (params: Record<string, string>) =>
  Object.entries(params)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`)
    .join("&")

export const contentDisposition = (filename: string, inline = false) => {
  const safeAscii = filename.replace(/["\\\r\n]/g, "_")
  const type = inline ? "inline" : "attachment"
  return `${type}; filename="${safeAscii}"; filename*=UTF-8''${rfc3986(filename)}`
}

export const presignS3Url = (
  cfg: S3Config,
  input: {
    readonly method: "GET" | "PUT"
    readonly key: string
    readonly expiresInSeconds: number
    readonly query: Record<string, string>
    readonly now?: Date
  }
): PresignedUrl => {
  const now = input.now ?? new Date()
  const { amzDate, dateStamp } = amzDates(now)
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`
  const target = buildTarget(cfg, input.key)

  const queryParams: Record<string, string> = {
    ...input.query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${cfg.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(input.expiresInSeconds),
    "X-Amz-SignedHeaders": "host"
  }

  const canonicalQs = canonicalQuery(queryParams)
  const canonicalRequest = [
    input.method,
    target.path,
    canonicalQs,
    `host:${target.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD"
  ].join("\n")

  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n")
  const signature = hmac(signingKey(cfg, dateStamp), stringToSign).toString("hex")

  return {
    url: `${target.origin}${target.path}?${canonicalQs}&X-Amz-Signature=${signature}`,
    expiresAt: new Date(now.getTime() + input.expiresInSeconds * 1000)
  }
}

const signS3Request = (
  cfg: S3Config,
  input: { readonly method: "HEAD" | "DELETE" | "PUT"; readonly key?: string }
) => {
  const { amzDate, dateStamp } = amzDates()
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`
  const target = buildTarget(cfg, input.key)
  const payloadHash = sha256Hex("")

  const canonicalHeaders = `host:${target.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date"
  const canonicalRequest = [
    input.method,
    target.path,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n")

  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n")
  const signature = hmac(signingKey(cfg, dateStamp), stringToSign).toString("hex")

  return {
    url: `${target.origin}${target.path}`,
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    }
  }
}

const ensureBucket = (cfg: S3Config) =>
  Effect.tryPromise({
    try: async () => {
      const headReq = signS3Request(cfg, { method: "HEAD" })
      const headRes = await fetch(headReq.url, { method: "HEAD", headers: headReq.headers })
      if (headRes.ok) return
      const putReq = signS3Request(cfg, { method: "PUT" })
      const putRes = await fetch(putReq.url, { method: "PUT", headers: putReq.headers })
      if (!putRes.ok && putRes.status !== 409) {
        throw new Error(`S3 bucket create failed with status ${putRes.status}`)
      }
    },
    catch: (cause) =>
      new StorageError({
        message: cause instanceof Error ? cause.message : "Failed to ensure S3 bucket",
        cause
      })
  })
