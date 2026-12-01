// Kleiner Dienst: nimmt ein Kassabon-Foto entgegen und lässt Claude die Positionen auslesen.
// Läuft nur auf 127.0.0.1, Zugriff nur über Nginx hinter dem Google-Login.
import http from "node:http";

const API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.RECEIPT_MODEL || "claude-haiku-5-5";
const PORT = Number(process.env.PORT || 4190);
const MAX_BODY = 8 * 1024 * 1024;

if (!API_KEY) {
  console.error("ANTHROPIC_API_KEY fehlt");
  process.exit(1);
}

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

function buildPrompt(categories) {
  return [
    "Das Bild zeigt einen Kassabon (Österreich/Deutschland).",
    "Lies jede gekaufte Position aus. Nimm pro Position den Endbetrag in Euro (bei Mengen oder Mehrfachpreisen den Gesamtpreis der Zeile).",
    "Ignoriere Summen, Zwischensummen, MwSt-Aufstellungen, Zahlungsarten, Rabatte als eigene Zeilen und Kopf-/Fußzeilen.",
    "Ordne jede Position genau einer dieser Kategorien zu: " + categories.join(", ") + ".",
    "Antworte NUR mit JSON in dieser Form, ohne Text davor oder danach:",
    '{"items":[{"description":"kurze Bezeichnung","amount":3.75,"category":"eine der Kategorien"}]}',
    "Der Betrag ist eine Zahl mit Punkt als Dezimaltrennzeichen. Wenn du nichts erkennst, gib {\"items\":[]} zurück.",
  ].join("\n");
}

async function handleReceipt(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (error) {
    return send(res, error.message === "too_large" ? 413 : 400, { error: "Ungültige Anfrage" });
  }
  const { image, mediaType, categories } = payload || {};
  if (typeof image !== "string" || !image || !Array.isArray(categories) || categories.length === 0) {
    return send(res, 400, { error: "Bild oder Kategorien fehlen" });
  }
  const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  const media = allowed.includes(mediaType) ? mediaType : "image/jpeg";

  const upstream = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1500,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: media, data: image } },
          { type: "text", text: buildPrompt(categories.map(String)) },
        ],
      }],
    }),
  });
  if (!upstream.ok) {
    console.error("Anthropic-Fehler", upstream.status);
    return send(res, 502, { error: "Bilderkennung nicht verfügbar" });
  }
  const data = await upstream.json();
  const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  const match = text.match(/\{[\s\S]*\}/);
  let parsed = { items: [] };
  try { parsed = match ? JSON.parse(match[0]) : parsed; } catch { /* leere Liste */ }
  return send(res, 200, { items: Array.isArray(parsed.items) ? parsed.items : [] });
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
