import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type _Object,
  type GetObjectCommandOutput,
} from '@aws-sdk/client-s3'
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
} = {}): Promise<{ objects: ListedObject[] }> {
  const pageSize = Math.min(Math.max(options.pageSize ?? 500, 1), 1000)
  const maxObjects = options.maxObjects ?? 10_000
  const objects: ListedObject[] = []
  let continuationToken: string | undefined

  do {
    const page = await listObjects({
      prefix: options.prefix,
      continuationToken,
      maxKeys: pageSize,
    })
    objects.push(...page.objects)
    continuationToken = page.nextContinuationToken || undefined
    if (objects.length >= maxObjects) break
  } while (continuationToken)

  return { objects: objects.slice(0, maxObjects) }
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
