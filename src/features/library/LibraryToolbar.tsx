import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Check } from "lucide-react";
import type { AppSettings, Density, SortDirection, SortField, ViewMode } from "../../types";
import { LibraryIcon } from "./libraryIcons";

export interface LibraryToolbarProps {
  query: string;
  onQueryChange: (query: string) => void;
  sortField: SortField;
  onSortFieldChange: (sortField: SortField) => void;
  sortDirection: SortDirection;
  onSortDirectionChange: (sortDirection: SortDirection) => void;
  viewMode: ViewMode;
  onViewModeChange: (viewMode: ViewMode) => void;
  density: Density;
  onDensityChange: (density: Density) => void;
  thumbnailSize: number;
  onThumbnailSizeChange: (thumbnailSize: number) => void;
  disabled?: boolean;
  globalLibrary?: boolean;
  browseMode?: AppSettings["libraryBrowseMode"];
  onBrowseModeChange?: (mode: AppSettings["libraryBrowseMode"]) => void;
  browseButtonRef?: RefObject<HTMLButtonElement | null>;
}

const sortLabels: Record<SortField, string> = {
  name: "Name",
  date: "Modified date",
  size: "File size",
  duration: "Duration",
  type: "Type",
};

const densityLabels: Record<Density, string> = {
  compact: "Compact",
  comfortable: "Comfortable",
  large: "Large",
};

function toolbarButtonClass(active = false): string {
  return [
    "inline-flex h-9 items-center justify-center gap-2 rounded-lg border px-2.5 text-sm transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent",
    active
      ? "border-luna-accent/50 bg-luna-accent/15 text-luna-text"
      : "border-luna-border bg-luna-surface text-luna-muted hover:border-luna-accent/50 hover:text-luna-text",
  ].join(" ");
}

function LibraryBrowseMenu({ mode, onChange, disabled, buttonRef }: {
  mode: AppSettings["libraryBrowseMode"];
  onChange: (mode: AppSettings["libraryBrowseMode"]) => void;
  disabled: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    optionsRef.current[mode === "folders" ? 0 : 1]?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [mode, open]);

  return (
    <div ref={rootRef} className="relative shrink-0" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
    }} onKeyDown={(event) => {
      if (!open) return;
      if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape" || event.shiftKey) event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }}>
      <button ref={buttonRef} type="button" className={toolbarButtonClass(open) + " w-9 px-0"}
        aria-label={`Library browsing: ${mode === "folders" ? "Folders" : "All videos"}`} title={`Browse library: ${mode === "folders" ? "Folders" : "All videos"}`}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        disabled={disabled} onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}>
        <LibraryIcon name={mode === "folders" ? "folder" : "video"} size={18} />
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label="Library browsing options"
          className="absolute left-0 top-[calc(100%+0.5rem)] z-40 w-44 rounded-xl border border-luna-border bg-luna-surface p-1.5 shadow-xl"
          onKeyDown={(event) => {
            const index = optionsRef.current.findIndex((option) => option === document.activeElement);
            const next = event.key === "ArrowDown" ? (index + 1) % 2
              : event.key === "ArrowUp" ? (index - 1 + 2) % 2
              : event.key === "Home" ? 0 : event.key === "End" ? 1 : null;
            if (next !== null) {
              event.preventDefault();
              event.stopPropagation();
              optionsRef.current[next]?.focus();
            }
          }}>
          {(["folders", "all"] as const).map((value, index) => (
            <button key={value} ref={(element) => { optionsRef.current[index] = element; }}
              type="button" role="menuitemradio" aria-checked={mode === value} tabIndex={-1}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-luna-text hover:bg-luna-surface-hover focus:bg-luna-surface-hover focus:outline-none"
              onClick={() => {
                setOpen(false);
                buttonRef.current?.focus();
                onChange(value);
              }}>
              <LibraryIcon name={value === "folders" ? "folder" : "video"} size={16} />
              <span className="flex-1">{value === "folders" ? "Folders" : "All videos"}</span>
              {mode === value && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function LibraryToolbar({
  query,
  onQueryChange,
  sortField,
  onSortFieldChange,
  sortDirection,
  onSortDirectionChange,
  viewMode,
  onViewModeChange,
  density,
  onDensityChange,
  thumbnailSize,
  onThumbnailSizeChange,
  disabled = false,
  globalLibrary = false,
  browseMode = "folders",
  onBrowseModeChange,
  browseButtonRef,
}: LibraryToolbarProps) {
  const localBrowseButtonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchLabel = globalLibrary
    ? "Search folders and videos"
    : "Search this folder";

  return (
    <div className='flex shrink-0 flex-wrap items-center gap-2 rounded-2xl border border-luna-border bg-luna-surface p-2.5'>
      {globalLibrary && onBrowseModeChange && (
        <LibraryBrowseMenu mode={browseMode} onChange={onBrowseModeChange} disabled={disabled}
          buttonRef={browseButtonRef ?? localBrowseButtonRef} />
      )}
      <div className='relative min-w-48 flex-1 sm:max-w-md'>
        <LibraryIcon
          name='search'
          size={16}
          className='pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-luna-dim'
        />
        <input
          ref={searchRef}
          aria-label={searchLabel}
          className='h-9 w-full rounded-lg border border-luna-border bg-luna-canvas pl-9 pr-10 [&::-webkit-search-cancel-button]:appearance-none text-sm text-luna-text placeholder:text-luna-dim focus:border-luna-accent focus:outline-none focus:ring-2 focus:ring-luna-accent/30 disabled:cursor-not-allowed disabled:opacity-50'
          disabled={disabled}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          placeholder={searchLabel}
          type='search'
          value={query}
        />
        {query.length > 0 && !disabled ? (
          <button
            aria-label="Clear search"
            title="Clear search"
            className='absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-luna-muted hover:bg-luna-surface-hover hover:text-luna-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent'
            onClick={() => {
              onQueryChange("");
              searchRef.current?.focus();
            }}
            type='button'
          >
            ×
          </button>
        ) : null}
      </div>

      <div className='flex items-center gap-1.5'>
        <label className='sr-only' htmlFor='library-sort-field'>
          Sort by
        </label>
        <select
          aria-label='Sort by'
          className='h-9 rounded-lg border border-luna-border bg-luna-canvas px-2.5 text-sm text-luna-text focus:border-luna-accent focus:outline-none focus:ring-2 focus:ring-luna-accent/30 disabled:cursor-not-allowed disabled:opacity-50'
          disabled={disabled}
          id='library-sort-field'
          onChange={(event) =>
            onSortFieldChange(event.currentTarget.value as SortField)
          }
          value={sortField}
        >
          {Object.entries(sortLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          aria-label={
            "Sort " + (sortDirection === "asc" ? "ascending" : "descending")
          }
          aria-pressed={sortDirection === "desc"}
          className={toolbarButtonClass()}
          disabled={disabled}
          onClick={() =>
            onSortDirectionChange(sortDirection === "asc" ? "desc" : "asc")
          }
          title={
            "Sort " + (sortDirection === "asc" ? "descending" : "ascending")
          }
          type='button'
        >
          <LibraryIcon
            name={sortDirection === "asc" ? "arrow-up" : "arrow-down"}
            size={15}
          />
          <span className='hidden xl:inline'>
            {sortDirection === "asc" ? "Ascending" : "Descending"}
          </span>
        </button>
      </div>

      <div
        aria-label='View mode'
        className='flex items-center rounded-lg border border-luna-border bg-luna-canvas p-0.5'
      >
        <button
          aria-label='Grid view'
          aria-pressed={viewMode === "grid"}
          className={
            toolbarButtonClass(viewMode === "grid") + " h-8 border-0 px-2"
          }
          disabled={disabled}
          onClick={() => onViewModeChange("grid")}
          title='Grid view'
          type='button'
        >
          <LibraryIcon name='grid' size={16} />
        </button>
        <button
          aria-label='List view'
          aria-pressed={viewMode === "list"}
          className={
            toolbarButtonClass(viewMode === "list") + " h-8 border-0 px-2"
          }
          disabled={disabled}
          onClick={() => onViewModeChange("list")}
          title='List view'
          type='button'
        >
          <LibraryIcon name='list' size={16} />
        </button>
      </div>

      <div
        aria-label='Card density'
        className='hidden items-center gap-1 rounded-lg border border-luna-border bg-luna-canvas p-0.5 md:flex'
      >
        {(["compact", "comfortable", "large"] as Density[]).map((option) => (
          <button
            aria-label={densityLabels[option] + " density"}
            aria-pressed={density === option}
            className={
              toolbarButtonClass(density === option) +
              " h-8 border-0 px-2 text-xs"
            }
            disabled={disabled}
            key={option}
            onClick={() => onDensityChange(option)}
            title={densityLabels[option] + " density"}
            type='button'
          >
            {option === "compact" ? "S" : option === "comfortable" ? "M" : "L"}
          </button>
        ))}
      </div>

      <label className='group hidden items-center gap-2 rounded-lg border border-luna-border bg-luna-canvas px-2.5 text-luna-muted lg:flex'>
        <LibraryIcon name='sliders' size={15} />
        <span className='sr-only'>Thumbnail size</span>
        <input
          aria-label='Thumbnail size'
          className='h-1.5 w-24 cursor-pointer accent-luna-accent disabled:cursor-not-allowed'
          disabled={disabled}
          max={320}
          min={96}
          onChange={(event) =>
            onThumbnailSizeChange(Number(event.currentTarget.value))
          }
          step={16}
          type='range'
          value={thumbnailSize}
        />
      </label>
    </div>
  );
}
