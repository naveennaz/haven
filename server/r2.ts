import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type _Object,
  type GetObjectCommandOutput,
} from '@aws-sdk/client-s3'
import { NodeHttpHandler } from '@smithy/node-http-handler'
import { getR2ConfigStatus, requireEnv } from './env.ts'
import type { Readable } from 'node:stream'

let client: S3Client | null = null

export function getS3Client(): S3Client {
  if (client) return client

  const status = getR2ConfigStatus()
  if (!status.configured) {
    throw new Error(
      `R2 is not configured. Missing: ${status.missing.join(', ')}`,
    )
  }

  client = new S3Client({
    region: 'auto',
    endpoint: requireEnv('R2_ENDPOINT'),
    credentials: {
      accessKeyId: requireEnv('R2_ACCESS_KEY_ID'),
      secretAccessKey: requireEnv('R2_SECRET_ACCESS_KEY'),
    },
    // Prevent hung ListObjects / GetObject calls from stalling the whole API.
    requestHandler: new NodeHttpHandler({
      connectionTimeout: 8_000,
      requestTimeout: 30_000,
    }),
  })

  return client
}

export function getBucket(): string {
  return requireEnv('R2_BUCKET')
}

export function normalizeObjectKey(rawKey: string, prefix = ''): string {
  const cleanedKey = rawKey
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\.\.(\/|$)/g, '')

  const cleanedPrefix = prefix
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.\.(\/|$)/g, '')

  if (!cleanedKey) {
    throw new Error('Object key is required')
  }

  return cleanedPrefix ? `${cleanedPrefix}/${cleanedKey}` : cleanedKey
}

export async function uploadObject(options: {
  key: string
  body: Readable | Buffer
  contentType?: string
  contentLength?: number
}): Promise<{ key: string }> {
  const { key, body, contentType, contentLength } = options
  const command = new PutObjectCommand({
    Bucket: getBucket(),
    Key: key,
    Body: body,
    ContentType: contentType || 'application/octet-stream',
    ...(typeof contentLength === 'number' && Number.isFinite(contentLength)
      ? { ContentLength: contentLength }
      : {}),
  })

  await getS3Client().send(command)
  return { key }
}

export type ListedObject = {
  key: string
  size: number
  lastModified: string | null
  publicUrl: string | null
}

/** Viewable URL for a key — public CDN base when set, else authenticated-proxy path. */
export function mediaUrlForKey(
  key: string,
  publicUrlBase: string | null,
): string {
  const encoded = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  const base = publicUrlBase?.replace(/\/+$/, '') || null
  if (base) return `${base}/${encoded}`
  return `/api/media/${encoded}`
}

function toListedObject(item: _Object, publicUrlBase: string | null): ListedObject | null {
  if (!item.Key) return null
  return {
    key: item.Key,
    size: item.Size ?? 0,
    lastModified: item.LastModified?.toISOString() ?? null,
    // Always return a previewable URL so admin (and gallery) can view without
    // requiring R2_PUBLIC_URL_BASE — /api/media/* proxies private buckets.
    publicUrl: mediaUrlForKey(item.Key, publicUrlBase),
  }
}

export async function listObjects(options: {
  prefix?: string
  continuationToken?: string
  maxKeys?: number
  /** When set (e.g. `/`), returns common prefixes as folders and only keys at this level. */
  delimiter?: string
}): Promise<{
  objects: ListedObject[]
  prefixes: string[]
  prefix: string
  isTruncated: boolean
  nextContinuationToken: string | null
}> {
  const status = getR2ConfigStatus()
  const prefix = (options.prefix || '').replace(/^\/+/, '')
  const delimiter = options.delimiter || undefined
  const result = await getS3Client().send(
    new ListObjectsV2Command({
      Bucket: getBucket(),
      Prefix: prefix || undefined,
      Delimiter: delimiter,
      ContinuationToken: options.continuationToken || undefined,
      MaxKeys: options.maxKeys ?? 100,
    }),
  )

  const prefixes = (result.CommonPrefixes ?? [])
    .map((entry) => entry.Prefix)
    .filter((value): value is string => Boolean(value))
    .sort((a, b) => a.localeCompare(b))

  const objects = (result.Contents ?? [])
    .map((item) => toListedObject(item, status.publicUrlBase))
    .filter((item): item is ListedObject => item !== null)
    // Skip zero-byte folder markers and the prefix key itself.
    .filter((item) => !item.key.endsWith('/'))
    .filter((item) => !(prefix && item.key === prefix))

  return {
    objects,
    prefixes,
    prefix,
    isTruncated: Boolean(result.IsTruncated),
    nextContinuationToken: result.NextContinuationToken ?? null,
  }
}

/** Paginate through the whole bucket (or prefix) for gallery indexing. */
export async function listAllObjects(options: {
  prefix?: string
  pageSize?: number
  maxObjects?: number
  delimiter?: string
} = {}): Promise<{
  objects: ListedObject[]
  prefixes: string[]
  isTruncated: boolean
}> {
  const pageSize = Math.min(Math.max(options.pageSize ?? 1000, 1), 1000)
  const maxObjects = options.maxObjects ?? 50_000
  const objects: ListedObject[] = []
  const prefixSet = new Set<string>()
  let continuationToken: string | undefined
  let previousToken: string | undefined
  let pages = 0
  const maxPages = 200

  do {
    const page = await listObjects({
      prefix: options.prefix,
      continuationToken,
      maxKeys: pageSize,
      delimiter: options.delimiter,
    })
    for (const folder of page.prefixes) prefixSet.add(folder)
    objects.push(...page.objects)
    previousToken = continuationToken
    continuationToken = page.nextContinuationToken || undefined
    pages += 1
    // Guard against a stuck/repeated continuation token.
    if (continuationToken && continuationToken === previousToken) break
    if (objects.length >= maxObjects) break
  } while (continuationToken && pages < maxPages)

  return {
    objects: objects.slice(0, maxObjects),
    prefixes: [...prefixSet].sort((a, b) => a.localeCompare(b)),
    isTruncated: Boolean(continuationToken) || objects.length >= maxObjects,
  }
}

export async function getObject(options: {
  key: string
  range?: string
}): Promise<GetObjectCommandOutput> {
  return getS3Client().send(
    new GetObjectCommand({
      Bucket: getBucket(),
      Key: options.key,
      Range: options.range,
    }),
  )
}

export async function deleteObject(options: {
  key: string
}): Promise<{ key: string }> {
  const key = options.key.replace(/^\/+/, '')
  if (!key || key.includes('..')) {
    throw new Error('Invalid object key')
  }

  await getS3Client().send(
    new DeleteObjectCommand({
      Bucket: getBucket(),
      Key: key,
    }),
  )

  return { key }
}

/** Ensure a non-empty folder prefix ends with `/` so sibling keys are not matched. */
export function normalizeDeletePrefix(raw: string): string {
  const cleaned = raw
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\.\.(\/|$)/g, '')
  if (!cleaned || cleaned === '/') {
    throw new Error('Prefix is required')
  }
  return cleaned.endsWith('/') ? cleaned : `${cleaned}/`
}

const DELETE_OBJECTS_BATCH_SIZE = 1000

/**
 * Delete every object under a prefix (folder), including zero-byte markers.
 * Uses ListObjectsV2 (no delimiter) + batched DeleteObjects.
 */
export async function deletePrefix(options: {
  prefix: string
}): Promise<{ prefix: string; deleted: number }> {
  const prefix = normalizeDeletePrefix(options.prefix)
  const bucket = getBucket()
  const client = getS3Client()
  let deleted = 0
  let continuationToken: string | undefined

  do {
    const listed = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
        MaxKeys: DELETE_OBJECTS_BATCH_SIZE,
      }),
    )

    const keys = (listed.Contents ?? [])
      .map((item) => item.Key)
      .filter((key): key is string => Boolean(key))

    for (let i = 0; i < keys.length; i += DELETE_OBJECTS_BATCH_SIZE) {
      const chunk = keys.slice(i, i + DELETE_OBJECTS_BATCH_SIZE)
      if (chunk.length === 0) continue

      const result = await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: chunk.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      )

      if (result.Errors?.length) {
        const first = result.Errors[0]
        throw new Error(
          first?.Message ||
            `Failed to delete object ${first?.Key || 'under prefix'}`,
        )
      }

      deleted += chunk.length
    }

    continuationToken = listed.IsTruncated
      ? listed.NextContinuationToken || undefined
      : undefined
  } while (continuationToken)

  return { prefix, deleted }
}
