# Agent 02 — Tailwind Design System and Application Shell

## Objective

Build the reusable Luna visual language and shell that feature agents can consume without touching app composition. Replace starter styling with a dark, keyboard-friendly desktop layout inspired by a media library: sidebar, toolbar region, content surface, and responsive empty states.

## Owned paths

- `src/main.tsx`
- `src/index.css`
- `src/components/ui/**`
- `src/components/layout/**`

Do not edit `src/App.tsx`, `src/App.css`, `src/features/**`, `src/services/**`, `src/types/**`, or package manifests. Use the contracts already defined by Agent 01.

## Styling approach

Use Tailwind CSS utility classes through the Vite plugin. Do not create a second CSS framework, Sass files, component-specific global styles, or inline style objects for normal layout. Keep only small CSS rules in `src/index.css` for tokens, scrollbar treatment, focus rings, and native media-surface behavior.

Define Luna tokens with CSS variables so light/dark/system themes can change without rewriting components. The initial dark palette should have:

- an almost-black application background;
- a slightly raised sidebar and card surface;
- muted borders with enough contrast at 100–200% Windows scaling;
- high-contrast primary text and secondary metadata text;
- one recognizable purple/lilac accent for active navigation, progress, and primary actions;
- semantic success, warning, and error colors.

Use the `dark` class as the explicit theme switch and leave system detection to the settings feature. Ensure `index.css` imports Tailwind once and is imported from `main.tsx` before the app renders.

## Component inventory

Create accessible, composable primitives under `src/components/ui/`:

- `Button` with `primary`, `secondary`, `ghost`, and `danger` variants;
- `IconButton` with required accessible labels and tooltip-ready titles;
- `TextInput`, `Select`, `Checkbox`, and `Slider`;
- `Card`, `Badge`, `ProgressBar`, and `Skeleton`;
- `Dialog`, `ConfirmDialog`, and `Popover` shell primitives;
- `EmptyState`, `ErrorState`, and `LoadingState`;
- `Icon` or a small icon export convention backed by `lucide-react`;
- `cn()` helper only if it belongs in the UI directory; otherwise consume the shared utility from Agent 01 without adding another copy.

Every interactive primitive must support keyboard focus, visible `:focus-visible`, disabled state, and an appropriate semantic element. Avoid clickable `div`s. Tooltips must not be the only place an action is named.

## Layout components

Create under `src/components/layout/`:

- `AppShell`: accepts the active route, route-change callback, children, and optional player-mode flag; it must not import feature components.
- `Sidebar`: renders Home, Videos, Folders, History, and Settings navigation using the navigation type from `src/types`.
- `SidebarSection` or `NavItem` for consistent active/hover/keyboard states.
- `TopBar`: title area, optional breadcrumbs slot, search/action slot, and window-safe spacing.
- `ContentFrame`: standard max-width, scroll behavior, and page padding.
- `Breadcrumbs`: renders supplied breadcrumb data and back/up affordances without performing navigation itself.
- `ViewToggle` and `DensitySlider`: controlled components for grid/list and compact/comfortable/large density.
- `PageHeader` and `SectionHeader` for consistent title/action treatment.

Use slots/props rather than imports from `features`. The shell should be usable by Agent 11 with simple placeholder children before any feature is complete.

## Desktop behavior

- Default window layout should remain usable at 800×600 but be optimized for a larger desktop window.
- Sidebar should have a stable width and a collapse mode at narrow widths; do not assume mobile touch navigation.
- Main content must own the scroll region so the sidebar and player controls do not jump while a folder is loading.
- Avoid fixed pixel text sizes that become unreadable at 125%, 150%, or 200% scaling.
- Use `aria-current`, landmarks, focus order, and logical tab sequence.

## Implementation sequence

1. Replace the starter CSS import in `main.tsx` with `index.css`.
2. Define tokens, base typography, focus treatment, scrollbar, and selection styles.
3. Implement UI primitives with no feature-specific assumptions.
4. Implement `AppShell` and layout components with typed props.
5. Add a lightweight preview component or test fixture inside the owned UI directory if visual inspection is useful; do not wire it into `App.tsx`.

## Validation

Use TypeScript checks and the build after Agent 01 has installed dependencies. Verify keyboard focus and theme classes with a temporary local preview or component tests owned by Agent 12. Do not modify test configuration yourself.

## Handoff

Document exported component names, required props, the token names, and any CSS class conventions. Feature agents must be able to import the shell/primitives without reaching into implementation details.

