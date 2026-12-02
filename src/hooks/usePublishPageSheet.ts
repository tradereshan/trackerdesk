import { useEffect } from 'react';
import { useGoogleSheets } from '../contexts/GoogleSheetsContext';
import { PageSheetTable, ViewId } from '../types';

/**
 * Publishes data tables from the currently active view ONLY.
 * Inactive views are completely ignored.
 */
export function usePublishPageSheet(pageId: ViewId, tables: PageSheetTable[], enabled = true) {
  const { activePage, publishPageTables } = useGoogleSheets();

  useEffect(() => {
    if (!enabled || activePage !== pageId) return;
    publishPageTables(pageId, tables);
  }, [enabled, activePage, pageId, tables, publishPageTables]);
}
