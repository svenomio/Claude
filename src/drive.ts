import { db } from "./db/db";

const CLIENT_ID = "867827782044-4umg1d106r9r0m6nk6dduqg65s64g2f0.apps.googleusercontent.com";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const ROOT_NAME = "SparCity";
const BACKUP_NAME = "sparcity-backup.json";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

type TokenClient = { requestAccessToken: (options: { prompt: string }) => void };
type Gis = { accounts: { oauth2: { initTokenClient: (config: Record<string, unknown>) => TokenClient } } };

let token: { value: string; expiresAt: number } | null = null;
let rootId: string | null = null;

export function driveConnected(): boolean {
  return !!token && Date.now() < token.expiresAt;
}

function loadGis(): Promise<Gis> {
  const existing = (window as unknown as { google?: Gis }).google;
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve((window as unknown as { google: Gis }).google);
    script.onerror = () => reject(new Error("Google-Anmeldung konnte nicht geladen werden"));
    document.head.appendChild(script);
  });
}

/** Holt ein Zugriffstoken. silent=true verlangt keine Zustimmung (klappt nur, wenn schon erteilt). */
export async function connectDrive(silent = false): Promise<void> {
  const gis = await loadGis();
  return new Promise((resolve, reject) => {
    const client = gis.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: (response: { access_token?: string; expires_in?: number; error?: string }) => {
        if (response.error || !response.access_token) return reject(new Error(response.error ?? "Anmeldung abgebrochen"));
        token = { value: response.access_token, expiresAt: Date.now() + Number(response.expires_in ?? 3600) * 1000 - 60_000 };
        resolve();
      },
      error_callback: (error: { type?: string }) => reject(new Error(error?.type ?? "Anmeldung abgebrochen")),
    });
    client.requestAccessToken({ prompt: silent ? "none" : "" });
  });
}

function authHeader(): Record<string, string> {
  if (!driveConnected()) throw new Error("Google Drive ist nicht verbunden");
  return { Authorization: `Bearer ${token!.value}` };
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${API}${path}`, { ...init, headers: { ...authHeader(), ...(init.headers as Record<string, string> | undefined) } });
  if (!response.ok) throw new Error(`Drive-Fehler ${response.status}`);
  return response;
}

async function findFile(name: string, parent: string, folder: boolean): Promise<string | null> {
  const mime = folder ? " and mimeType='application/vnd.google-apps.folder'" : "";
  const q = `name='${name}' and '${parent}' in parents and trashed=false${mime}`;
  const data = await (await api(`/files?q=${encodeURIComponent(q)}&fields=files(id)`)).json();
  return data.files?.[0]?.id ?? null;
}

async function ensureFolder(name: string, parent?: string): Promise<string> {
  const existing = await findFile(name, parent ?? "root", true);
  if (existing) return existing;
  const created = await (await api("/files?fields=id", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parent ?? "root"] }),
  })).json();
  return created.id;
}

async function getRoot(): Promise<string> {
  rootId ??= await ensureFolder(ROOT_NAME);
  return rootId;
}

async function upload(name: string, mime: string, content: Blob | string, parent: string, existingId?: string | null): Promise<void> {
  const meta = existingId ? { name } : { name, parents: [parent] };
  const boundary = `sparcity${Date.now()}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
    content,
    `\r\n--${boundary}--`,
  ], { type: `multipart/related; boundary=${boundary}` });
  const url = existingId
    ? `${UPLOAD}/files/${existingId}?uploadType=multipart`
    : `${UPLOAD}/files?uploadType=multipart`;
  const response = await fetch(url, { method: existingId ? "PATCH" : "POST", headers: authHeader(), body });
  if (!response.ok) throw new Error(`Upload fehlgeschlagen (${response.status})`);
}

/** Schreibt die komplette Datenbank als eine JSON-Datei in den Drive-Ordner SparCity. */
export async function backupDb(): Promise<void> {
  const data = {
    version: 1,
    savedAt: new Date().toISOString(),
    expenses: await db.expenses.toArray(),
    categories: await db.categories.toArray(),
    budgets: await db.budgets.toArray(),
    categoryBudgets: await db.categoryBudgets.toArray(),
  };
  const root = await getRoot();
  const existing = await findFile(BACKUP_NAME, root, false);
  await upload(BACKUP_NAME, "application/json", JSON.stringify(data), root, existing);
}

/** Liest die Sicherung aus Drive und ersetzt die lokalen Daten. */
export async function restoreDb(): Promise<void> {
  const root = await getRoot();
  const id = await findFile(BACKUP_NAME, root, false);
  if (!id) throw new Error("Keine Sicherung im Drive gefunden");
  const data = await (await api(`/files/${id}?alt=media`)).json();
  await db.transaction("rw", db.expenses, db.categories, db.budgets, db.categoryBudgets, async () => {
    await db.expenses.clear();
    await db.categories.clear();
    await db.budgets.clear();
    await db.categoryBudgets.clear();
    await db.expenses.bulkAdd(data.expenses ?? []);
    await db.categories.bulkPut(data.categories ?? []);
    await db.budgets.bulkAdd(data.budgets ?? []);
    await db.categoryBudgets.bulkAdd(data.categoryBudgets ?? []);
  });
}

/** Legt ein Bon-Foto und die erkannten Positionen unter Belege/<Monat> ab. */
export async function saveReceipt(photo: Blob, items: unknown): Promise<void> {
  if (!driveConnected()) return;
  const root = await getRoot();
  const belege = await ensureFolder("Belege", root);
  const month = new Date().toISOString().slice(0, 7);
  const folder = await ensureFolder(month, belege);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await upload(`bon-${stamp}.jpg`, photo.type || "image/jpeg", photo, folder);
  await upload(`bon-${stamp}.json`, "application/json", JSON.stringify(items, null, 2), folder);
}
