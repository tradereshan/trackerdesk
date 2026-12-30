import { getGoogleAccessToken } from './googleAuth';

export interface DriveScreenshotFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  webViewLink: string;
  parents?: string[];
  matchedKeyword: boolean;
  matchLabel: string;
}

export type DriveScreenshotResult =
  | {
      ok: true;
      files: DriveScreenshotFile[];
      matchedCount: number;
      searchedAt: number;
      searchedFolders: string[];
    }
  | {
      ok: false;
      error: string;
      needsReauth?: boolean;
    };

const MATCH_RE =
  /(alert|alarm|breakout|breakdown|break|signal|chart|screenshot|screen\s*shot|trade|setup|btc|eth|sol|xau|crude|zec|nifty|nse)/i;

function escapeDriveQuery(q: string): string {
  return q.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function searchDriveAlertScreenshots(params?: {
  customQuery?: string;
  matchedOnly?: boolean;
  limit?: number;
}): Promise<DriveScreenshotResult> {
  const token = getGoogleAccessToken();
  if (!token) {
    return {
      ok: false,
      error: 'Connect Google Drive to automatically search for your alert and breakout screenshots.',
      needsReauth: true,
    };
  }

  const limit = Math.max(12, Math.min(60, params?.limit ?? 40));
  const custom = (params?.customQuery || '').trim();

  try {
    // 1) Find any folders related to alerts, breakouts, screenshots, or trading
    const folderQ = encodeURIComponent(
      "mimeType = 'application/vnd.google-apps.folder' and trashed = false and (" +
        "name contains 'alert' or name contains 'Alert' or " +
        "name contains 'breakout' or name contains 'Breakout' or " +
        "name contains 'screenshot' or name contains 'Screenshot' or " +
        "name contains 'trade' or name contains 'Trade' or " +
        "name contains 'signal' or name contains 'Signal'" +
        ')'
    );
    const folderRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${folderQ}&fields=files(id,name)&pageSize=15`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (folderRes.status === 401 || folderRes.status === 403) {
      return {
        ok: false,
        error: 'Google Drive read permission is missing or expired. Reconnect Google to grant Drive access.',
        needsReauth: true,
      };
    }

    const folderJson = folderRes.ok ? await folderRes.json().catch(() => ({})) : {};
    const matchedFolders: { id: string; name: string }[] = Array.isArray(folderJson?.files)
      ? folderJson.files
      : [];
    const folderNameById = new Map<string, string>(matchedFolders.map((f) => [f.id, f.name]));

    // 2) Fetch image files (prefer custom query or recent images across Drive)
    const parts: string[] = ["trashed = false", "mimeType contains 'image/'"];
    if (custom) {
      const safe = escapeDriveQuery(custom);
      parts.push(`name contains '${safe}'`);
    }
    const filesQ = encodeURIComponent(parts.join(' and '));
    const fields = encodeURIComponent(
      'files(id,name,mimeType,size,modifiedTime,webViewLink,parents)'
    );
    const filesRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${filesQ}&orderBy=modifiedTime%20desc&pageSize=${limit}&fields=${fields}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (filesRes.status === 401 || filesRes.status === 403) {
      return {
        ok: false,
        error: 'Google Drive read permission is missing or expired. Reconnect Google to grant Drive access.',
        needsReauth: true,
      };
    }

    if (!filesRes.ok) {
      const errBody = await filesRes.text().catch(() => '');
      return {
        ok: false,
        error: errBody
          ? `Google Drive error (${filesRes.status}): ${errBody.slice(0, 140)}`
          : `Google Drive error (${filesRes.status}).`,
      };
    }

    const filesJson = await filesRes.json().catch(() => ({}));
    const rawFiles: any[] = Array.isArray(filesJson?.files) ? filesJson.files : [];

    // Also pull images directly inside matched alert/breakout folders in case their filenames are generic (e.g. IMG_1234.png)
    const seenIds = new Set<string>(rawFiles.map((f) => f.id));
    if (!custom && matchedFolders.length > 0) {
      const folderClause = matchedFolders
        .slice(0, 8)
        .map((f) => `'${escapeDriveQuery(f.id)}' in parents`)
        .join(' or ');
      const inFolderQ = encodeURIComponent(
        `trashed = false and mimeType contains 'image/' and (${folderClause})`
      );
      const inFolderRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${inFolderQ}&orderBy=modifiedTime%20desc&pageSize=30&fields=${fields}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (inFolderRes.ok) {
        const inFolderJson = await inFolderRes.json().catch(() => ({}));
        const extraFiles: any[] = Array.isArray(inFolderJson?.files) ? inFolderJson.files : [];
        for (const f of extraFiles) {
          if (f?.id && !seenIds.has(f.id)) {
            seenIds.add(f.id);
            rawFiles.unshift(f);
          }
        }
      }
    }

    const normalized: DriveScreenshotFile[] = rawFiles
      .filter((f) => f && f.id && f.name)
      .map((f) => {
        const parentIds: string[] = Array.isArray(f.parents) ? f.parents : [];
        const folderMatch = parentIds.map((pid) => folderNameById.get(pid)).find(Boolean) || '';
        const nameMatch = f.name.match(MATCH_RE);
        const matchedKeyword = Boolean(folderMatch || nameMatch);
        const matchLabel = folderMatch
          ? `Folder: ${folderMatch}`
          : nameMatch
            ? `Match: ${nameMatch[0]}`
            : 'Recent Image';

        return {
          id: String(f.id),
          name: String(f.name),
          mimeType: String(f.mimeType || 'image/png'),
          sizeBytes: Number(f.size) || 0,
          modifiedTime: String(f.modifiedTime || ''),
          webViewLink:
            typeof f.webViewLink === 'string' && f.webViewLink
              ? f.webViewLink
              : `https://drive.google.com/file/d/${encodeURIComponent(String(f.id))}/view`,
          parents: parentIds,
          matchedKeyword,
          matchLabel,
        };
      });

    // Prioritize alert/breakout matches first, then newest modified
    normalized.sort((a, b) => {
      if (a.matchedKeyword !== b.matchedKeyword) return a.matchedKeyword ? -1 : 1;
      return Date.parse(b.modifiedTime || '0') - Date.parse(a.modifiedTime || '0');
    });

    const matchedCount = normalized.filter((f) => f.matchedKeyword).length;
    const files = params?.matchedOnly
      ? normalized.filter((f) => f.matchedKeyword)
      : normalized;

    return {
      ok: true,
      files,
      matchedCount,
      searchedAt: Date.now(),
      searchedFolders: matchedFolders.map((f) => f.name),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Google Drive.',
    };
  }
}

export async function fetchDriveImageObjectUrl(fileId: string): Promise<string | null> {
  const token = getGoogleAccessToken();
  if (!token || !fileId) return null;
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}
