import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { SearchBar } from './components/SearchBar'
import { TagFilter } from './components/TagFilter'
import { AlbumGrid } from './components/AlbumGrid'
import { AlbumDetail } from './components/AlbumDetail'
import { AdminPanel } from './components/AdminPanel'
import {
  BirthdayIntro,
  clearBirthdayIntroStorage,
} from './components/BirthdayIntro'
import {
  fetchAlbum,
  fetchGalleryCatalog,
  type AlbumSummary,
} from './lib/galleryApi'
import type { Album } from './types'
import './App.css'

function isAdminPath(): boolean {
  return window.location.pathname.replace(/\/+$/, '') === '/admin'
}

function GalleryApp() {
  const [albums, setAlbums] = useState<AlbumSummary[]>([])
  const [heroImageUrl, setHeroImageUrl] = useState<string | null>(null)
  const [featuredConfigured, setFeaturedConfigured] = useState(false)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState('All')
  const [openId, setOpenId] = useState<string | null>(null)
  const [openAlbum, setOpenAlbum] = useState<Album | null>(null)
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'error'>(
    'idle',
  )
  const [detailError, setDetailError] = useState<string | null>(null)
  const [introDone, setIntroDone] = useState(false)
  const stopIntroMusicRef = useRef<((fadeMs?: number) => void) | null>(null)

  const deferredQuery = useDeferredValue(query)
  const showIntro = !openId && !introDone

  const endIntro = () => {
    stopIntroMusicRef.current?.(0)
    setIntroDone(true)
  }

  useEffect(() => {
    clearBirthdayIntroStorage()
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoadState('loading')
    setLoadError(null)

    fetchGalleryCatalog()
      .then((catalog) => {
        if (cancelled) return
        setAlbums(catalog.albums)
        setHeroImageUrl(catalog.heroImageUrl)
        setFeaturedConfigured(catalog.featuredAlbumIds.length > 0)
        setLoadState('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setAlbums([])
        setHeroImageUrl(null)
        setFeaturedConfigured(false)
        setLoadState('error')
        setLoadError(
          error instanceof Error ? error.message : 'Failed to load albums',
        )
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!openId) {
      setOpenAlbum(null)
      setDetailState('idle')
      setDetailError(null)
      return
    }

    let cancelled = false
    setDetailState('loading')
    setDetailError(null)
    setOpenAlbum(null)

    fetchAlbum(openId)
      .then((album) => {
        if (cancelled) return
        setOpenAlbum(album)
        setDetailState('idle')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setOpenAlbum(null)
        setDetailState('error')
        setDetailError(
          error instanceof Error ? error.message : 'Failed to load album',
        )
      })

    return () => {
      cancelled = true
    }
  }, [openId])

  const allTags = useMemo(() => {
    const tags = Array.from(new Set(albums.flatMap((a) => a.tags))).sort()
    return ['All', ...tags] as const
  }, [albums])

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase()
    return albums.filter((album) => {
      const matchesTag = tag === 'All' || album.tags.includes(tag)
      if (!matchesTag) return false
      if (!q) return true
      return (
        album.title.toLowerCase().includes(q) ||
        album.location.toLowerCase().includes(q) ||
        album.date.includes(q) ||
        album.tags.some((t) => t.toLowerCase().includes(q)) ||
        album.description.toLowerCase().includes(q) ||
        album.id.toLowerCase().includes(q)
      )
    })
  }, [albums, deferredQuery, tag])

  const heroCover = heroImageUrl || ''

  if (openId) {
    return (
      <div className="app">
        {detailState === 'loading' ? (
          <div className="catalog-status" role="status">
            <p className="catalog-status__label">Opening album</p>
            <p>Turning the page…</p>
          </div>
        ) : null}
        {detailState === 'error' ? (
          <div className="catalog-status catalog-status--error" role="alert">
            <p className="catalog-status__label">Couldn’t open</p>
            <p>{detailError || 'This album could not be loaded.'}</p>
            <button type="button" className="catalog-status__action" onClick={() => setOpenId(null)}>
              Back to albums
            </button>
          </div>
        ) : null}
        {openAlbum ? (
          <AlbumDetail album={openAlbum} onBack={() => setOpenId(null)} />
        ) : null}
      </div>
    )
  }

  return (
    <div className="app">
      {showIntro ? (
        <BirthdayIntro
          onStopMusicReady={(stop) => {
            stopIntroMusicRef.current = stop
          }}
          onComplete={endIntro}
          onSkip={endIntro}
        />
      ) : null}

      <div
        className={
          showIntro ? 'app__gallery app__gallery--gated' : 'app__gallery'
        }
        aria-hidden={showIntro || undefined}
        inert={showIntro || undefined}
      >
        <div className="app__paper" aria-hidden="true" />

        <header className="hero">
          <div className="hero__letter">
            <p className="hero__brand">
              Haven
              <span className="hero__brand-note">only for us</span>
            </p>
            <h1 className="hero__headline">
              <span className="hero__marks" aria-hidden="true">
                <span className="hero__mark hero__mark--heart">♥</span>
                <span className="hero__mark hero__mark--spark">✦</span>
                <span className="hero__mark hero__mark--bloom">❀</span>
                <span className="hero__mark hero__mark--kiss">♡</span>
                <span className="hero__mark hero__mark--xo">xo</span>
              </span>
              <span className="hero__headline-line">Happy birthday,</span>
              <span className="hero__headline-name">My Chakkara Kutty</span>
            </h1>
            <p className="hero__support">
              A little scrapbook of us — photos, notes, and days worth keeping.
            </p>
            <div className="hero__controls">
              <SearchBar value={query} onChange={setQuery} />
            </div>
          </div>

          <figure className="hero__polaroid">
            <div className="hero__matte">
              {heroCover ? (
                <img src={heroCover} alt="" className="hero__image" />
              ) : (
                <div className="hero__image hero__image--fallback" />
              )}
            </div>
            <figcaption className="hero__caption">for you, always</figcaption>
          </figure>
        </header>

        <main className="catalog">
          <div className="catalog__toolbar">
            <div className="catalog__toolbar-main">
              <div className="catalog__heading-row">
                <h2 className="catalog__heading">Our albums</h2>
                <p className="catalog__count" aria-live="polite">
                  {loadState === 'loading'
                    ? 'Loading…'
                    : `${filtered.length} ${filtered.length === 1 ? 'keepsake' : 'keepsakes'}`}
                </p>
              </div>
              {allTags.length > 1 ? (
                <TagFilter tags={allTags} active={tag} onChange={setTag} />
              ) : null}
            </div>
          </div>

          {loadState === 'loading' ? (
            <div className="catalog-status" role="status">
              <p className="catalog-status__label">Gathering pages</p>
              <p>Finding your albums…</p>
            </div>
          ) : null}

          {loadState === 'error' ? (
            <div className="catalog-status catalog-status--error" role="alert">
              <p className="catalog-status__label">Scrapbook unavailable</p>
              <p>{loadError || 'Could not load albums.'}</p>
              <p className="catalog-status__hint">
                Confirm the API is running and storage credentials are set, then refresh.
              </p>
            </div>
          ) : null}

          {loadState === 'ready' ? (
            <AlbumGrid
              albums={filtered}
              onOpen={setOpenId}
              emptyMessage={
                albums.length === 0
                  ? featuredConfigured
                    ? 'Featured albums are configured, but none of those folders have media yet. Check album ids in Admin or upload into those prefixes.'
                    : 'No featured albums yet. In Admin, open a folder and mark it Featured, then refresh.'
                  : undefined
              }
            />
          ) : null}
        </main>

        <footer className="footer">
          <span>With lots of love for my sweet heart — Naveen</span>
          <a className="footer__admin" href="/admin">
            Admin
          </a>
        </footer>
      </div>
    </div>
  )
}

function App() {
  if (isAdminPath()) {
    return <AdminPanel />
  }
  return <GalleryApp />
}

export default App
