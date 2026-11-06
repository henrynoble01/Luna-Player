import type { DirectorySnapshot } from "../../types";
import { displayFolderName } from "./libraryFormatters";
import { LibraryIcon } from "./libraryIcons";

export interface LibraryBreadcrumbsProps {
  snapshot: DirectorySnapshot | null;
  onNavigate: (path: string) => void;
  onBack?: () => void;
  onUp?: (path: string) => void;
  disabled?: boolean;
}

function fallbackBreadcrumbs(
  snapshot: DirectorySnapshot,
): Array<{ name: string; path: string }> {
  if (snapshot.breadcrumbs.length > 0) {
    return snapshot.breadcrumbs.map((crumb) => ({
      name: displayFolderName(crumb.name) || crumb.name,
      path: crumb.path,
    }));
  }
  const name = displayFolderName(snapshot.canonicalPath) || "Folder";
  return [{ name, path: snapshot.canonicalPath }];
}

export function LibraryBreadcrumbs({
  snapshot,
  onNavigate,
  onBack,
  onUp,
  disabled = false,
}: LibraryBreadcrumbsProps) {
  if (!snapshot) return null;

  const breadcrumbs = fallbackBreadcrumbs(snapshot);

  return (
    <div className='flex min-w-0 items-center gap-1.5 text-sm text-luna-muted'>
      <button
        aria-label='Go back'
        className='inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-luna-surface-hover hover:text-luna-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent disabled:cursor-not-allowed disabled:opacity-40'
        disabled={disabled || !onBack}
        onClick={onBack}
        title='Go back'
        type='button'
      >
        <LibraryIcon name='arrow-left' size={16} />
      </button>
      <button
        aria-label='Go up one folder'
        className='inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-luna-surface-hover hover:text-luna-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent disabled:cursor-not-allowed disabled:opacity-40'
        disabled={disabled || !snapshot.parentPath || !onUp}
        onClick={() => {
          if (!snapshot.parentPath) return;
          onUp?.(snapshot.parentPath);
        }}
        title='Go up one folder'
        type='button'
      >
        <LibraryIcon name='arrow-up' size={16} />
      </button>

      <nav aria-label='Folder breadcrumbs' className='min-w-0 overflow-hidden'>
        <ol className='flex min-w-0 items-center gap-1'>
          {breadcrumbs.map((breadcrumb, index) => {
            const isCurrent = index === breadcrumbs.length - 1;
            return (
              <li
                className='flex min-w-0 items-center gap-1'
                key={breadcrumb.path}
              >
                {index > 0 ? (
                  <LibraryIcon
                    name='chevron-right'
                    size={14}
                    className='shrink-0 text-luna-dim'
                  />
                ) : null}
                {isCurrent ? (
                  <span
                    aria-current='page'
                    className='truncate font-medium text-luna-text'
                    title={breadcrumb.name}
                  >
                    {breadcrumb.name}
                  </span>
                ) : (
                  <button
                    className='max-w-48 truncate rounded px-1 py-0.5 hover:bg-luna-surface-hover hover:text-luna-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent'
                    disabled={disabled}
                    onClick={() => onNavigate(breadcrumb.path)}
                    title={breadcrumb.name}
                    type='button'
                  >
                    {breadcrumb.name}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}
