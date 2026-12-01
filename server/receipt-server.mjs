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
const SKIP = /summe|total|gesamt|zu zahlen|\bbar\b|retour|rückgeld|mwst|mehrwert|\bust\b|steuer|netto|brutto|rabatt|karte|zahlung|kassa|datum|uhr|tel|bon|beleg|danke/i;
const LINE = /^(.+?)\s+(-?\d{1,4}[.,]\d{2})\s*[*A-Za-z]{0,2}\s*$/;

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

function parseLines(text) {
  const items = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    const match = line.match(LINE);
    if (!match) continue;
    const description = match[1].replace(/[.:\-]+$/, "").trim();
    if (!/[a-zäöüß]/i.test(description) || SKIP.test(description)) continue;
    const amount = Number(match[2].replace(",", "."));
    if (amount > 0) items.push({ description: description.slice(0, 60), amount });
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
  const text = data.responses?.[0]?.fullTextAnnotation?.text ?? "";
  return send(res, 200, { items: parseLines(text) });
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
