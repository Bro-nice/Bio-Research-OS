import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
] as const;

// Reuse existing Firebase app instance if already initialized
const firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

const provider = new GoogleAuthProvider();
for (const scope of GOOGLE_DRIVE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Strictly in-memory OAuth access token cache (never stored in localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let isSigningIn = false;

export function getGoogleDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearGoogleDriveAccessToken(): void {
  cachedDriveAccessToken = null;
}

export function initGoogleAuth(
  onSignedIn?: (user: User, accessToken: string | null) => void,
  onSignedOut?: () => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      if (cachedDriveAccessToken) {
        onSignedIn?.(user, cachedDriveAccessToken);
      } else if (!isSigningIn) {
        onSignedIn?.(user, null);
      }
    } else {
      cachedDriveAccessToken = null;
      onSignedOut?.();
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in succeeded, but no Drive access token was returned.');
    }
    cachedDriveAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedDriveAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogle(): Promise<void> {
  cachedDriveAccessToken = null;
  await signOut(auth);
}

export interface GoogleDriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
}

export async function listGoogleDriveFiles(
  accessToken: string,
  query?: string
): Promise<GoogleDriveFileItem[]> {
  const filters = ['trashed = false'];
  if (query && query.trim()) {
    const escaped = query.trim().replace(/['\\]/g, '');
    filters.push(`name contains '${escaped}'`);
  }
  const params = new URLSearchParams({
    q: filters.join(' and '),
    pageSize: '25',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('GOOGLE_TOKEN_EXPIRED');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message || `Google Drive request failed (${res.status})`);
  }
  const data = (await res.json()) as { files?: GoogleDriveFileItem[] };
  return data.files ?? [];
}

export async function downloadGoogleDriveFileText(
  accessToken: string,
  file: GoogleDriveFileItem
): Promise<string> {
  const isGoogleSheet = file.mimeType === 'application/vnd.google-apps.spreadsheet';
  const isGoogleDoc = file.mimeType === 'application/vnd.google-apps.document';
  const url = isGoogleSheet
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/csv`
    : isGoogleDoc
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain`
      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('GOOGLE_TOKEN_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`Unable to read "${file.name}" from Google Drive (${res.status}).`);
  }
  return res.text();
}

export async function uploadFileToGoogleDrive(
  accessToken: string,
  payload: { name: string; content: string; mimeType: string; description?: string }
): Promise<GoogleDriveFileItem> {
  const boundary = `bioos_${Date.now().toString(16)}`;
  const metadata = JSON.stringify({
    name: payload.name,
    description: payload.description ?? 'Exported from Bio-Research OS',
    mimeType: payload.mimeType,
  });
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    `Content-Type: ${payload.mimeType}`,
    '',
    payload.content,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (res.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('GOOGLE_TOKEN_EXPIRED');
  }
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody?.error?.message || `Google Drive upload failed (${res.status}).`);
  }
  return (await res.json()) as GoogleDriveFileItem;
}

export async function deleteGoogleDriveFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('GOOGLE_TOKEN_EXPIRED');
  }
  if (!res.ok && res.status !== 204) {
    throw new Error(`Unable to delete file from Google Drive (${res.status}).`);
  }
}
