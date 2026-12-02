import { db, type Tombstone } from "./db/db";

const CLIENT_ID = "867827782044-4umg1d106r9r0m6nk6dduqg65s64g2f0.apps.googleusercontent.com";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const ROOT_NAME = "SparCity";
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

const SYNC_NAME = "sparcity-sync.json";

/** Stabile Schreibweise (Schlüssel sortiert), damit gleiche Daten gleich aussehen. */
const canon = (value: unknown): string => JSON.stringify(value, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));

type SyncExpense = { uid: string; amount: number; description: string; category: string; date: string; rawTranscript?: string; updatedAt: string };
type SyncBudget = { month: string; category: string; limit: number; updatedAt?: string };
type SyncFile = { version: 2; savedAt: string; expenses: SyncExpense[]; categoryBudgets: SyncBudget[]; tombstones: Tombstone[] };

const budgetKey = (item: { month: string; category: string }) => `${item.month}\u0000${item.category}`;
const stripId = <T extends object>(row: T): Omit<T, "id"> => { const { id: _id, ...rest } = row as T & { id?: number }; return rest; };

/** Führt lokale Daten und den Drive-Stand zusammen. Neuere Änderungen gewinnen, Löschungen bleiben erhalten. */
function merge(local: SyncFile, remote: SyncFile): SyncFile {
  const tombs = new Map<string, Tombstone>();
  for (const t of [...local.tombstones, ...remote.tombstones]) {
    const prev = tombs.get(t.uid);
    if (!prev || t.deletedAt > prev.deletedAt) tombs.set(t.uid, t);
  }
  const expenses = new Map<string, SyncExpense>();
  for (const e of [...local.expenses, ...remote.expenses]) {
    const prev = expenses.get(e.uid);
    if (!prev || e.updatedAt > prev.updatedAt) expenses.set(e.uid, e);
  }
  for (const [uid, e] of expenses) {
    const t = tombs.get(uid);
    if (t && t.deletedAt >= e.updatedAt) expenses.delete(uid);
  }
  const budgets = new Map<string, SyncBudget>();
  for (const b of [...local.categoryBudgets, ...remote.categoryBudgets]) {
    const key = budgetKey(b);
    const prev = budgets.get(key);
    if (!prev || (b.updatedAt ?? "") > (prev.updatedAt ?? "")) budgets.set(key, b);
  }
  return {
    version: 2,
    savedAt: new Date().toISOString(),
    expenses: [...expenses.values()].sort((a, b) => a.uid.localeCompare(b.uid)),
    categoryBudgets: [...budgets.values()].sort((a, b) => budgetKey(a).localeCompare(budgetKey(b))),
    tombstones: [...tombs.values()].sort((a, b) => a.uid.localeCompare(b.uid)),
  };
}

/** Schreibt nur die Unterschiede in die lokale Datenbank. */
async function applyLocal(merged: SyncFile): Promise<void> {
  await db.transaction("rw", db.expenses, db.categoryBudgets, db.tombstones, async () => {
    const localExpenses = await db.expenses.toArray();
    const byUid = new Map(localExpenses.map(row => [row.uid, row]));
    const keepUids = new Set(merged.expenses.map(e => e.uid));
    const toDelete = localExpenses.filter(row => !keepUids.has(row.uid)).map(row => row.id);
    if (toDelete.length) await db.expenses.bulkDelete(toDelete);
    for (const e of merged.expenses) {
      const current = byUid.get(e.uid);
      if (!current) await db.expenses.add(e as never);
      else if (canon(stripId(current)) !== canon(e)) await db.expenses.put({ ...e, id: current.id } as never);
    }

    const localBudgets = await db.categoryBudgets.toArray();
    const budgetByKey = new Map(localBudgets.map(row => [budgetKey(row), row]));
    const keepBudgets = new Set(merged.categoryBudgets.map(budgetKey));
    const budgetDelete = localBudgets.filter(row => !keepBudgets.has(budgetKey(row))).map(row => row.id!);
    if (budgetDelete.length) await db.categoryBudgets.bulkDelete(budgetDelete);
    for (const b of merged.categoryBudgets) {
      const current = budgetByKey.get(budgetKey(b));
      if (!current) await db.categoryBudgets.add(b as never);
      else if (canon(stripId(current)) !== canon(b)) await db.categoryBudgets.put({ ...b, id: current.id } as never);
    }

    await db.tombstones.bulkPut(merged.tombstones);
  });
}

async function readLocal(): Promise<SyncFile> {
  const expenses = (await db.expenses.toArray()).map(row => stripId(row) as SyncExpense);
  const categoryBudgets = (await db.categoryBudgets.toArray()).map(row => stripId(row) as SyncBudget);
  const tombstones = await db.tombstones.toArray();
  return { version: 2, savedAt: "", expenses, categoryBudgets, tombstones };
}

let queue: Promise<string> = Promise.resolve("");

/** Gleicht lokale Daten mit Google Drive ab. Läuft nie doppelt gleichzeitig. */
export function syncNow(): Promise<string> {
  const run = queue.then(() => doSync(), () => doSync());
  queue = run.catch(() => "");
  return run;
}

async function doSync(): Promise<string> {
  if (!driveConnected()) await connectDrive(true);
  const root = await getRoot();
  const fileId = await findFile(SYNC_NAME, root, false);
  const remote: SyncFile = fileId
    ? await (await api(`/files/${fileId}?alt=media`)).json()
    : { version: 2, savedAt: "", expenses: [], categoryBudgets: [], tombstones: [] };
  const local = await readLocal();
  const merged = merge(local, remote);
  await applyLocal(merged);
  const same = canon({ e: remote.expenses, b: remote.categoryBudgets, t: remote.tombstones }) === canon({ e: merged.expenses, b: merged.categoryBudgets, t: merged.tombstones });
  if (!same || !fileId) await upload(SYNC_NAME, "application/json", JSON.stringify(merged), root, fileId);
  return `Abgeglichen um ${new Date().toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" })}`;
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
