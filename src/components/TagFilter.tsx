interface TagFilterProps {
  tags: readonly string[]
  active: string
  onChange: (tag: string) => void
}

export function TagFilter({ tags, active, onChange }: TagFilterProps) {
  return (
    <div className="tag-filter" role="toolbar" aria-label="Filter by tag">
      {tags.map((tag) => (
        <button
          key={tag}
          type="button"
          className={`tag-filter__chip${active === tag ? ' is-active' : ''}`}
          onClick={() => onChange(tag)}
          aria-pressed={active === tag}
        >
          {tag}
        </button>
      ))}
    </div>
  )
}
