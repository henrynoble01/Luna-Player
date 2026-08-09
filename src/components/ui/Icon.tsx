import {
  AlertCircle,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Film,
  Folder,
  Grid2X2,
  History,
  Home,
  Info,
  LayoutGrid,
  List,
  Loader2,
  Menu,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { ComponentProps } from "react";

const ICONS = {
  alert: AlertCircle,
  arrowLeft: ArrowLeft,
  arrowUp: ArrowUp,
  check: Check,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  film: Film,
  folder: Folder,
  grid: Grid2X2,
  history: History,
  home: Home,
  info: Info,
  layoutGrid: LayoutGrid,
  list: List,
  loader: Loader2,
  menu: Menu,
  minus: Minus,
  panelLeftClose: PanelLeftClose,
  panelLeftOpen: PanelLeftOpen,
  plus: Plus,
  refresh: RefreshCw,
  search: Search,
  settings: Settings,
  sliders: SlidersHorizontal,
  close: X,
} as const;

export type IconName = keyof typeof ICONS;

export interface IconProps extends Omit<ComponentProps<typeof Home>, "ref"> {
  name: IconName;
}

export function Icon({ name, ...props }: IconProps) {
  const IconComponent = ICONS[name];

  return <IconComponent aria-hidden="true" focusable="false" {...props} />;
}
