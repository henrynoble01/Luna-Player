# Luna UI primitives

Import primitives from `src/components/ui` rather than reaching into individual implementation files.

## Exports

- `Button`: `variant` is `primary | secondary | ghost | danger`; optional `size` and `loading`; pass button content as children.
- `IconButton`: requires `label` and icon/content children; `label` is also used as the tooltip-ready title unless `title` is supplied.
- `TextInput`, `Select`, `Checkbox`, and `Slider`: native form controls with optional labels, hints, and errors. `Select` also accepts typed `options`.
- `Card`, `Badge`, `ProgressBar`, and `Skeleton`: surface, status, progress, and loading primitives.
- `Dialog`, `ConfirmDialog`, and `Popover`: controlled shells. Dialogs require `open`, `onClose`, `title`, and content; confirmations additionally require `onConfirm`; popovers accept `disabled` for unavailable triggers.
- `EmptyState`, `ErrorState`, and `LoadingState`: responsive async and empty-content states.
- `Icon` and `IconName`: the local `lucide-react` icon convention.
- `cn`: the shared `clsx` + `tailwind-merge` class composition helper.

## Tokens and classes

Use token-backed Tailwind classes such as `bg-luna-canvas`, `bg-luna-surface`, `text-luna-text`, `text-luna-muted`, `border-luna-border`, `bg-luna-accent`, `text-luna-success`, `text-luna-warning`, and `text-luna-danger`.

CSS variables are available for raw CSS and legacy feature classes: `--luna-canvas`, `--luna-bg`, `--luna-surface`, `--luna-surface-raised`, `--luna-surface-hover`, `--luna-hover`, `--luna-border`, `--luna-border-strong`, `--luna-text`, `--luna-muted`, `--luna-dim`, `--luna-subtle`, `--luna-accent`, `--luna-accent-strong`, `--luna-success`, `--luna-warning`, `--luna-danger`, `--luna-error`, `--luna-info`, and `--luna-focus`.

Components use Tailwind utilities and accept `className` for local composition. The explicit `.dark` class selects the dark theme; `.light` selects the light theme; removing both lets the system media query choose.
