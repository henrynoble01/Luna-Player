# Luna application shell

Import layout components from `src/components/layout`.

- `AppShell`: requires `activeRoute`, `onRouteChange`, and children; accepts `playerMode` plus top-bar and sidebar slots. It owns the fixed-height shell and the main scroll region and never imports feature components.
- `Sidebar`, `SidebarSection`, and `NavItem`: typed navigation with `aria-current`, collapsed-width behavior, and keyboard-visible focus states.
- `TopBar`: title plus optional `breadcrumbs`, `searchSlot`, `actions`, and narrow-window menu control.
- `ContentFrame`: standard max-width, page padding, and optional full-width/player mode.
- `Breadcrumbs`: accepts `{ name, path }[]`; `onNavigate`, `onBack`, and `onUp` are callbacks only and do not navigate internally; affordances accept `disabled`.
- `ViewToggle`: controlled `value`/`onChange` for `ViewMode`, with optional `disabled`.
- `DensitySlider`: controlled `value`/`onChange` for `Density` (`compact`, `comfortable`, `large`), with optional `disabled`.
- `PageHeader` and `SectionHeader`: consistent title, description, and action slots.

Navigation, `ViewMode`, and `Density` come from the shared `src/types` contract barrel.
