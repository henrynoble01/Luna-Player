import type { Density, SortDirection, SortField, ViewMode } from "../../types";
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
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--luna-accent)]",
    active
      ? "border-[var(--luna-accent)]/50 bg-[var(--luna-accent)]/15 text-[var(--luna-text)]"
      : "border-[var(--luna-border)] bg-[var(--luna-surface)] text-[var(--luna-muted)] hover:border-[var(--luna-accent)]/50 hover:text-[var(--luna-text)]",
  ].join(" ");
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
}: LibraryToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--luna-border)] bg-[var(--luna-surface)] p-2.5">
      <label className="relative min-w-[12rem] flex-1 sm:max-w-md">
        <span className="sr-only">Search this folder</span>
        <LibraryIcon
          name="search"
          size={16}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--luna-subtle)]"
        />
        <input
          aria-label="Search this folder"
          className="h-9 w-full rounded-lg border border-[var(--luna-border)] bg-[var(--luna-bg)] pl-9 pr-8 text-sm text-[var(--luna-text)] placeholder:text-[var(--luna-subtle)] focus:border-[var(--luna-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--luna-accent)]/30 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={disabled}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          placeholder="Search this folder"
          type="search"
          value={query}
        />
        {query.length > 0 && !disabled
          ? (
            <button
              aria-label="Clear folder search"
              className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[var(--luna-muted)] hover:bg-[var(--luna-hover)] hover:text-[var(--luna-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--luna-accent)]"
              onClick={() => onQueryChange("")}
              type="button"
            >
              ×
            </button>
          )
          : null}
      </label>

      <div className="flex items-center gap-1.5">
        <label className="sr-only" htmlFor="library-sort-field">
          Sort by
        </label>
        <select
          aria-label="Sort by"
          className="h-9 rounded-lg border border-[var(--luna-border)] bg-[var(--luna-bg)] px-2.5 text-sm text-[var(--luna-text)] focus:border-[var(--luna-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--luna-accent)]/30 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={disabled}
          id="library-sort-field"
          onChange={(event) =>
            onSortFieldChange(event.currentTarget.value as SortField)}
          value={sortField}
        >
          {Object.entries(sortLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          aria-label={"Sort " +
            (sortDirection === "asc" ? "ascending" : "descending")}
          aria-pressed={sortDirection === "desc"}
          className={toolbarButtonClass()}
          disabled={disabled}
          onClick={() =>
            onSortDirectionChange(sortDirection === "asc" ? "desc" : "asc")}
          title={"Sort " +
            (sortDirection === "asc" ? "descending" : "ascending")}
          type="button"
        >
          <LibraryIcon
            name={sortDirection === "asc" ? "arrow-up" : "arrow-down"}
            size={15}
          />
          <span className="hidden xl:inline">
            {sortDirection === "asc" ? "Ascending" : "Descending"}
          </span>
        </button>
      </div>

      <div
        aria-label="View mode"
        className="flex items-center rounded-lg border border-[var(--luna-border)] bg-[var(--luna-bg)] p-0.5"
      >
        <button
          aria-label="Grid view"
          aria-pressed={viewMode === "grid"}
          className={toolbarButtonClass(viewMode === "grid") +
            " h-8 border-0 px-2"}
          disabled={disabled}
          onClick={() => onViewModeChange("grid")}
          title="Grid view"
          type="button"
        >
          <LibraryIcon name="grid" size={16} />
        </button>
        <button
          aria-label="List view"
          aria-pressed={viewMode === "list"}
          className={toolbarButtonClass(viewMode === "list") +
            " h-8 border-0 px-2"}
          disabled={disabled}
          onClick={() => onViewModeChange("list")}
          title="List view"
          type="button"
        >
          <LibraryIcon name="list" size={16} />
        </button>
      </div>

      <div
        aria-label="Card density"
        className="hidden items-center gap-1 rounded-lg border border-[var(--luna-border)] bg-[var(--luna-bg)] p-0.5 md:flex"
      >
        {(["compact", "comfortable", "large"] as Density[]).map((option) => (
          <button
            aria-label={densityLabels[option] + " density"}
            aria-pressed={density === option}
            className={toolbarButtonClass(density === option) +
              " h-8 border-0 px-2 text-xs"}
            disabled={disabled}
            key={option}
            onClick={() => onDensityChange(option)}
            title={densityLabels[option] + " density"}
            type="button"
          >
            {option === "compact" ? "S" : option === "comfortable" ? "M" : "L"}
          </button>
        ))}
      </div>

      <label className="group hidden items-center gap-2 rounded-lg border border-[var(--luna-border)] bg-[var(--luna-bg)] px-2.5 text-[var(--luna-muted)] lg:flex">
        <LibraryIcon name="sliders" size={15} />
        <span className="sr-only">Thumbnail size</span>
        <input
          aria-label="Thumbnail size"
          className="h-1.5 w-24 cursor-pointer accent-[var(--luna-accent)] disabled:cursor-not-allowed"
          disabled={disabled}
          max={320}
          min={96}
          onChange={(event) =>
            onThumbnailSizeChange(Number(event.currentTarget.value))}
          step={16}
          type="range"
          value={thumbnailSize}
        />
      </label>
    </div>
  );
}
