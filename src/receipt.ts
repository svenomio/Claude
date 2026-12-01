import type { Category } from "./db/db";
import type { ParsedExpense } from "./voice/parser";
import { parseExpenses } from "./voice/parser";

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

/** Sendet das Foto an den Server (Texterkennung) und ordnet die Zeilen den Kategorien zu. */
export async function scanReceipt(file: File, categories: Category[]): Promise<ParsedExpense[]> {
  const image = await toJpegBase64(file);
  const response = await fetch("/sparcity/api/receipt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ image }),
  });
  if (!response.ok) throw new Error(`Bon konnte nicht gelesen werden (Fehler ${response.status})`);
  const data = await response.json() as { items?: { description: string; amount: number }[]; store?: string };
  const storeFallback = data.store ? "Supermarkt" : "Shopping & Freizeit";
  return (data.items ?? []).map(item => {
    const [guess] = parseExpenses(`${item.description} ${item.amount.toFixed(2)} euro`, categories);
    return { amount: item.amount, category: guess?.category ?? storeFallback, description: item.description };
  });
}
