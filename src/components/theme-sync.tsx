'use client';

import { useEffect } from 'react';
import { useTheme } from '@/store/theme';

/** Applies the saved accent color on app boot and whenever it changes. */
export function ThemeSync() {
  const themeId = useTheme((s) => s.themeId);
  const applyTheme = useTheme((s) => s.applyTheme);

  useEffect(() => {
    // Re-apply on mount (covers rehydration from localStorage).
    useTheme.getState().syncToDOM();
  }, []);

  useEffect(() => {
    applyTheme(themeId);
  }, [themeId, applyTheme]);

  return null;
}
