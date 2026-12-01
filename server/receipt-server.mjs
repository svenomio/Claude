// Kleiner Dienst: nimmt ein Kassabon-Foto entgegen und liest den Text mit Google Cloud Vision.
// Läuft nur auf 127.0.0.1, Zugriff nur über Nginx hinter dem Google-Login.
import http from "node:http";

const VISION_KEY = process.env.GOOGLE_VISION_KEY;
const PORT = Number(process.env.PORT || 4190);
const MAX_BODY = 12 * 1024 * 1024;

if (!VISION_KEY) {
  console.error("GOOGLE_VISION_KEY fehlt");
  process.exit(1);
}

// Zeilen, die keine Einkäufe sind (Summen, Zahlungsarten, Steuer, Kopfzeilen)
const SKIP = /\b(summe|total|gesamt|zu zahlen|bar|retour|rückgeld|mwst|mehrwert|ust|steuer|netto|brutto|rabatt|kartenzahlung|maestro|visa|mastercard|kassa|datum|uhr|bon|beleg|danke|telefon|tel)\b/i;
const LINE = /^(.+?)\s+(-?\d{1,4}\s?[.,]\s?\d{2})\s*(?:€|eur)?\s*[*A-Za-z]{0,2}\s*$/i;
const PRICE_ONLY = /^(-?\d{1,4}\s?[.,]\s?\d{2})\s*(?:€|eur)?\s*[*A-Za-z]{0,2}\s*$/i;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error("too_large")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

// Google liefert Wörter mit Position. Wörter auf gleicher Höhe werden zu einer Zeile zusammengefügt.
function rowsFromAnnotations(annotations) {
  const words = (annotations || []).slice(1).map((a) => {
    const v = a.boundingPoly?.vertices ?? [];
    const xs = v.map((p) => p.x ?? 0);
    const ys = v.map((p) => p.y ?? 0);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    return { text: a.description, x: Math.min(...xs), y: (top + bottom) / 2, h: Math.max(bottom - top, 1) };
  }).sort((a, b) => a.y - b.y);
  const rows = [];
  for (const w of words) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(w.y - row.y) < row.h * 0.6) {
      row.words.push(w);
      row.y = (row.y * (row.words.length - 1) + w.y) / row.words.length;
    } else {
      rows.push({ y: w.y, h: w.h, words: [w] });
    }
  }
  return rows.map((r) => r.words.sort((a, b) => a.x - b.x).map((w) => w.text).join(" "));
}

const STORE = /\b(billa|spar|interspar|hofer|adeg|lidl|penny|merkur|zielpunkt|unimarkt|bipa|dm|bäckerei|supermarkt)\b/i;

function parseLines(text) {
  const items = [];
  let pending = "";
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const priceOnly = line.match(PRICE_ONLY);
    if (priceOnly && pending) {
      const amount = Number(priceOnly[1].replace(/\s/g, "").replace(",", "."));
      if (amount > 0) items.push({ description: pending.slice(0, 60), amount });
      pending = "";
      continue;
    }
    const match = line.match(LINE);
    if (match) {
      const description = match[1].replace(/[.:\-]+$/, "").trim();
      pending = "";
      if (!/[a-zäöüß]/i.test(description) || SKIP.test(description)) continue;
      const amount = Number(match[2].replace(/\s/g, "").replace(",", "."));
      if (amount > 0) items.push({ description: description.slice(0, 60), amount });
      continue;
    }
    pending = /[a-zäöüß]{3,}/i.test(line) && !SKIP.test(line) ? line : "";
  }
  return items;
}

async function handleReceipt(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (error) {
    return send(res, error.message === "too_large" ? 413 : 400, { error: "Ungültige Anfrage" });
  }
  const { image } = payload || {};
  if (typeof image !== "string" || !image) return send(res, 400, { error: "Bild fehlt" });

  const upstream = await fetch("https://vision.googleapis.com/v1/images:annotate", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": VISION_KEY },
    body: JSON.stringify({
      requests: [{
        image: { content: image },
        features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
        imageContext: { languageHints: ["de"] },
      }],
    }),
  });
  if (!upstream.ok) {
    console.error("Vision-Fehler", upstream.status);
    return send(res, 502, { error: "Texterkennung nicht verfügbar" });
  }
  const data = await upstream.json();
  const annotations = data.responses?.[0]?.textAnnotations ?? [];
  const lines = rowsFromAnnotations(annotations);
  const text = lines.join("\n");
  const store = (text.match(STORE)?.[0] ?? "").toLowerCase();
  console.log("OCR-TEXT-START\n" + text + "\nOCR-TEXT-END");
  return send(res, 200, { items: parseLines(text), store });
}

http.createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (req.method === "POST" && path === "/sparcity/api/receipt") {
    try { return await handleReceipt(req, res); } catch (error) {
      console.error(error);
      return send(res, 500, { error: "Serverfehler" });
    }
  }
  send(res, 404, { error: "Nicht gefunden" });
}).listen(PORT, "127.0.0.1", () => console.log(`receipt-server auf 127.0.0.1:${PORT}`));
