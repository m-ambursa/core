'use client';
import { createContext, useContext } from 'react';

/** Sidebar state: `collapsed` is the desktop icon rail (remembered), `mobileOpen` the slide-in drawer on small screens. */
export interface NavState {
  // Desktop icon-only mode.
  collapsed: boolean;
  // Phone drawer open.
  mobileOpen: boolean;
  // Toggle it.
  toggle: () => void;
  // Close the drawer.
  closeMobile: () => void;
}

// Shares the sidebar state with any component.
export const NavCtx = createContext<NavState>({
  collapsed: false,
  mobileOpen: false,
  toggle: () => undefined,
  closeMobile: () => undefined,
});

// useNav: read the sidebar state.
export const useNav = () => useContext(NavCtx);

// Where the choice is saved.
export const NAV_STORAGE_KEY = 'nc.sidebar.collapsed';
/** Below this width the sidebar is a drawer instead of a column. Keep in step with globals.css. */
export const NAV_DRAWER_QUERY = '(max-width: 900px)';
