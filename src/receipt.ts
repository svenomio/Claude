import type { Category } from "./db/db";
import type { ParsedExpense } from "./voice/parser";

const MAX_SIDE = 1600;

async function toJpegBase64(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Bild konnte nicht verarbeitet werden");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}

/** Sendet ein Kassabon-Foto an den Server und gibt die erkannten Positionen als Prüfliste zurück. */
export async function scanReceipt(file: File, categories: Category[]): Promise<ParsedExpense[]> {
  const image = await toJpegBase64(file);
  const response = await fetch("/sparcity/api/receipt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ image, mediaType: "image/jpeg", categories: categories.map(c => c.name) }),
  });
  if (!response.ok) throw new Error(`Bon konnte nicht gelesen werden (Fehler ${response.status})`);
  const data = await response.json() as { items?: { description?: unknown; amount?: unknown; category?: unknown }[] };
  const names = new Set(categories.map(c => c.name));
  const fallback = categories.find(c => c.name === "Shopping & Freizeit")?.name ?? categories[0]?.name ?? "";
  return (data.items ?? []).map(item => {
    const amount = typeof item.amount === "number" ? item.amount : Number(String(item.amount ?? "").replace(",", "."));
    const category = typeof item.category === "string" && names.has(item.category) ? item.category : fallback;
    const description = typeof item.description === "string" && item.description.trim() ? item.description.trim().slice(0, 60) : category;
    return { amount: Number.isFinite(amount) && amount > 0 ? amount : null, category, description };
  });
}
