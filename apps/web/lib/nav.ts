'use client';
import { createContext, useContext } from 'react';

/** Sidebar state: `collapsed` is the desktop icon rail (remembered), `mobileOpen` the slide-in drawer on small screens. */
export interface NavState {
  collapsed: boolean;
  mobileOpen: boolean;
  toggle: () => void;
  closeMobile: () => void;
}

export const NavCtx = createContext<NavState>({
  collapsed: false,
  mobileOpen: false,
  toggle: () => undefined,
  closeMobile: () => undefined,
});

export const useNav = () => useContext(NavCtx);

export const NAV_STORAGE_KEY = 'nc.sidebar.collapsed';
/** Below this width the sidebar is a drawer instead of a column. Keep in step with globals.css. */
export const NAV_DRAWER_QUERY = '(max-width: 900px)';
