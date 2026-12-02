import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, currentMonth, deleteExpenses, updateExpense, DAILY_BUDGET_TOTAL, DEFAULT_CATEGORY_BUDGETS, WEEKLY_BUDGET_GUIDES, orderCategories } from "./db/db";
import { useExpenseCapture } from "./useExpenseCapture";
import { MicButton } from "./components/MicButton";
import { ExpenseList } from "./components/ExpenseList";
import { scanReceipt } from "./receipt";
import { connectDrive, saveReceipt, syncNow } from "./drive";

const money = (n: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(n);
const monthLabel = (month: string) => new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" }).format(new Date(`${month}-01T12:00:00`));
type View = "home" | "expenses" | "budget" | "settings";

function Speedometer({ percent, dailyMark = 0, color = "#24B563", size = "large", empty = false }: { percent: number; dailyMark?: number; color?: string; size?: "large" | "small"; empty?: boolean }) {
  const value = Math.max(0, Math.min(percent, 100));
  const d = "M 18 112 A 92 92 0 0 1 202 112";
  const length = 289;
  const marker = Math.max(0, Math.min(dailyMark, 100)) / 100;
  const theta = Math.PI - marker * Math.PI;
  const mx = 110 + 92 * Math.cos(theta);
  const my = 112 - 92 * Math.sin(theta);
  const needle = Math.PI - value / 100 * Math.PI;
  const nx = 110 + 61 * Math.cos(needle);
  const ny = 112 - 61 * Math.sin(needle);
  return <svg className={`speedometer ${size}${empty ? " empty" : ""}`} viewBox="0 0 220 132" role="img" aria-label={empty ? "Kein Budget festgelegt" : `${Math.round(value)} Prozent genutzt`}>
    <path className="speed-track" d={d}/>
    {!empty && <path className="speed-value" d={d} style={{ stroke: color, strokeDasharray: length, strokeDashoffset: length * (1 - value / 100) }}/>}
    {empty && size === "small" && <path className="speed-empty" d={d} style={{ stroke: color }}/>}
    {Array.from({ length: 11 }, (_, i) => { const a = Math.PI - (i / 10) * Math.PI; return <line key={i} className="speed-tick" x1={110 + 77 * Math.cos(a)} y1={112 - 77 * Math.sin(a)} x2={110 + 86 * Math.cos(a)} y2={112 - 86 * Math.sin(a)}/>; })}
    {!empty && <><line className="speed-needle" x1="110" y1="112" x2={nx} y2={ny}/><circle className="speed-hub" cx="110" cy="112" r={size === "large" ? 5 : 4}/></>}
    {size === "large" && <circle className="speed-day-marker" cx={mx} cy={my} r="5"/>}
  </svg>;
}

export default function App() {
  const [view, setView] = useState<View>("home");
  const [manualText, setManualText] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [filterCat, setFilterCat] = useState("");
  const [period, setPeriod] = useState("Monat");
  const [sort, setSort] = useState("date");
  const [ascending, setAscending] = useState(false);
  const [budgetAscending, setBudgetAscending] = useState(true);
  const [month, setMonth] = useState(currentMonth);
  const capture = useExpenseCapture();
  const receiptInput = useRef<HTMLInputElement>(null);
  const [driveMsg, setDriveMsg] = useState("");
  const driveOn = () => localStorage.getItem("sparcity-drive") === "1";
  const runSync = () => { if (!driveOn()) return; syncNow().then(msg => setDriveMsg(`Automatisch ${msg.replace("Abgeglichen um ", "abgeglichen um ")}.`)).catch(e => setDriveMsg(e instanceof Error ? `${e.message} Bitte einmal auf „Verbinden“ tippen.` : "Abgleich fehlgeschlagen.")); };
  const connectNow = async () => { setDriveMsg("Verbinde …"); try { await connectDrive(false); localStorage.setItem("sparcity-drive", "1"); setDriveMsg(await syncNow()); } catch (e) { setDriveMsg(e instanceof Error ? e.message : "Verbindung fehlgeschlagen"); } };
  const syncButton = async () => { setDriveMsg("Gleiche ab …"); try { setDriveMsg(await syncNow()); } catch (e) { setDriveMsg(e instanceof Error ? e.message : "Abgleich fehlgeschlagen"); } };
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  useEffect(() => { if (capture.draft) document.getElementById("draft-card")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [capture.draft]);
  const categories = useLiveQuery(async () => orderCategories(await db.categories.toArray()), []) ?? [];
  const allExpenses = useLiveQuery(() => db.expenses.toArray(), []) ?? [];
  const catBudgets = useLiveQuery(() => db.categoryBudgets.where("month").equals(month).toArray(), [month]) ?? [];
  const monthExpenses = allExpenses.filter(e => e.date.slice(0, 7) === month);
  const spent = monthExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const categoryLimit = (name: string) => catBudgets.find(item => item.category === name)?.limit ?? DEFAULT_CATEGORY_BUDGETS[name] ?? 0;
  const limit = categories.length ? categories.reduce((sum, category) => sum + categoryLimit(category.name), 0) : DAILY_BUDGET_TOTAL;
  const projectSurplus = 4600 - 2075 - limit;
  const remaining = limit - spent;
  const pct = limit > 0 ? Math.min(spent / limit * 100, 100) : 0;
  const [yearPart, monthPart] = month.split("-").map(Number);
  const daysInMonth = new Date(yearPart, monthPart, 0).getDate();
  const now = new Date();
  const isCurrentMonth = month === currentMonth();
  const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayKey = localKey(now);
  const todaySpent = allExpenses.filter(e => localKey(new Date(e.date)) === todayKey).reduce((sum, e) => sum + e.amount, 0);
  const day = isCurrentMonth ? now.getDate() : month < currentMonth() ? daysInMonth : 1;
  const dayProgress = day / daysInMonth * 100;
  const avgDaily = day > 0 ? spent / day : 0;
  const paceRemaining = limit > 0 ? remaining / Math.max(daysInMonth - day + 1, 1) : 0;
  const filtered = useMemo(() => {
    const today = new Date();
    let from = "";
    if (period === "Heute") from = today.toISOString().slice(0, 10);
    if (period === "Woche") { const date = new Date(today); date.setDate(date.getDate() - 6); from = date.toISOString().slice(0, 10); }
    if (period === "Monat") from = `${month}-01`;
    return allExpenses.filter(e => (!filterCat || e.category === filterCat) && (!from || e.date.slice(0, 10) >= from) && (!from || period !== "Monat" || e.date.slice(0, 7) === month))
      .sort((a, b) => { const value = sort === "amount" ? a.amount - b.amount : sort === "category" ? a.category.localeCompare(b.category) : a.date.localeCompare(b.date); return ascending ? value : -value; });
  }, [allExpenses, period, filterCat, sort, ascending, month]);
  const setCategory = async (category: string, value: number) => { const now = new Date().toISOString(); const prev = await db.categoryBudgets.where("month").equals(month).filter(b => b.category === category).first(); if (prev) await db.categoryBudgets.update(prev.id!, { limit: value, updatedAt: now }); else await db.categoryBudgets.add({ month, category, limit: value, updatedAt: now }); };
  const jumpCategory = (name: string) => { setFilterCat(name); setPeriod("Monat"); setView("expenses"); };
  useEffect(() => {
    if (!driveOn()) return;
    const start = setTimeout(runSync, 1500);
    const interval = setInterval(runSync, 5 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") runSync(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(start); clearInterval(interval); document.removeEventListener("visibilitychange", onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!driveOn()) return;
    const timer = setTimeout(runSync, 3000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allExpenses, catBudgets]);
  const MIN_MONTH = "2026-11";
  const shiftMonth = (offset: number) => { const date = new Date(`${month}-01T12:00:00`); date.setMonth(date.getMonth() + offset); const next = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`; if (next < MIN_MONTH) return; setMonth(next); };
  const colors: Record<string, string> = { "Lotto": "#27B866", "Restaurant & Essen": "#2878D2", "Shopping & Freizeit": "#C84D32", "Supermarkt": "#8750B5", "Tanken": "#168C88" };
  const recentExpenses = monthExpenses.filter(e => !filterCat || e.category === filterCat).sort((a, b) => { const value = sort === "amount" ? a.amount - b.amount : sort === "category" ? a.category.localeCompare(b.category) : a.date.localeCompare(b.date); return ascending ? value : -value; }).slice(0, 5);

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand-label">SparCity <span>Voice</span></div>
      {view !== "settings" && <div className="month-switcher"><button onClick={() => shiftMonth(-1)} disabled={month <= MIN_MONTH} aria-label="Vorheriger Monat">‹</button><strong>{monthLabel(month)}</strong><button onClick={() => shiftMonth(1)} aria-label="Nächster Monat">›</button></div>}
      <div className="topbar-actions"><span className="storage-label">Gespeichert auf diesem Gerät</span><button className="settings-trigger" onClick={() => setView(view === "settings" ? "home" : "settings")} aria-label="Einstellungen öffnen"><span className="settings-icon">⚙</span><span className="settings-text">Einstellungen</span></button></div>
      <h1 className="page-title">{view === "home" ? "Übersicht" : view === "expenses" ? "Buchungen" : view === "budget" ? "Budgets" : "Einstellungen"}</h1>
    </header>

    {view === "home" && <div className="dashboard-grid">
      <aside className="dashboard-sidebar">
        <section className="capture-card"><MicButton variant="wide" isListening={capture.isListening} isSupported={capture.isSupported} onClick={() => capture.isListening ? capture.stop() : capture.start()}/><div className="action-row"><button className="action-button type" onClick={() => setManualOpen(v => !v)}><span aria-hidden="true">⌨️</span> Stattdessen tippen</button><button className="action-button receipt" disabled={receiptBusy} onClick={() => receiptInput.current?.click()}><span aria-hidden="true">🧾</span> {receiptBusy ? "Bon wird gelesen …" : "Kassabon fotografieren"}</button></div><input ref={receiptInput} type="file" accept="image/*" capture="environment" hidden onChange={async e => { const file = e.target.files?.[0]; e.target.value = ""; if (!file) return; setReceiptBusy(true); setReceiptError(""); try { const items = await scanReceipt(file, categories); if (items.length === 0) setReceiptError("Keine Positionen erkannt."); else { capture.setDraft(items); saveReceipt(file, items).catch(() => setDriveMsg("Bon konnte nicht in Drive abgelegt werden.")); } } catch (err) { setReceiptError(err instanceof Error ? err.message : "Fehler beim Lesen des Bons"); } finally { setReceiptBusy(false); } }}/>{receiptError && <p className="notice red">{receiptError}</p>}{manualOpen && <form className="manual" onSubmit={e => { e.preventDefault(); capture.submitManualText(manualText); setManualText(""); }}><input autoFocus value={manualText} onChange={e => setManualText(e.target.value)} placeholder="Was hast du ausgegeben?" aria-label="Ausgabe eintippen"/><button aria-label="Ausgabe erfassen">›</button></form>}{capture.interimTranscript && <p className="notice">„{capture.interimTranscript}“</p>}{capture.possiblyTruncated && <p className="notice">Die Aufnahme wurde möglicherweise vor dem Satzende beendet.</p>}{capture.error && <p className="notice red">Mikrofon: {capture.error}</p>}</section>
        {capture.draft && <section className="draft-card" id="draft-card"><div className="card-kicker">PRÜFEN</div><h2>Ausgabe prüfen</h2><p className="muted">Vor dem Speichern kannst du Betrag, Beschreibung und Kategorie anpassen.</p><div className="draft-head"><span>Beschreibung</span><span>Betrag in €</span></div>{capture.draft.map((item, i) => <div className="draft-row" key={i}><input aria-label="Beschreibung" value={item.description} onChange={e => capture.setDraft(old => old?.map((row, j) => i === j ? { ...row, description: e.target.value } : row) ?? null)}/><input aria-label="Betrag" type="number" step="0.01" value={item.amount ?? ""} onChange={e => capture.setDraft(old => old?.map((row, j) => i === j ? { ...row, amount: Number(e.target.value) } : row) ?? null)}/><select aria-label="Kategorie" value={item.category} onChange={e => capture.setDraft(old => old?.map((row, j) => i === j ? { ...row, category: e.target.value } : row) ?? null)}><span className="draft-cat-label">Kategorie</span>{categories.map(category => <option key={category.name} value={category.name}>{category.name}</option>)}</select></div>)}{capture.saveError && <p className="notice red">{capture.saveError}</p>}<div className="actions"><button className="secondary" onClick={() => capture.setDraft(null)}>Verwerfen</button><button className="primary" onClick={() => capture.confirmDraft()}>Speichern</button></div></section>}
        {capture.lastSaved && <p className="notice success">Gespeichert. <button onClick={capture.undoLastSave}>Rückgängig</button></p>}
        <section className="hero-card">
          <div className="hero-head"><div><span className="eyebrow">MONATSÜBERSICHT</span><h2>Monatsbudget</h2></div><button className={`plan-pill${limit ? " set" : ""}`} onClick={() => setView("budget")}>{limit ? "Im Plan" : "Budget setzen"} <span>›</span></button></div>
          <div className="hero-stats"><div><small>Ausgegeben</small><strong>{money(spent)}</strong></div><div><small>Verbraucht</small><strong>{limit ? `${Math.round(pct)} %` : "—"}</strong></div><div><small>Budget</small><strong>{limit ? money(limit) : "—"}</strong></div></div>
          <div className="hero-tiles"><div><small>Ausgegeben heute</small><strong>{money(todaySpent)}</strong></div><div><small>Durchschnittliche Tagesausgaben</small><strong>{money(avgDaily)}</strong></div></div>
          <div className={`hero-meter${limit ? "" : " no-budget"}`}><Speedometer percent={pct} dailyMark={dayProgress} empty={!limit}/>{limit ? <div className="meter-amount"><span>Noch verfügbar</span><strong>{money(Math.max(remaining, 0))}</strong></div> : <div className="meter-amount"><strong>Kein Budget</strong><span>Lege ein Monatsbudget fest</span></div>}</div>
          <div className="day-key"><i/> Markierung = Soll-Stand heute · Tag {day} von {daysInMonth}</div>
          <button className="text-link edit-budget" onClick={() => setView("budget")}>Monatsbudget bearbeiten ›</button>
        </section>
        <section className="status-card"><span className="pawn" aria-hidden="true">♟</span><div><strong>{limit ? (remaining >= 0 && pct <= dayProgress ? "Läuft gut – du bist im Plan" : "Achte auf dein Monatsbudget") : "Monatsbudget noch offen"}</strong>{limit > 0 && <small>Tag {day} von {daysInMonth} · pro Tag noch {money(Math.max(paceRemaining, 0))}</small>}</div></section>
      </aside>

      <div className="dashboard-main">
        <section className="section-head"><h2>Kategorien</h2><span className="muted">Tippen für Buchungen</span></section>
        <div className={`category-grid${categories.length % 2 ? " odd-categories" : ""}`}>{categories.map(category => { const value = monthExpenses.filter(e => e.category === category.name).reduce((sum, e) => sum + e.amount, 0); const cap = categoryLimit(category.name); const color = colors[category.name]; const percent = cap > 0 ? Math.min(value / cap * 100, 100) : 0; const weekly = WEEKLY_BUDGET_GUIDES[category.name]; return <button key={category.name} className="category-card" onClick={() => jumpCategory(category.name)}><span className="cat-icon" style={{ backgroundColor: `${color}18`, color }}>{category.icon}</span><Speedometer percent={percent} color={color} size="small" empty={!cap}/><strong className="cat-name">{category.name}</strong><span className="category-amount">{money(value)} / {money(cap)}</span>{weekly && <small className="category-weekly">ca. {money(weekly)} / Woche</small>}<span className={`category-badge${cap && percent <= dayProgress ? " on-track" : ""}`}>{cap ? `${Math.round(percent)} % · ${percent <= dayProgress ? "Im Plan" : "Achtung"}` : "Kein Budget"}</span><span className="category-link">Buchungen ›</span></button>; })}
          <section className="distribution-card"><div className="distribution-top"><h2>Verteilung</h2><span>{money(spent)} gesamt</span></div><div className="distribution-bar">{categories.map(category => { const value = monthExpenses.filter(e => e.category === category.name).reduce((sum, e) => sum + e.amount, 0); return value > 0 ? <i key={category.name} style={{ width: `${spent ? value / spent * 100 : 0}%`, background: colors[category.name] }} title={`${category.name}: ${money(value)}`}/> : null; })}</div><div className="distribution-legend">{categories.map(category => { const value = monthExpenses.filter(e => e.category === category.name).reduce((sum, e) => sum + e.amount, 0); return value > 0 ? <span key={category.name}><i style={{ background: colors[category.name] }}/><b>{category.name}</b><small>{spent ? Math.round(value / spent * 100) : 0} %</small></span> : null; })}</div>{spent === 0 && <p className="muted">Noch keine Ausgaben in diesem Monat.</p>}</section>
        </div>

        <details className="frame-accordion"><summary>Monatlicher Geldrahmen</summary><section className="budget-frame"><div className="frame-heading"><span className="eyebrow">MONATLICHER GELDRAHMEN</span><strong>{money(4600)} Eingang</strong></div><div className="frame-grid"><div><small>Alltagsbudgets</small><strong>{money(limit)}</strong></div><div><small>Fixkosten / Nicht-Alltag</small><strong>{money(2075)}</strong></div><div><small>Projekt-Sparen / Überschuss</small><strong>{money(projectSurplus)}</strong></div></div><p>Fixkosten bleiben außerhalb der fünf Alltagskategorien.</p></section></details>

        <section className="recent-section"><div className="section-head"><h2>Buchungen</h2><button className="text-link" onClick={() => setView("expenses")}>Alle Buchungen ›</button></div><div className="recent-tools"><div className="filter-chips"><button className={!filterCat ? "selected" : ""} onClick={() => setFilterCat("")}>Alle</button>{categories.map(category => <button key={category.name} className={filterCat === category.name ? "selected" : ""} onClick={() => setFilterCat(filterCat === category.name ? "" : category.name)}>{category.name}</button>)}</div><label className="sort-control"><span>Sortieren nach</span><select value={sort} onChange={e => setSort(e.target.value)}><option value="date">Datum</option><option value="amount">Betrag</option><option value="category">Kategorie</option></select><button onClick={() => setAscending(value => !value)} aria-label="Sortierreihenfolge ändern">{ascending ? "↑" : "↓"}</button></label></div><ExpenseList desktopTable expenses={recentExpenses} categories={categories} onDelete={id => deleteExpenses([id])} onUpdate={(id, patch) => updateExpense(id, patch)}/></section>
      </div>
    </div>}

    {view === "expenses" && <section className="page-card"><div className="page-heading"><button className="back-link" onClick={() => setView("home")}>‹ Übersicht</button><span className="count-pill">{filtered.length} Buchungen</span></div><div className="filters"><div className="filter-chips period-chips">{["Heute", "Woche", "Monat", "Alle"].map(value => <button key={value} className={period === value ? "selected" : ""} onClick={() => setPeriod(value)}>{value}</button>)}</div><div className="filter-chips category-chips"><button className={!filterCat ? "selected" : ""} onClick={() => setFilterCat("")}>Alle Kategorien</button>{categories.map(category => <button key={category.name} className={filterCat === category.name ? "selected" : ""} onClick={() => setFilterCat(category.name)}>{category.name}</button>)}</div></div><div className="sort-control full-sort"><span>Sortieren nach</span><select value={sort} onChange={e => setSort(e.target.value)}><option value="date">Datum</option><option value="amount">Betrag</option><option value="category">Kategorie</option></select><button onClick={() => setAscending(value => !value)} aria-label="Sortierreihenfolge ändern">{ascending ? "↑" : "↓"}</button></div><ExpenseList expenses={filtered} categories={categories} onDelete={id => deleteExpenses([id])} onUpdate={(id, patch) => updateExpense(id, patch)}/></section>}

    {view === "budget" && <section className="page-card budget-page"><div className="page-heading"><button className="back-link" onClick={() => setView("home")}>‹ Übersicht</button><span className="month-pill">{monthLabel(month)}</span></div><div className="budget-total"><label>Alltagsbudgets pro Monat</label><div><strong>{money(limit)}</strong></div><small>Wochenwerte dienen nur zur Orientierung.</small></div><div className="section-head budget-section-head"><h2>Kategorien</h2><label className="sort-control"><span>Sortieren</span><select value={sort === "amount" ? "amount" : "category"} onChange={e => setSort(e.target.value)}><option value="category">Kategorie</option><option value="amount">Budgetbetrag</option></select><button onClick={() => setBudgetAscending(value => !value)} aria-label="Sortierreihenfolge ändern">{budgetAscending ? "↑" : "↓"}</button></label></div><div className="budget-list">{[...categories].sort((a, b) => { const delta = sort === "amount" ? categoryLimit(a.name) - categoryLimit(b.name) : categories.indexOf(a) - categories.indexOf(b); return budgetAscending ? delta : -delta; }).map(category => <label className="budget-row" key={category.name}><span className="budget-category"><span>{category.icon}</span><strong>{category.name}</strong><small>{WEEKLY_BUDGET_GUIDES[category.name] ? `ca. ${money(WEEKLY_BUDGET_GUIDES[category.name])} / Woche · Orientierung` : "Monatslimit"}</small></span><span className="euro-input"><input aria-label={`${category.name} Budget`} type="number" min="0" step="0.01" value={categoryLimit(category.name) || ""} placeholder="0,00" onChange={e => setCategory(category.name, Number(e.target.value) || 0)}/> €</span></label>)}</div></section>}

    {view === "settings" && <section className="page-card settings-page"><button className="back-link" onClick={() => setView("home")}>‹ Übersicht</button><h2>Einstellungen</h2><div className="setting-row"><span><strong>Speicherung</strong><small>Deine Daten bleiben lokal auf diesem Gerät.</small></span><span className="setting-status">Aktiv</span></div><div className="setting-row"><span><strong>Google Drive</strong><small>{driveMsg || "Sichert Datenbank und Bons in deinem Drive-Ordner SparCity."}</small></span><span className="setting-actions"><button className="secondary" onClick={connectNow}>Verbinden</button><button className="secondary" onClick={syncButton}>Jetzt abgleichen</button></span></div><div className="setting-row"><span><strong>Spracherkennung</strong><small>{capture.isSupported ? "Für Deutsch verfügbar" : "Auf diesem Gerät nicht verfügbar"}</small></span><span className={`setting-status${capture.isSupported ? "" : " off"}`}>{capture.isSupported ? "Bereit" : "Aus"}</span></div><div className="setting-row"><span><strong>Kategorien</strong><small>{categories.length} Kategorien · Namen und Zuordnung bleiben erhalten.</small></span><span className="setting-status">{categories.length}</span></div><button className="secondary settings-budget" onClick={() => setView("budget")}>Budgets verwalten ›</button></section>}

    <footer>Gespeichert auf diesem Gerät</footer>
  </main>;
}
