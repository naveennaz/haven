import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import {
  albumIdFromFolderPrefix,
  albumPrefixForKey,
  clearStoredSessionToken,
  deleteBucketObject,
  deleteBucketPrefix,
  downloadFilenameForKey,
  downloadUrlForKey,
  fetchHavenMeta,
  fetchHealth,
  formatBytes,
  getStoredSessionToken,
  listBucketObjects,
  loginAdmin,
  logoutAdmin,
  mediaKindForKey,
  mediaUrlForKey,
  previewUrlForObject,
  saveHavenMeta,
  setStoredSessionToken,
  uploadFileToR2,
  type HavenMeta,
  type HealthResponse,
  type ListedObject,
  type MediaKind,
  type PrefixCover,
} from '../lib/adminApi'
import { useImageZoom } from '../hooks/useImageZoom'
import { ImageZoomToolbar } from './ImageZoomToolbar'
import './AdminPanel.css'

type UploadStatus = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled'

type UploadItem = {
  id: string
  file: File
  relativeKey: string
  status: UploadStatus
  progress: number
  error?: string
  remoteKey?: string
}

function uploadedBytesOf(item: UploadItem): number {
  if (item.status === 'done') return item.file.size
  if (item.status === 'uploading') {
    // Stay under 100 until the file is marked done, so the batch bar
    // does not fill while the server is still accepting the upload.
    const percent = Math.min(99, Math.max(0, item.progress))
    return (item.file.size * percent) / 100
  }
  return 0
}

function batchUploadProgress(items: UploadItem[]): {
  percent: number
  uploadedBytes: number
  totalBytes: number
  done: number
  failed: number
  total: number
} {
  const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0)
  const uploadedBytes = items.reduce((sum, item) => sum + uploadedBytesOf(item), 0)
  const percent =
    totalBytes <= 0
      ? 0
      : Math.min(100, Math.round((uploadedBytes / totalBytes) * 100))
  return {
    percent,
    uploadedBytes,
    totalBytes,
    done: items.filter((item) => item.status === 'done').length,
    failed: items.filter(
      (item) => item.status === 'error' || item.status === 'cancelled',
    ).length,
    total: items.length,
  }
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Client-side page size over current-level folders + files. */
const OBJECTS_PAGE_SIZE = 10
/** Pages shown on each side of the current page (plus first/last always). */
const PAGINATION_SIBLING_COUNT = 2

type BrowseRow =
  | { kind: 'folder'; prefix: string; name: string }
  | { kind: 'file'; object: ListedObject }

type DeleteTarget =
  | { kind: 'object'; key: string }
  | { kind: 'folder'; prefix: string; name: string }

type PageNavItem = number | 'gap'

/**
 * Zero-based page nav: always include first + last pages, a window around
 * the current page, and `gap` markers where numbers are skipped.
 */
function visiblePageIndexes(
  currentPage: number,
  totalPages: number,
  siblingCount = PAGINATION_SIBLING_COUNT,
): PageNavItem[] {
  if (totalPages <= 0) return []
  if (totalPages === 1) return [0]

  const last = totalPages - 1
  // Enough room to show everything without gaps.
  const maxContinuous = siblingCount * 2 + 5
  if (totalPages <= maxContinuous) {
    return Array.from({ length: totalPages }, (_, i) => i)
  }

  const selected = new Set<number>([0, last])
  for (
    let i = currentPage - siblingCount;
    i <= currentPage + siblingCount;
    i += 1
  ) {
    if (i >= 0 && i <= last) selected.add(i)
  }

  // Keep a denser block near the ends so early/late navigation stays useful.
  if (currentPage <= siblingCount + 1) {
    for (let i = 0; i <= siblingCount * 2 + 1; i += 1) selected.add(i)
  }
  if (currentPage >= last - (siblingCount + 1)) {
    for (let i = last - (siblingCount * 2 + 1); i <= last; i += 1) {
      if (i >= 0) selected.add(i)
    }
  }

  const sorted = [...selected].sort((a, b) => a - b)
  const items: PageNavItem[] = []
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i]! - sorted[i - 1]! > 1) {
      items.push('gap')
    }
    items.push(sorted[i]!)
  }
  return items
}

function normalizeBrowsePrefix(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  return cleaned ? `${cleaned}/` : ''
}

function parentBrowsePrefix(prefix: string): string {
  const cleaned = normalizeBrowsePrefix(prefix).replace(/\/+$/, '')
  if (!cleaned) return ''
  const slash = cleaned.lastIndexOf('/')
  if (slash < 0) return ''
  return `${cleaned.slice(0, slash)}/`
}

function folderNameFromPrefix(folderPrefix: string, currentPrefix: string): string {
  const relative = folderPrefix
    .slice(normalizeBrowsePrefix(currentPrefix).length)
    .replace(/\/+$/, '')
  const parts = relative.split('/').filter(Boolean)
  return parts[parts.length - 1] || relative || folderPrefix
}

function breadcrumbSegments(prefix: string): { label: string; prefix: string }[] {
  const cleaned = normalizeBrowsePrefix(prefix).replace(/\/+$/, '')
  if (!cleaned) return []
  const parts = cleaned.split('/').filter(Boolean)
  const segments: { label: string; prefix: string }[] = []
  let path = ''
  for (const part of parts) {
    path = path ? `${path}/${part}` : part
    segments.push({ label: part, prefix: `${path}/` })
  }
  return segments
}

function isMediaFile(file: File): boolean {
  return file.type.startsWith('image/') || file.type.startsWith('video/')
}

function fileRelativeKey(file: File): string {
  const path =
    (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
    file.name
  return path.replace(/\\/g, '/').replace(/^\/+/, '')
}

function createUploadItems(fileList: FileList | File[]): UploadItem[] {
  return Array.from(fileList)
    .filter(isMediaFile)
    .map((file) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${crypto.randomUUID()}`,
      file,
      relativeKey: fileRelativeKey(file),
      status: 'queued' as const,
      progress: 0,
    }))
}

function fileLabelFromKey(key: string): string {
  const name = key.split('/').pop() || key
  return name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || name
}

/**
 * Prefer live gallery meta cover, then list-API fallback (first image in folder).
 */
function folderPreviewUrl(
  folderPrefix: string,
  albumId: string,
  galleryMeta: HavenMeta,
  prefixCovers: Record<string, PrefixCover | null>,
  publicUrlBase?: string | null,
): string | null {
  const metaKey = galleryMeta.albumThumbnails[albumId]
  if (metaKey) return mediaUrlForKey(metaKey, publicUrlBase)
  return prefixCovers[folderPrefix]?.coverUrl ?? null
}

type PreviewState = {
  key: string
  url: string
  kind: Exclude<MediaKind, null>
  label: string
}

function BatchProgress({
  items,
  active,
}: {
  items: UploadItem[]
  active: boolean
}) {
  const batch = batchUploadProgress(items)
  const summary = active
    ? `Uploading ${batch.done} of ${batch.total}`
    : `${batch.done} of ${batch.total} uploaded`
  const detail =
    batch.failed > 0
      ? `${formatBytes(Math.round(batch.uploadedBytes))} of ${formatBytes(batch.totalBytes)} · ${batch.failed} failed`
      : `${formatBytes(Math.round(batch.uploadedBytes))} of ${formatBytes(batch.totalBytes)}`

  return (
    <div className="admin__batch">
      <p className="admin__batch-meta">
        {summary}
        <span>
          {detail} · {batch.percent}%
        </span>
      </p>
      <div
        className="admin__progress admin__progress--batch"
        role="progressbar"
        aria-label="Overall upload progress"
        aria-valuenow={batch.percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span style={{ width: `${batch.percent}%` }} />
      </div>
    </div>
  )
}

export function AdminPanel() {
  const [usernameInput, setUsernameInput] = useState('')
  const [passwordInput, setPasswordInput] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)
  const [sessionToken, setSessionToken] = useState(() => getStoredSessionToken())
  const [authError, setAuthError] = useState('')
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [healthError, setHealthError] = useState('')
  const [prefix, setPrefix] = useState('')
  const [listPrefix, setListPrefix] = useState('')
  const [items, setItems] = useState<UploadItem[]>([])
  const [objects, setObjects] = useState<ListedObject[]>([])
  const [prefixes, setPrefixes] = useState<string[]>([])
  const [prefixCovers, setPrefixCovers] = useState<
    Record<string, PrefixCover | null>
  >({})
  const [objectsPage, setObjectsPage] = useState(0)
  const [listError, setListError] = useState('')
  const [listing, setListing] = useState(false)
  const [deletingKey, setDeletingKey] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [uploadComplete, setUploadComplete] = useState(false)
  const [preview, setPreview] = useState<PreviewState | null>(null)
  const [galleryMeta, setGalleryMeta] = useState<HavenMeta>({
    heroImageKey: null,
    featuredAlbumIds: [],
    albumThumbnails: {},
  })
  const [metaKey, setMetaKey] = useState('.haven/meta.json')
  const [metaError, setMetaError] = useState('')
  const [metaSaving, setMetaSaving] = useState(false)
  const [metaLoaded, setMetaLoaded] = useState(false)
  /** Mobile-only collapse; desktop CSS always shows the meta body. */
  const [metaExpanded, setMetaExpanded] = useState(false)
  const previewZoom = useImageZoom(preview?.key)
  const abortRef = useRef<AbortController | null>(null)
  const fileInputId = useId()
  const folderInputId = useId()
  const cameraPhotoInputId = useId()
  const cameraVideoInputId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const cameraPhotoInputRef = useRef<HTMLInputElement>(null)
  const cameraVideoInputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const uploadTriggerRef = useRef<HTMLButtonElement>(null)
  const previewDialogRef = useRef<HTMLDivElement>(null)
  const previewCloseRef = useRef<HTMLButtonElement>(null)
  const previewTriggerRef = useRef<HTMLElement | null>(null)
  const deleteDialogRef = useRef<HTMLDivElement>(null)
  const deleteCancelRef = useRef<HTMLButtonElement>(null)
  const deleteTriggerRef = useRef<HTMLElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchHealth()
      .then((data) => {
        if (!cancelled) {
          setHealth(data)
          setHealthError('')
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setHealthError(
            error instanceof Error
              ? error.message
              : 'Could not reach the Haven API. Run npm run dev (UI + API).',
          )
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const needsConfig =
    Boolean(health && !health.r2Configured) ||
    Boolean(healthError.includes('reach'))

  function mergeFiles(nextFiles: FileList | File[]) {
    const nextItems = createUploadItems(nextFiles)
    if (nextItems.length === 0) {
      setUploadError('No image or video files found in that selection.')
      return
    }
    setUploadError('')
    setUploadComplete(false)
    setItems((prev) => {
      const seen = new Set(prev.map((item) => item.relativeKey + item.file.size))
      const unique = nextItems.filter(
        (item) => !seen.has(item.relativeKey + item.file.size),
      )
      return [...prev, ...unique]
    })
  }

  function openUploadModal() {
    setUploadError('')
    setUploadComplete(false)
    setDragging(false)
    // Prefill upload key prefix from the folder currently being browsed.
    setPrefix(listPrefix.replace(/\/+$/, ''))
    previousFocusRef.current =
      (document.activeElement as HTMLElement | null) || uploadTriggerRef.current
    setUploadOpen(true)
  }

  function enterFolder(nextPrefix: string) {
    const normalized = normalizeBrowsePrefix(nextPrefix)
    setListPrefix(normalized)
    setObjectsPage(0)
    setObjects([])
    setPrefixes([])
    setListError('')
    void refreshObjects(sessionToken, normalized)
  }

  function goToParentFolder() {
    enterFolder(parentBrowsePrefix(listPrefix))
  }

  function closeUploadModal() {
    if (uploading) return
    setUploadOpen(false)
    setDragging(false)
    setUploadError('')
    setUploadComplete(false)
    setItems([])
    const restore = previousFocusRef.current || uploadTriggerRef.current
    window.setTimeout(() => restore?.focus(), 0)
  }

  function onDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (!uploading) closeUploadModal()
      return
    }

    if (event.key !== 'Tab' || !dialogRef.current) return

    const focusable = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    ).filter((node) => !node.hasAttribute('disabled') && node.tabIndex !== -1)

    if (focusable.length === 0) {
      event.preventDefault()
      return
    }

    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement as HTMLElement | null

    if (event.shiftKey && active === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  function onBackdropClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && !uploading) {
      closeUploadModal()
    }
  }

  async function onLogin(event: FormEvent) {
    event.preventDefault()
    const username = usernameInput.trim()
    const password = passwordInput
    if (!username || !password) {
      setAuthError('Enter the admin username and password from your .env.')
      return
    }

    setLoggingIn(true)
    setAuthError('')
    try {
      const { token } = await loginAdmin(username, password)
      setStoredSessionToken(token)
      setSessionToken(token)
      setUsernameInput('')
      setPasswordInput('')
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : 'Sign-in failed',
      )
    } finally {
      setLoggingIn(false)
    }
  }

  function onLogout() {
    abortRef.current?.abort()
    const current = sessionToken
    clearStoredSessionToken()
    setSessionToken('')
    setObjects([])
    setListError('')
    setUploadOpen(false)
    setPreview(null)
    setDeleteTarget(null)
    setDeletingKey('')
    setDeleteError('')
    setItems([])
    setUploadError('')
    setUploadComplete(false)
    setDragging(false)
    setGalleryMeta({
      heroImageKey: null,
      featuredAlbumIds: [],
      albumThumbnails: {},
    })
    setMetaError('')
    setMetaSaving(false)
    setMetaLoaded(false)
    if (current) void logoutAdmin(current)
  }

  async function persistGalleryMeta(next: HavenMeta) {
    if (!sessionToken) return
    setMetaSaving(true)
    setMetaError('')
    try {
      const result = await saveHavenMeta(sessionToken, next)
      setGalleryMeta(result.meta)
      setMetaKey(result.key)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save gallery settings'
      setMetaError(message)
      if (message.toLowerCase().includes('unauthorized')) {
        onLogout()
        setAuthError('Session expired. Sign in again.')
      }
      throw error
    } finally {
      setMetaSaving(false)
    }
  }

  async function toggleFeaturedAlbum(albumId: string) {
    const id = albumId.trim().replace(/^\/+|\/+$/g, '')
    if (!id) return
    const featured = galleryMeta.featuredAlbumIds.includes(id)
    const featuredAlbumIds = featured
      ? galleryMeta.featuredAlbumIds.filter((entry) => entry !== id)
      : [...galleryMeta.featuredAlbumIds, id]
    await persistGalleryMeta({
      ...galleryMeta,
      featuredAlbumIds,
    })
  }

  async function setHeroImage(key: string) {
    const cleaned = key.trim().replace(/^\/+/, '')
    if (!cleaned) return
    await persistGalleryMeta({
      ...galleryMeta,
      heroImageKey: cleaned,
    })
  }

  async function clearHeroImage() {
    await persistGalleryMeta({
      ...galleryMeta,
      heroImageKey: null,
    })
  }

  async function setAlbumThumbnail(key: string) {
    const cleaned = key.trim().replace(/^\/+/, '')
    if (!cleaned) return
    const albumId = albumPrefixForKey(cleaned)
    await persistGalleryMeta({
      ...galleryMeta,
      albumThumbnails: {
        ...galleryMeta.albumThumbnails,
        [albumId]: cleaned,
      },
    })
    // Keep parent-list folder thumbs in sync without a full re-list.
    const folderPrefix = `${albumId}/`
    setPrefixCovers((prev) => ({
      ...prev,
      [folderPrefix]: {
        coverKey: cleaned,
        coverUrl: mediaUrlForKey(cleaned, health?.publicUrlBase),
        source: 'meta',
      },
    }))
  }

  async function clearAlbumThumbnail(albumId: string) {
    const id = albumId.trim().replace(/^\/+|\/+$/g, '')
    if (!id || !galleryMeta.albumThumbnails[id]) return
    const { [id]: _removed, ...rest } = galleryMeta.albumThumbnails
    await persistGalleryMeta({
      ...galleryMeta,
      albumThumbnails: rest,
    })
    // Drop stale meta cover; next list will restore an object fallback if any.
    const folderPrefix = `${id}/`
    setPrefixCovers((prev) => {
      if (!(folderPrefix in prev)) return prev
      return { ...prev, [folderPrefix]: null }
    })
  }

  function previewableObjects(list: ListedObject[] = objects): ListedObject[] {
    return list.filter((object) => {
      if (object.key.replace(/^\/+/, '').startsWith('.haven/')) return false
      return Boolean(mediaKindForKey(object.key))
    })
  }

  function setPreviewFromObject(object: ListedObject) {
    const kind = mediaKindForKey(object.key)
    if (!kind) return
    setPreview({
      key: object.key,
      url: previewUrlForObject(object, health?.publicUrlBase),
      kind,
      label: fileLabelFromKey(object.key),
    })
  }

  function openPreview(object: ListedObject, trigger?: HTMLElement | null) {
    const kind = mediaKindForKey(object.key)
    if (!kind) return
    previewTriggerRef.current =
      trigger || (document.activeElement as HTMLElement | null)
    setPreviewFromObject(object)
  }

  function closePreview() {
    setPreview(null)
    const restore = previewTriggerRef.current
    previewTriggerRef.current = null
    window.setTimeout(() => restore?.focus(), 0)
  }

  function navigatePreview(direction: -1 | 1) {
    if (!preview) return
    const media = previewableObjects()
    const index = media.findIndex((object) => object.key === preview.key)
    if (index < 0) return
    const nextIndex = index + direction
    if (nextIndex < 0 || nextIndex >= media.length) return
    setPreviewFromObject(media[nextIndex])
  }

  async function refreshObjects(
    activeToken = sessionToken,
    prefixValue = listPrefix,
  ) {
    if (!activeToken) return
    setListing(true)
    setListError('')
    try {
      const result = await listBucketObjects(activeToken, {
        prefix: normalizeBrowsePrefix(prefixValue),
      })
      setPrefixes(result.prefixes)
      setPrefixCovers(result.prefixCovers)
      setObjects(result.objects)
      setListPrefix(normalizeBrowsePrefix(result.prefix || prefixValue))
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to list objects'
      setListError(message)
      if (message.toLowerCase().includes('unauthorized')) {
        onLogout()
        setAuthError('Session expired. Sign in again.')
      }
    } finally {
      setListing(false)
    }
  }

  useEffect(() => {
    if (!sessionToken || needsConfig) return
    let cancelled = false
    setListing(true)
    setListError('')
    setMetaError('')
    setMetaLoaded(false)

    Promise.all([
      listBucketObjects(sessionToken, { prefix: '' }),
      fetchHavenMeta(sessionToken),
    ])
      .then(([result, metaResult]) => {
        if (cancelled) return
        setPrefixes(result.prefixes)
        setPrefixCovers(result.prefixCovers)
        setObjects(result.objects)
        setListPrefix('')
        setGalleryMeta(metaResult.meta)
        setMetaKey(metaResult.key)
        setMetaLoaded(true)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const message =
          error instanceof Error ? error.message : 'Failed to list objects'
        setListError(message)
        if (message.toLowerCase().includes('unauthorized')) {
          clearStoredSessionToken()
          setSessionToken('')
          setAuthError('Session expired. Sign in again.')
        }
      })
      .finally(() => {
        if (!cancelled) setListing(false)
      })
    return () => {
      cancelled = true
    }
  }, [sessionToken, needsConfig])

  // Keep page in range after upload/delete/refresh shrinks the list.
  useEffect(() => {
    const totalItems = prefixes.length + objects.length
    const totalPages = Math.max(1, Math.ceil(totalItems / OBJECTS_PAGE_SIZE))
    setObjectsPage((page) => Math.min(page, totalPages - 1))
  }, [prefixes.length, objects.length])

  async function startUploads() {
    if (!sessionToken || items.length === 0 || uploading) return
    const queued = items.filter(
      (item) => item.status === 'queued' || item.status === 'error',
    )
    if (queued.length === 0) return

    const controller = new AbortController()
    abortRef.current = controller
    setUploading(true)
    setUploadComplete(false)
    setUploadError('')
    let allSucceeded = true

    for (const item of queued) {
      if (controller.signal.aborted) {
        allSucceeded = false
        break
      }

      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                status: 'uploading',
                progress: 0,
                error: undefined,
              }
            : row,
        ),
      )

      try {
        const result = await uploadFileToR2({
          token: sessionToken,
          file: item.file,
          relativeKey: item.relativeKey,
          prefix,
          signal: controller.signal,
          onProgress: (event) => {
            setItems((prev) =>
              prev.map((row) =>
                row.id === item.id
                  ? { ...row, progress: event.percent }
                  : row,
              ),
            )
          },
        })

        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  status: 'done',
                  progress: 100,
                  remoteKey: result.key,
                }
              : row,
          ),
        )
      } catch (error) {
        allSucceeded = false
        const aborted =
          error instanceof DOMException && error.name === 'AbortError'
        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  status: aborted ? 'cancelled' : 'error',
                  error: aborted
                    ? 'Cancelled'
                    : error instanceof Error
                      ? error.message
                      : 'Upload failed',
                }
              : row,
          ),
        )
        if (aborted) break
      }
    }

    abortRef.current = null
    setUploading(false)
    await refreshObjects()
    if (allSucceeded) {
      setUploadComplete(true)
    }
  }

  useEffect(() => {
    if (!uploadOpen) return

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.setTimeout(() => closeButtonRef.current?.focus(), 0)

    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [uploadOpen])

  const previewOpen = preview !== null

  useEffect(() => {
    if (!previewOpen) return

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.setTimeout(() => previewCloseRef.current?.focus(), 0)

    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [previewOpen])

  useEffect(() => {
    if (!preview) return

    const media = previewableObjects()
    const index = media.findIndex((object) => object.key === preview.key)
    const canPrev = index > 0
    const canNext = index >= 0 && index < media.length - 1

    const onKey = (event: KeyboardEvent) => {
      if (deleteTarget) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (previewZoom.isZoomed) {
          previewZoom.resetZoom()
          return
        }
        closePreview()
        return
      }
      if (preview.kind === 'image' && (event.key === '+' || event.key === '=')) {
        event.preventDefault()
        previewZoom.zoomIn()
        return
      }
      if (preview.kind === 'image' && event.key === '-') {
        event.preventDefault()
        previewZoom.zoomOut()
        return
      }
      if (previewZoom.isZoomed) return
      if (event.key === 'ArrowLeft' && canPrev) {
        event.preventDefault()
        navigatePreview(-1)
        return
      }
      if (event.key === 'ArrowRight' && canNext) {
        event.preventDefault()
        navigatePreview(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    preview,
    objects,
    health?.publicUrlBase,
    deleteTarget,
    previewZoom.isZoomed,
    previewZoom.resetZoom,
    previewZoom.zoomIn,
    previewZoom.zoomOut,
  ])

  useEffect(() => {
    if (!deleteTarget) return

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.setTimeout(() => deleteCancelRef.current?.focus(), 0)

    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [deleteTarget])

  function cancelUploads() {
    abortRef.current?.abort()
  }

  function clearFinished() {
    setItems((prev) =>
      prev.filter(
        (item) =>
          item.status !== 'done' &&
          item.status !== 'cancelled' &&
          item.status !== 'error',
      ),
    )
  }

  function clearQueue() {
    if (uploading) return
    setItems([])
  }

  function openDeleteModal(
    target: DeleteTarget,
    trigger?: HTMLElement | null,
  ) {
    if (deletingKey) return
    setDeleteError('')
    deleteTriggerRef.current =
      trigger || (document.activeElement as HTMLElement | null)
    setDeleteTarget(target)
  }

  function closeDeleteModal() {
    if (deletingKey) return
    setDeleteTarget(null)
    setDeleteError('')
    const restore = deleteTriggerRef.current
    deleteTriggerRef.current = null
    window.setTimeout(() => restore?.focus(), 0)
  }

  function onDeleteDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (!deletingKey) closeDeleteModal()
      return
    }

    if (event.key !== 'Tab' || !deleteDialogRef.current) return

    const focusable = Array.from(
      deleteDialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    ).filter((node) => !node.hasAttribute('disabled') && node.tabIndex !== -1)

    if (focusable.length === 0) {
      event.preventDefault()
      return
    }

    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement as HTMLElement | null

    if (event.shiftKey && active === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  function onDeleteBackdropClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && !deletingKey) {
      closeDeleteModal()
    }
  }

  async function confirmDeleteObject() {
    if (!sessionToken || !deleteTarget || deletingKey) return

    const target = deleteTarget
    const deletingId =
      target.kind === 'folder' ? target.prefix : target.key
    setDeletingKey(deletingId)
    setDeleteError('')
    try {
      if (target.kind === 'folder') {
        const deletedPrefix = normalizeBrowsePrefix(target.prefix)
        await deleteBucketPrefix(sessionToken, deletedPrefix)
        setDeleteTarget(null)
        deleteTriggerRef.current = null
        const current = normalizeBrowsePrefix(listPrefix)
        if (
          current === deletedPrefix ||
          (deletedPrefix && current.startsWith(deletedPrefix))
        ) {
          enterFolder(parentBrowsePrefix(deletedPrefix))
        } else {
          setPrefixes((prev) =>
            prev.filter(
              (folderPrefix) =>
                normalizeBrowsePrefix(folderPrefix) !== deletedPrefix,
            ),
          )
          await refreshObjects()
        }
      } else {
        const deletedKey = target.key
        const wasPreviewing = preview?.key === deletedKey
        const media = wasPreviewing ? previewableObjects() : []
        const previewIndexAtDelete = wasPreviewing
          ? media.findIndex((object) => object.key === deletedKey)
          : -1

        await deleteBucketObject(sessionToken, deletedKey)
        setObjects((prev) => prev.filter((item) => item.key !== deletedKey))
        setDeleteTarget(null)
        deleteTriggerRef.current = null

        if (wasPreviewing) {
          const remaining = media.filter((object) => object.key !== deletedKey)
          if (remaining.length === 0) {
            closePreview()
          } else {
            const nextIndex = Math.min(
              Math.max(previewIndexAtDelete, 0),
              remaining.length - 1,
            )
            setPreviewFromObject(remaining[nextIndex])
            window.setTimeout(() => previewCloseRef.current?.focus(), 0)
          }
        }

        await refreshObjects()
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : target.kind === 'folder'
            ? 'Failed to delete folder'
            : 'Failed to delete object'
      setDeleteError(message)
      if (message.toLowerCase().includes('unauthorized')) {
        onLogout()
        setAuthError('Session expired. Sign in again.')
      }
    } finally {
      setDeletingKey('')
    }
  }

  if (!sessionToken) {
    return (
      <div className="admin">
        <div className="app__atmosphere" aria-hidden="true" />
        <div className="admin__shell admin__shell--narrow">
          <header className="admin__top">
            <div>
              <p className="admin__eyebrow">Haven · Admin</p>
              <h1 className="admin__title">Sign in</h1>
              <p className="admin__lede">
                Use <code>ADMIN_USERNAME</code> / <code>ADMIN_PASSWORD</code>{' '}
                from your local <code>.env</code>. The API returns a short-lived
                session token; the password is not sent on later requests.
              </p>
            </div>
            <a className="admin__link" href="/">
              ← Albums
            </a>
          </header>

          {health &&
            (!health.r2Configured || health.adminConfigured === false) && (
            <div className="admin__banner" role="status">
              <strong>Configure credentials first.</strong>
              <p>
                Missing env vars: {health.missing.join(', ') || 'unknown'}. Copy{' '}
                <code>.env.example</code> → <code>.env</code>, add R2 API keys
                plus admin username/password, then restart{' '}
                <code>npm run dev</code>.
              </p>
            </div>
          )}

          {healthError && (
            <div className="admin__banner admin__banner--warn" role="alert">
              {healthError}
            </div>
          )}

          <form className="admin__login" onSubmit={(event) => void onLogin(event)}>
            <label className="admin__label" htmlFor="admin-username">
              Username
            </label>
            <input
              id="admin-username"
              className="admin__input"
              type="text"
              autoComplete="username"
              value={usernameInput}
              onChange={(event) => setUsernameInput(event.target.value)}
              placeholder="admin"
              disabled={loggingIn}
            />
            <label className="admin__label" htmlFor="admin-password">
              Password
            </label>
            <div className="admin__password-field">
              <input
                id="admin-password"
                className="admin__input admin__input--password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={passwordInput}
                onChange={(event) => setPasswordInput(event.target.value)}
                placeholder="ADMIN_PASSWORD"
                disabled={loggingIn}
              />
              <button
                type="button"
                className="admin__password-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                disabled={loggingIn}
              >
                {showPassword ? 'Hide' : 'View'}
              </button>
            </div>
            {authError && <p className="admin__error">{authError}</p>}
            <button
              className="admin__btn admin__btn--primary"
              type="submit"
              disabled={loggingIn}
            >
              {loggingIn ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  const browseRows: BrowseRow[] = [
    ...prefixes
      .filter((folderPrefix) => {
        const id = albumIdFromFolderPrefix(folderPrefix)
        return id !== '.haven'
      })
      .map((folderPrefix) => ({
        kind: 'folder' as const,
        prefix: folderPrefix,
        name: folderNameFromPrefix(folderPrefix, listPrefix),
      })),
    ...objects
      .filter((object) => !object.key.replace(/^\/+/, '').startsWith('.haven/'))
      .map((object) => ({
        kind: 'file' as const,
        object,
      })),
  ]
  const currentAlbumId = listPrefix
    ? albumIdFromFolderPrefix(listPrefix)
    : ''
  const currentAlbumFeatured = Boolean(
    currentAlbumId && galleryMeta.featuredAlbumIds.includes(currentAlbumId),
  )
  const currentAlbumThumbnailKey = currentAlbumId
    ? galleryMeta.albumThumbnails[currentAlbumId] || null
    : null
  const crumbSegments = breadcrumbSegments(listPrefix)
  const objectsTotalPages = Math.max(
    1,
    Math.ceil(browseRows.length / OBJECTS_PAGE_SIZE),
  )
  const objectsSafePage = Math.min(objectsPage, objectsTotalPages - 1)
  const objectsPageStart =
    browseRows.length === 0 ? 0 : objectsSafePage * OBJECTS_PAGE_SIZE
  const objectsPageEnd = Math.min(
    objectsPageStart + OBJECTS_PAGE_SIZE,
    browseRows.length,
  )
  const pageRows = browseRows.slice(objectsPageStart, objectsPageEnd)
  const objectsPageIndexes = visiblePageIndexes(
    objectsSafePage,
    objectsTotalPages,
  )
  const previewMedia = previewableObjects()
  const previewIndex = preview
    ? previewMedia.findIndex((object) => object.key === preview.key)
    : -1
  const previewCanPrev = previewIndex > 0
  const previewCanNext =
    previewIndex >= 0 && previewIndex < previewMedia.length - 1

  return (
    <div className="admin">
      <div className="app__atmosphere" aria-hidden="true" />
      <div className="admin__shell">
        <header className="admin__top">
          <div className="admin__top-copy">
            <p className="admin__eyebrow">Haven · Admin</p>
            <h1 className="admin__title">Media library</h1>
            <p className="admin__lede">
              Browse the <code>{health?.bucket || 'haven'}</code> bucket — upload
              media or delete from the list.
            </p>
          </div>
          <div className="admin__top-actions">
            <button
              ref={uploadTriggerRef}
              type="button"
              className="admin__btn admin__btn--primary"
              onClick={openUploadModal}
              disabled={Boolean(health && !health.r2Configured)}
            >
              Upload media
            </button>
            <a className="admin__link" href="/">
              ← Albums
            </a>
            <button
              type="button"
              className="admin__btn admin__btn--ghost"
              onClick={onLogout}
            >
              Sign out
            </button>
          </div>
        </header>

        {health && !health.r2Configured && (
          <div className="admin__banner" role="status">
            <strong>Configure credentials to upload.</strong>
            <p>
              Missing: {health.missing.join(', ')}. Add them to{' '}
              <code>.env</code> and restart the API. See README for creating an
              R2 API token.
            </p>
          </div>
        )}

        {healthError && (
          <div className="admin__banner admin__banner--warn" role="alert">
            {healthError}
          </div>
        )}

        {authError && (
          <div className="admin__banner admin__banner--warn" role="alert">
            {authError}
          </div>
        )}

        <section
          className={
            metaExpanded
              ? 'admin__panel admin__panel--meta is-expanded'
              : 'admin__panel admin__panel--meta'
          }
          aria-labelledby="gallery-meta-heading"
        >
          <div className="admin__panel-head">
            <div className="admin__meta-heading">
              <h2 id="gallery-meta-heading">Public gallery</h2>
              <p className="admin__meta-peek">
                {galleryMeta.featuredAlbumIds.length === 0
                  ? 'No featured albums'
                  : `${galleryMeta.featuredAlbumIds.length} featured`}
                {' · '}
                {galleryMeta.heroImageKey ? 'Hero set' : 'No hero'}
                {currentAlbumId
                  ? currentAlbumThumbnailKey
                    ? ' · Cover set'
                    : ' · No cover'
                  : ''}
              </p>
            </div>
            <button
              type="button"
              className="admin__meta-toggle"
              aria-expanded={metaExpanded}
              aria-controls="gallery-meta-body"
              onClick={() => setMetaExpanded((open) => !open)}
            >
              {metaExpanded ? 'Hide' : 'Show'}
            </button>
          </div>
          <div id="gallery-meta-body" className="admin__meta-body">
            <p className="admin__meta-copy">
              Only featured albums appear on the home page. Set a hero image for
              the public landing background, and an album thumbnail for each
              folder cover. Settings save to <code>{metaKey}</code>.
            </p>
            <div className="admin__meta-summary">
              <p>
                Featured:{' '}
                {galleryMeta.featuredAlbumIds.length === 0
                  ? 'none (home shows empty featured state)'
                  : galleryMeta.featuredAlbumIds.join(', ')}
              </p>
              <p>
                Hero:{' '}
                {galleryMeta.heroImageKey ? (
                  <code>{galleryMeta.heroImageKey}</code>
                ) : (
                  'not set'
                )}
              </p>
              <p>
                Thumbnail
                {currentAlbumId ? ` (${currentAlbumId})` : ''}:{' '}
                {currentAlbumThumbnailKey ? (
                  <code>{currentAlbumThumbnailKey}</code>
                ) : currentAlbumId ? (
                  'not set (uses newest image)'
                ) : (
                  'open an album folder to manage its cover'
                )}
              </p>
            </div>
            <div className="admin__meta-actions">
              {currentAlbumId ? (
                <button
                  type="button"
                  className={
                    currentAlbumFeatured
                      ? 'admin__btn admin__btn--primary admin__btn--compact'
                      : 'admin__btn admin__btn--compact'
                  }
                  disabled={
                    metaSaving ||
                    !metaLoaded ||
                    Boolean(health && !health.r2Configured)
                  }
                  onClick={() => void toggleFeaturedAlbum(currentAlbumId)}
                >
                  {currentAlbumFeatured
                    ? `Unfeature ${currentAlbumId}`
                    : `Feature ${currentAlbumId}`}
                </button>
              ) : null}
              {galleryMeta.heroImageKey ? (
                <button
                  type="button"
                  className="admin__btn admin__btn--ghost admin__btn--compact"
                  disabled={
                    metaSaving ||
                    !metaLoaded ||
                    Boolean(health && !health.r2Configured)
                  }
                  onClick={() => void clearHeroImage()}
                >
                  Clear hero
                </button>
              ) : null}
              {currentAlbumId && currentAlbumThumbnailKey ? (
                <button
                  type="button"
                  className="admin__btn admin__btn--ghost admin__btn--compact"
                  disabled={
                    metaSaving ||
                    !metaLoaded ||
                    Boolean(health && !health.r2Configured)
                  }
                  onClick={() => void clearAlbumThumbnail(currentAlbumId)}
                >
                  Clear album thumbnail
                </button>
              ) : null}
            </div>
            {metaError ? (
              <p className="admin__error" role="alert">
                {metaError}
              </p>
            ) : null}
          </div>
        </section>

        <section
          className="admin__panel admin__panel--objects"
          aria-labelledby="objects-heading"
        >
          <div className="admin__panel-head">
            <h2 id="objects-heading">Bucket objects</h2>
            <div className="admin__list-controls">
              <button
                type="button"
                className="admin__btn"
                onClick={() => void refreshObjects()}
                disabled={listing || Boolean(health && !health.r2Configured)}
              >
                {listing ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>

          <nav className="admin__breadcrumbs" aria-label="Bucket path">
            <button
              type="button"
              className="admin__crumb"
              onClick={() => enterFolder('')}
              disabled={!listPrefix || listing}
              aria-current={!listPrefix ? 'location' : undefined}
            >
              Root
            </button>
            {crumbSegments.map((segment) => (
              <span key={segment.prefix} className="admin__crumb-group">
                <span className="admin__crumb-sep" aria-hidden="true">
                  /
                </span>
                <button
                  type="button"
                  className="admin__crumb"
                  onClick={() => enterFolder(segment.prefix)}
                  disabled={listing || segment.prefix === listPrefix}
                  aria-current={
                    segment.prefix === listPrefix ? 'location' : undefined
                  }
                >
                  {segment.label}
                </button>
              </span>
            ))}
            {listPrefix ? (
              <button
                type="button"
                className="admin__btn admin__btn--compact admin__btn--up"
                onClick={goToParentFolder}
                disabled={listing}
              >
                Up
              </button>
            ) : null}
          </nav>

          {listError && (
            <div className="admin__banner admin__banner--warn" role="alert">
              {listError}
            </div>
          )}

          {deleteError && (
            <div className="admin__banner admin__banner--warn" role="alert">
              {deleteError}
            </div>
          )}

          {listing ? (
            <div
              className="admin__listing-status"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <span className="admin__spinner" aria-hidden="true" />
              <p>
                {listPrefix
                  ? 'Loading album…'
                  : 'Loading bucket…'}
              </p>
            </div>
          ) : browseRows.length === 0 && !listError ? (
            <p className="admin__empty">
              {listPrefix
                ? 'This folder is empty.'
                : 'No folders or objects at the root yet.'}
            </p>
          ) : (
            <div className="admin__table-wrap">
              <table className="admin__table">
                <thead>
                  <tr>
                    <th scope="col" className="admin__th-preview">
                      Preview
                    </th>
                    <th scope="col" className="admin__th-key">
                      Name
                    </th>
                    <th scope="col" className="admin__th-size">
                      Size
                    </th>
                    <th scope="col" className="admin__th-modified">
                      Modified
                    </th>
                    <th scope="col" className="admin__th-actions">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => {
                    if (row.kind === 'folder') {
                      const folderAlbumId = albumIdFromFolderPrefix(row.prefix)
                      const folderFeatured =
                        galleryMeta.featuredAlbumIds.includes(folderAlbumId)
                      const folderHasThumbnail = Boolean(
                        galleryMeta.albumThumbnails[folderAlbumId],
                      )
                      const folderCoverUrl = folderPreviewUrl(
                        row.prefix,
                        folderAlbumId,
                        galleryMeta,
                        prefixCovers,
                        health?.publicUrlBase,
                      )
                      return (
                        <tr key={`folder:${row.prefix}`} className="admin__row--folder">
                          <td className="admin__td-preview">
                            <button
                              type="button"
                              className="admin__thumb-btn"
                              onClick={() => enterFolder(row.prefix)}
                              aria-label={`Open folder ${row.name}`}
                            >
                              {folderCoverUrl ? (
                                <img
                                  className="admin__thumb"
                                  src={folderCoverUrl}
                                  alt=""
                                  loading="lazy"
                                />
                              ) : (
                                <span className="admin__thumb admin__thumb--folder">
                                  Folder
                                </span>
                              )}
                            </button>
                          </td>
                          <td className="admin__td-key">
                            <button
                              type="button"
                              className="admin__folder-link"
                              onClick={() => enterFolder(row.prefix)}
                              title={row.prefix}
                            >
                              {row.name}/
                            </button>
                            {folderFeatured ? (
                              <span className="admin__badge admin__badge--featured">
                                Featured
                              </span>
                            ) : null}
                            {folderHasThumbnail ? (
                              <span className="admin__badge admin__badge--thumb">
                                Cover
                              </span>
                            ) : null}
                          </td>
                          <td className="admin__td-size" data-label="Size">
                            —
                          </td>
                          <td className="admin__td-modified" data-label="Modified">
                            —
                          </td>
                          <td className="admin__table-actions">
                            <div className="admin__table-actions-inner">
                              <button
                                type="button"
                                className="admin__btn admin__btn--compact"
                                onClick={() => enterFolder(row.prefix)}
                              >
                                Open
                              </button>
                              <button
                                type="button"
                                className={
                                  folderFeatured
                                    ? 'admin__btn admin__btn--primary admin__btn--compact'
                                    : 'admin__btn admin__btn--compact'
                                }
                                disabled={
                                  metaSaving ||
                                  !metaLoaded ||
                                  Boolean(health && !health.r2Configured)
                                }
                                onClick={() =>
                                  void toggleFeaturedAlbum(folderAlbumId)
                                }
                                title={
                                  folderFeatured
                                    ? `Remove ${folderAlbumId} from featured`
                                    : `Show ${folderAlbumId} on the public home page`
                                }
                              >
                                {folderFeatured ? 'Unfeature' : 'Feature'}
                              </button>
                              <button
                                type="button"
                                className="admin__btn admin__btn--danger admin__btn--icon"
                                onClick={(event) =>
                                  openDeleteModal(
                                    {
                                      kind: 'folder',
                                      prefix: row.prefix,
                                      name: row.name,
                                    },
                                    event.currentTarget,
                                  )
                                }
                                disabled={
                                  Boolean(deletingKey) ||
                                  Boolean(health && !health.r2Configured)
                                }
                                aria-label={
                                  deletingKey === row.prefix
                                    ? `Deleting folder ${row.name}`
                                    : `Delete folder ${row.name}`
                                }
                                aria-busy={deletingKey === row.prefix}
                                title={
                                  deletingKey === row.prefix
                                    ? 'Deleting…'
                                    : 'Delete folder'
                                }
                              >
                                <svg
                                  className="admin__btn-icon"
                                  viewBox="0 0 24 24"
                                  width="18"
                                  height="18"
                                  aria-hidden="true"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M3 6h18" />
                                  <path d="M8 6V4h8v2" />
                                  <path d="M19 6l-1 14H6L5 6" />
                                  <path d="M10 11v6M14 11v6" />
                                </svg>
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    }

                    const object = row.object
                    const kind = mediaKindForKey(object.key)
                    const url = previewUrlForObject(
                      object,
                      health?.publicUrlBase,
                    )
                    const displayName =
                      object.key.slice(listPrefix.length) || object.key
                    const isHero = galleryMeta.heroImageKey === object.key
                    const objectAlbumId = albumPrefixForKey(object.key)
                    const isAlbumThumbnail =
                      galleryMeta.albumThumbnails[objectAlbumId] === object.key
                    return (
                      <tr key={object.key}>
                        <td className="admin__td-preview">
                          {kind === 'image' ? (
                            <button
                              type="button"
                              className="admin__thumb-btn"
                              onClick={(event) =>
                                openPreview(object, event.currentTarget)
                              }
                              aria-label={`View ${object.key}`}
                            >
                              <img
                                className="admin__thumb"
                                src={url}
                                alt=""
                                loading="lazy"
                              />
                            </button>
                          ) : kind === 'video' ? (
                            <button
                              type="button"
                              className="admin__thumb-btn admin__thumb-btn--video"
                              onClick={(event) =>
                                openPreview(object, event.currentTarget)
                              }
                              aria-label={`View ${object.key}`}
                            >
                              <span className="admin__thumb admin__thumb--video">
                                <video
                                  className="admin__thumb-video"
                                  src={`${url}#t=0.1`}
                                  muted
                                  playsInline
                                  preload="metadata"
                                  aria-hidden="true"
                                />
                                <span className="admin__thumb-play" aria-hidden="true">
                                  ▶
                                </span>
                                <span className="admin__thumb-label">Video</span>
                              </span>
                            </button>
                          ) : (
                            <span className="admin__thumb admin__thumb--file">
                              File
                            </span>
                          )}
                        </td>
                        <td className="admin__td-key">
                          <code title={object.key}>{displayName}</code>
                          {isHero ? (
                            <span className="admin__badge admin__badge--hero">
                              Hero
                            </span>
                          ) : null}
                          {isAlbumThumbnail ? (
                            <span className="admin__badge admin__badge--thumb">
                              Cover
                            </span>
                          ) : null}
                        </td>
                        <td
                          className="admin__td-size"
                          data-label="Size"
                        >
                          {formatBytes(object.size)}
                        </td>
                        <td
                          className="admin__td-modified"
                          data-label="Modified"
                        >
                          {object.lastModified
                            ? new Date(object.lastModified).toLocaleString()
                            : '—'}
                        </td>
                        <td className="admin__table-actions">
                          <div className="admin__table-actions-inner">
                            {kind && (
                              <button
                                type="button"
                                className="admin__btn admin__btn--icon"
                                onClick={(event) =>
                                  openPreview(object, event.currentTarget)
                                }
                                aria-label={`View ${object.key}`}
                                title="View"
                              >
                                <svg
                                  className="admin__btn-icon"
                                  viewBox="0 0 24 24"
                                  width="18"
                                  height="18"
                                  aria-hidden="true"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                              </button>
                            )}
                            {kind === 'image' ? (
                              <button
                                type="button"
                                className={
                                  isHero
                                    ? 'admin__btn admin__btn--primary admin__btn--icon'
                                    : 'admin__btn admin__btn--icon'
                                }
                                disabled={
                                  metaSaving ||
                                  !metaLoaded ||
                                  Boolean(health && !health.r2Configured) ||
                                  isHero
                                }
                                onClick={() => void setHeroImage(object.key)}
                                aria-label={
                                  isHero ? 'Current hero' : 'Set as hero'
                                }
                                title={
                                  isHero ? 'Current hero' : 'Set as hero'
                                }
                              >
                                <svg
                                  className="admin__btn-icon"
                                  viewBox="0 0 24 24"
                                  width="18"
                                  height="18"
                                  aria-hidden="true"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                                </svg>
                              </button>
                            ) : null}
                            {kind === 'image' ? (
                              <button
                                type="button"
                                className={
                                  isAlbumThumbnail
                                    ? 'admin__btn admin__btn--primary admin__btn--icon'
                                    : 'admin__btn admin__btn--icon'
                                }
                                disabled={
                                  metaSaving ||
                                  !metaLoaded ||
                                  Boolean(health && !health.r2Configured) ||
                                  isAlbumThumbnail
                                }
                                onClick={() =>
                                  void setAlbumThumbnail(object.key)
                                }
                                aria-label={
                                  isAlbumThumbnail
                                    ? 'Current album thumbnail'
                                    : 'Set as album thumbnail'
                                }
                                title={
                                  isAlbumThumbnail
                                    ? 'Current album thumbnail'
                                    : 'Set as album thumbnail'
                                }
                              >
                                <svg
                                  className="admin__btn-icon"
                                  viewBox="0 0 24 24"
                                  width="18"
                                  height="18"
                                  aria-hidden="true"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <rect
                                    x="3"
                                    y="3"
                                    width="18"
                                    height="18"
                                    rx="2"
                                    ry="2"
                                  />
                                  <circle cx="8.5" cy="8.5" r="1.5" />
                                  <path d="M21 15l-5-5L5 21" />
                                </svg>
                              </button>
                            ) : null}
                            <a
                              className="admin__btn admin__btn--icon"
                              href={downloadUrlForKey(object.key)}
                              download={downloadFilenameForKey(object.key)}
                              aria-label={`Download ${object.key}`}
                              title="Download"
                            >
                              <svg
                                className="admin__btn-icon"
                                viewBox="0 0 24 24"
                                width="18"
                                height="18"
                                aria-hidden="true"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M12 3v12" />
                                <path d="M7 10l5 5 5-5" />
                                <path d="M5 21h14" />
                              </svg>
                            </a>
                            <button
                              type="button"
                              className="admin__btn admin__btn--danger admin__btn--icon"
                              onClick={(event) =>
                                openDeleteModal(
                                  { kind: 'object', key: object.key },
                                  event.currentTarget,
                                )
                              }
                              disabled={
                                Boolean(deletingKey) ||
                                Boolean(health && !health.r2Configured)
                              }
                              aria-label={
                                deletingKey === object.key
                                  ? `Deleting ${object.key}`
                                  : `Delete ${object.key}`
                              }
                              aria-busy={deletingKey === object.key}
                              title={
                                deletingKey === object.key
                                  ? 'Deleting…'
                                  : 'Delete'
                              }
                            >
                              <svg
                                className="admin__btn-icon"
                                viewBox="0 0 24 24"
                                width="18"
                                height="18"
                                aria-hidden="true"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M3 6h18" />
                                <path d="M8 6V4h8v2" />
                                <path d="M19 6l-1 14H6L5 6" />
                                <path d="M10 11v6M14 11v6" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!listing && browseRows.length > 0 && (
            <div
              className="admin__pagination"
              role="navigation"
              aria-label="Bucket objects pagination"
            >
              <p className="admin__pagination-status">
                {objectsPageStart + 1}–{objectsPageEnd} of {browseRows.length}
                <span className="admin__pagination-page">
                  {' '}
                  · Page {objectsSafePage + 1} of {objectsTotalPages}
                </span>
              </p>
              <div className="admin__pagination-actions">
                <button
                  type="button"
                  className="admin__btn admin__btn--compact"
                  onClick={() =>
                    setObjectsPage((page) => Math.max(0, page - 1))
                  }
                  disabled={objectsSafePage <= 0}
                >
                  Previous
                </button>
                <div
                  className="admin__pagination-pages"
                  role="group"
                  aria-label="Page numbers"
                >
                  {objectsPageIndexes.map((item, index) => {
                    if (item === 'gap') {
                      return (
                        <span
                          key={`gap-${index}`}
                          className="admin__pagination-gap"
                          aria-hidden="true"
                        >
                          …
                        </span>
                      )
                    }
                    const isCurrent = item === objectsSafePage
                    return (
                      <button
                        key={item}
                        type="button"
                        className={
                          isCurrent
                            ? 'admin__btn admin__btn--compact admin__pagination-num admin__pagination-num--current'
                            : 'admin__btn admin__btn--compact admin__pagination-num'
                        }
                        aria-label={`Page ${item + 1}`}
                        aria-current={isCurrent ? 'page' : undefined}
                        onClick={() => setObjectsPage(item)}
                      >
                        {item + 1}
                      </button>
                    )
                  })}
                </div>
                <button
                  type="button"
                  className="admin__btn admin__btn--compact"
                  onClick={() =>
                    setObjectsPage((page) =>
                      Math.min(objectsTotalPages - 1, page + 1),
                    )
                  }
                  disabled={objectsSafePage >= objectsTotalPages - 1}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {preview && (
        <div
          className="admin__modal-backdrop admin__modal-backdrop--preview"
          onClick={(event) => {
            if (event.target === event.currentTarget) closePreview()
          }}
          role="presentation"
        >
          <div
            ref={previewDialogRef}
            className="admin__modal admin__modal--preview"
            role="dialog"
            aria-modal="true"
            aria-labelledby="preview-dialog-title"
          >
            <div className="admin__modal-head">
              <div>
                <p className="admin__eyebrow">
                  {preview.kind === 'video' ? 'Video' : 'Image'}
                  {previewIndex >= 0 && previewMedia.length > 0
                    ? ` · ${previewIndex + 1} / ${previewMedia.length}`
                    : null}
                </p>
                <h2 id="preview-dialog-title" className="admin__modal-title">
                  {preview.label}
                </h2>
                <p className="admin__modal-copy">
                  <code>{preview.key}</code>
                </p>
              </div>
              <button
                ref={previewCloseRef}
                type="button"
                className="admin__btn admin__btn--ghost admin__modal-close"
                onClick={closePreview}
                aria-label="Close preview"
              >
                Close
              </button>
            </div>
            <div
              className={[
                'admin__preview-stage',
                preview.kind === 'image' ? 'admin__preview-stage--zoomable' : '',
                preview.kind === 'image' && previewZoom.isZoomed
                  ? 'admin__preview-stage--zoomed'
                  : '',
              ]
                .filter(Boolean)
                .join(' ')}
              {...(preview.kind === 'image' ? previewZoom.stageHandlers : {})}
            >
              {previewMedia.length > 1 ? (
                <button
                  type="button"
                  className="admin__preview-nav admin__preview-nav--prev"
                  onClick={() => navigatePreview(-1)}
                  disabled={!previewCanPrev || previewZoom.isZoomed}
                  aria-label="Previous media"
                >
                  ‹
                </button>
              ) : null}
              {preview.kind === 'video' ? (
                <video
                  key={preview.key}
                  className="admin__preview-media"
                  src={preview.url}
                  controls
                  playsInline
                  preload="metadata"
                  autoPlay
                >
                  Your browser does not support video playback.
                </video>
              ) : (
                <img
                  key={preview.key}
                  className="admin__preview-media admin__preview-media--zoomable"
                  src={preview.url}
                  alt={preview.label}
                  style={previewZoom.mediaStyle}
                  draggable={false}
                />
              )}
              {preview.kind === 'image' ? (
                <ImageZoomToolbar
                  scale={previewZoom.scale}
                  canZoomIn={previewZoom.canZoomIn}
                  canZoomOut={previewZoom.canZoomOut}
                  onZoomIn={previewZoom.zoomIn}
                  onZoomOut={previewZoom.zoomOut}
                  onReset={previewZoom.resetZoom}
                  className="admin__preview-zoom"
                  buttonClassName="admin__btn admin__btn--icon admin__preview-zoom-btn"
                />
              ) : null}
              {previewMedia.length > 1 ? (
                <button
                  type="button"
                  className="admin__preview-nav admin__preview-nav--next"
                  onClick={() => navigatePreview(1)}
                  disabled={!previewCanNext || previewZoom.isZoomed}
                  aria-label="Next media"
                >
                  ›
                </button>
              ) : null}
            </div>
            {previewMedia.length > 1 ? (
              <div className="admin__preview-mobile-nav">
                <button
                  type="button"
                  className="admin__btn admin__preview-mobile-nav-btn"
                  onClick={() => navigatePreview(-1)}
                  disabled={!previewCanPrev || previewZoom.isZoomed}
                  aria-label="Previous media"
                >
                  ‹ Prev
                </button>
                <button
                  type="button"
                  className="admin__btn admin__preview-mobile-nav-btn"
                  onClick={() => navigatePreview(1)}
                  disabled={!previewCanNext || previewZoom.isZoomed}
                  aria-label="Next media"
                >
                  Next ›
                </button>
              </div>
            ) : null}
            <div className="admin__modal-footer admin__modal-footer--preview">
              {preview.kind === 'image' ? (
                <button
                  type="button"
                  className={
                    galleryMeta.heroImageKey === preview.key
                      ? 'admin__btn admin__btn--primary admin__btn--icon'
                      : 'admin__btn admin__btn--icon'
                  }
                  disabled={
                    metaSaving ||
                    !metaLoaded ||
                    Boolean(health && !health.r2Configured) ||
                    galleryMeta.heroImageKey === preview.key
                  }
                  onClick={() => void setHeroImage(preview.key)}
                  aria-label={
                    galleryMeta.heroImageKey === preview.key
                      ? 'Current hero'
                      : 'Set as hero'
                  }
                  title={
                    galleryMeta.heroImageKey === preview.key
                      ? 'Current hero'
                      : 'Set as hero'
                  }
                >
                  <svg
                    className="admin__btn-icon"
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                  </svg>
                </button>
              ) : null}
              {preview.kind === 'image' ? (
                <button
                  type="button"
                  className={
                    galleryMeta.albumThumbnails[
                      albumPrefixForKey(preview.key)
                    ] === preview.key
                      ? 'admin__btn admin__btn--primary admin__btn--icon'
                      : 'admin__btn admin__btn--icon'
                  }
                  disabled={
                    metaSaving ||
                    !metaLoaded ||
                    Boolean(health && !health.r2Configured) ||
                    galleryMeta.albumThumbnails[
                      albumPrefixForKey(preview.key)
                    ] === preview.key
                  }
                  onClick={() => void setAlbumThumbnail(preview.key)}
                  aria-label={
                    galleryMeta.albumThumbnails[
                      albumPrefixForKey(preview.key)
                    ] === preview.key
                      ? 'Current album thumbnail'
                      : 'Set as album thumbnail'
                  }
                  title={
                    galleryMeta.albumThumbnails[
                      albumPrefixForKey(preview.key)
                    ] === preview.key
                      ? 'Current album thumbnail'
                      : 'Set as album thumbnail'
                  }
                >
                  <svg
                    className="admin__btn-icon"
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect
                      x="3"
                      y="3"
                      width="18"
                      height="18"
                      rx="2"
                      ry="2"
                    />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <path d="M21 15l-5-5L5 21" />
                  </svg>
                </button>
              ) : null}
              <a
                className="admin__btn admin__btn--icon"
                href={preview.url}
                target="_blank"
                rel="noreferrer"
                aria-label="Open in new tab"
                title="Open in new tab"
              >
                <svg
                  className="admin__btn-icon"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
              </a>
              <a
                className="admin__btn admin__btn--icon"
                href={downloadUrlForKey(preview.key)}
                download={downloadFilenameForKey(preview.key)}
                aria-label={`Download ${preview.label}`}
                title="Download"
              >
                <svg
                  className="admin__btn-icon"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3v12" />
                  <path d="M7 10l5 5 5-5" />
                  <path d="M5 21h14" />
                </svg>
              </a>
              <button
                type="button"
                className="admin__btn admin__btn--danger admin__btn--icon"
                onClick={(event) =>
                  openDeleteModal(
                    { kind: 'object', key: preview.key },
                    event.currentTarget,
                  )
                }
                disabled={
                  Boolean(deletingKey) ||
                  Boolean(health && !health.r2Configured)
                }
                aria-label={
                  deletingKey === preview.key
                    ? `Deleting ${preview.label}`
                    : `Delete ${preview.label}`
                }
                aria-busy={deletingKey === preview.key}
                title={
                  deletingKey === preview.key ? 'Deleting…' : 'Delete'
                }
              >
                <svg
                  className="admin__btn-icon"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6l-1 14H6L5 6" />
                  <path d="M10 11v6M14 11v6" />
                </svg>
              </button>
              <button
                type="button"
                className="admin__btn admin__btn--primary admin__btn--icon"
                onClick={closePreview}
                aria-label="Done"
                title="Done"
              >
                <svg
                  className="admin__btn-icon"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="admin__modal-backdrop admin__modal-backdrop--confirm"
          onClick={onDeleteBackdropClick}
          role="presentation"
        >
          <div
            ref={deleteDialogRef}
            className="admin__modal admin__modal--confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
            aria-describedby="delete-dialog-desc"
            onKeyDown={onDeleteDialogKeyDown}
          >
            <div className="admin__modal-head">
              <div>
                <p className="admin__eyebrow">
                  {deleteTarget.kind === 'folder'
                    ? 'Delete folder'
                    : 'Delete object'}
                </p>
                <h2 id="delete-dialog-title" className="admin__modal-title">
                  Confirm delete
                </h2>
                <p id="delete-dialog-desc" className="admin__modal-copy">
                  {deleteTarget.kind === 'folder' ? (
                    <>
                      Delete folder <code>{deleteTarget.name}/</code> (
                      <code>{deleteTarget.prefix}</code>) from the bucket? All
                      objects under this prefix will be removed. This cannot be
                      undone.
                    </>
                  ) : (
                    <>
                      Delete <code>{deleteTarget.key}</code> from the bucket?
                      This cannot be undone.
                    </>
                  )}
                </p>
              </div>
            </div>
            {deleteError && (
              <p className="admin__error" role="alert">
                {deleteError}
              </p>
            )}
            <div className="admin__modal-footer">
              <button
                ref={deleteCancelRef}
                type="button"
                className="admin__btn admin__btn--ghost"
                onClick={closeDeleteModal}
                disabled={Boolean(deletingKey)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="admin__btn admin__btn--danger"
                onClick={() => void confirmDeleteObject()}
                disabled={Boolean(deletingKey)}
                aria-busy={Boolean(deletingKey)}
              >
                {deletingKey ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {uploadOpen && (
        <div
          className="admin__modal-backdrop"
          onClick={onBackdropClick}
          role="presentation"
        >
          <div
            ref={dialogRef}
            className="admin__modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-dialog-title"
            onKeyDown={onDialogKeyDown}
          >
            <div className="admin__modal-head">
              <div>
                <p className="admin__eyebrow">Upload</p>
                <h2 id="upload-dialog-title" className="admin__modal-title">
                  Upload media
                </h2>
                <p className="admin__modal-copy">
                  Take a photo or pick from your library. Files go under the key
                  prefix below.
                </p>
                <p className="admin__modal-copy admin__modal-copy--desktop">
                  On desktop you can also drag and drop, or choose a folder —
                  relative paths become object keys.
                </p>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                className="admin__btn admin__btn--ghost admin__modal-close"
                onClick={closeUploadModal}
                disabled={uploading}
                aria-label="Close upload dialog"
              >
                Close
              </button>
            </div>

            <div className="admin__modal-body">
              {uploadComplete && (
                <div className="admin__banner" role="status">
                  <strong>Upload complete.</strong>
                  <p>All selected files were uploaded. The object list was refreshed.</p>
                </div>
              )}

              <label className="admin__field">
                <span>Key prefix / album folder</span>
                <input
                  className="admin__input"
                  value={prefix}
                  onChange={(event) => setPrefix(event.target.value)}
                  placeholder="e.g. albums/japan-2024"
                  disabled={uploading}
                />
              </label>

              <div
                className={`admin__drop${dragging ? ' is-dragging' : ''}`}
                onDragEnter={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={(event) => {
                  event.preventDefault()
                  setDragging(false)
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragging(false)
                  if (event.dataTransfer.files?.length) {
                    mergeFiles(event.dataTransfer.files)
                  }
                }}
              >
                <p className="admin__drop-title">Drag & drop media here</p>
                <p className="admin__drop-copy">
                  Images and videos only. Folder uploads preserve nested paths.
                </p>
                <div className="admin__drop-actions">
                  <button
                    type="button"
                    className="admin__btn admin__btn--primary"
                    onClick={() => cameraPhotoInputRef.current?.click()}
                    disabled={
                      uploading || Boolean(health && !health.r2Configured)
                    }
                  >
                    Take photo
                  </button>
                  <button
                    type="button"
                    className="admin__btn admin__btn--primary"
                    onClick={() => cameraVideoInputRef.current?.click()}
                    disabled={
                      uploading || Boolean(health && !health.r2Configured)
                    }
                  >
                    Take video
                  </button>
                  <button
                    type="button"
                    className="admin__btn admin__btn--primary"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={
                      uploading || Boolean(health && !health.r2Configured)
                    }
                  >
                    Choose from library
                  </button>
                  <button
                    type="button"
                    className="admin__btn admin__drop-actions--desktop"
                    onClick={() => folderInputRef.current?.click()}
                    disabled={
                      uploading || Boolean(health && !health.r2Configured)
                    }
                  >
                    Choose folder
                  </button>
                </div>
                <input
                  id={cameraPhotoInputId}
                  ref={cameraPhotoInputRef}
                  className="admin__hidden"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(event) => {
                    if (event.target.files) mergeFiles(event.target.files)
                    event.target.value = ''
                  }}
                />
                <input
                  id={cameraVideoInputId}
                  ref={cameraVideoInputRef}
                  className="admin__hidden"
                  type="file"
                  accept="video/*"
                  capture="environment"
                  onChange={(event) => {
                    if (event.target.files) mergeFiles(event.target.files)
                    event.target.value = ''
                  }}
                />
                <input
                  id={fileInputId}
                  ref={fileInputRef}
                  className="admin__hidden"
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  onChange={(event) => {
                    if (event.target.files) mergeFiles(event.target.files)
                    event.target.value = ''
                  }}
                />
                <input
                  id={folderInputId}
                  ref={(node) => {
                    folderInputRef.current = node
                    if (node) {
                      node.setAttribute('webkitdirectory', '')
                      node.setAttribute('directory', '')
                    }
                  }}
                  className="admin__hidden"
                  type="file"
                  multiple
                  onChange={(event) => {
                    if (event.target.files) mergeFiles(event.target.files)
                    event.target.value = ''
                  }}
                />
              </div>

              {uploadError && <p className="admin__error">{uploadError}</p>}

              {items.length > 0 && (
                <div className="admin__queue">
                  <div className="admin__queue-toolbar">
                    <p>
                      {items.length} file{items.length === 1 ? '' : 's'} queued
                    </p>
                    <div className="admin__queue-actions">
                      {!uploading ? (
                        <button
                          type="button"
                          className="admin__btn admin__btn--primary"
                          onClick={() => void startUploads()}
                          disabled={Boolean(health && !health.r2Configured)}
                        >
                          Upload all
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="admin__btn admin__btn--danger"
                          onClick={cancelUploads}
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        className="admin__btn admin__btn--ghost"
                        onClick={clearFinished}
                        disabled={uploading}
                      >
                        Clear finished
                      </button>
                      <button
                        type="button"
                        className="admin__btn admin__btn--ghost"
                        onClick={clearQueue}
                        disabled={uploading}
                      >
                        Clear queue
                      </button>
                    </div>
                  </div>

                  {(uploading ||
                    items.some((item) => item.status !== 'queued')) && (
                    <BatchProgress items={items} active={uploading} />
                  )}

                  <ul className="admin__file-list">
                    {items.map((item) => (
                      <li key={item.id} className="admin__file">
                        <div className="admin__file-meta">
                          <span className="admin__file-name">
                            {item.relativeKey}
                          </span>
                          <span className="admin__file-size">
                            {formatBytes(item.file.size)} ·{' '}
                            {item.file.type || 'unknown'}
                          </span>
                        </div>
                        <div className="admin__file-status">
                          <span
                            className={`admin__pill admin__pill--${item.status}`}
                          >
                            {item.status}
                          </span>
                          {(item.status === 'uploading' ||
                            item.status === 'done') && (
                            <div
                              className="admin__progress"
                              role="progressbar"
                              aria-valuenow={item.progress}
                              aria-valuemin={0}
                              aria-valuemax={100}
                            >
                              <span style={{ width: `${item.progress}%` }} />
                            </div>
                          )}
                          {item.error && (
                            <span className="admin__file-error">
                              {item.error}
                            </span>
                          )}
                          {item.remoteKey && (
                            <span className="admin__file-key">
                              {item.remoteKey}
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
