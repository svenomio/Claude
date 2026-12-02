import Dexie, { type EntityTable } from "dexie";

export interface Expense {
  id: number;
  uid: string; // stabile ID über alle Geräte
  updatedAt: string; // ISO-Zeitstempel der letzten Änderung
  amount: number;
  description: string;
  category: string;
  date: string; // ISO date, e.g. 2026-08-20
  rawTranscript?: string;
}

export interface Category {
  name: string;
  keywords: string[];
  icon: string;
}

export interface Budget {
  id: number;
  month: string; // YYYY-MM
  limit: number;
}

export interface CategoryBudget { id?: number; month: string; category: string; limit: number; updatedAt?: string }

/** Merkt sich gelöschte Buchungen, damit sie beim Abgleich nicht wieder auftauchen. */
export interface Tombstone { uid: string; deletedAt: string }

export const db = new Dexie("sparcity-voice") as Dexie & {
  expenses: EntityTable<Expense, "id">;
  categories: EntityTable<Category, "name">;
  budgets: EntityTable<Budget, "id">;
  categoryBudgets: EntityTable<CategoryBudget, "id">;
  tombstones: EntityTable<Tombstone, "uid">;
};

db.version(1).stores({
  expenses: "++id, category, date",
  categories: "name",
  budgets: "++id, month",
});

db.version(2).stores({
  expenses: "++id, category, date",
  categories: "name",
  budgets: "++id, month",
  categoryBudgets: "++id, month, category, [month+category]",
});

db.version(3).stores({
  expenses: "++id, category, date",
  categories: "name",
  budgets: "++id, month",
  categoryBudgets: "++id, month, category, [month+category]",
}).upgrade(async tx => {
  const expenses = await tx.table("expenses").toArray() as Expense[];
  const oldCategories = await tx.table("categories").toArray() as Category[];
  const categoryByName = new Map(oldCategories.map(category => [category.name, category]));
  await tx.table("expenses").bulkPut(expenses.map(expense => ({ ...expense, category: migrateCategory(expense.category, expense.description, categoryByName.get(expense.category)?.keywords ?? []) })));

  const budgets = await tx.table("categoryBudgets").toArray() as CategoryBudget[];
  const mergedBudgets = new Map<string, CategoryBudget>();
  for (const item of budgets) {
    const category = migrateCategory(item.category, "", categoryByName.get(item.category)?.keywords ?? []);
    const key = `${item.month}\u0000${category}`;
    const previous = mergedBudgets.get(key);
    mergedBudgets.set(key, { ...(previous ?? item), month: item.month, category, limit: (previous?.limit ?? 0) + item.limit });
  }
  const months = new Set([currentMonth(), ...expenses.map(expense => expense.date.slice(0, 7)), ...budgets.map(item => item.month)]);
  for (const month of months) for (const [category, limit] of Object.entries(DEFAULT_CATEGORY_BUDGETS)) {
    const key = `${month}\u0000${category}`;
    if (!mergedBudgets.has(key)) mergedBudgets.set(key, { month, category, limit });
  }
  await tx.table("categoryBudgets").clear();
  await tx.table("categoryBudgets").bulkAdd([...mergedBudgets.values()].map(({ id: _id, ...item }) => item));
  await tx.table("categories").clear();
  await tx.table("categories").bulkPut(DEFAULT_CATEGORIES);
});

db.version(4).stores({
  tombstones: "uid",
}).upgrade(async tx => {
  // Bestehende Buchungen bekommen eine ID, die aus dem Inhalt entsteht.
  // So erhalten Geräte mit gleichen Buchungen dieselbe ID und keine Doppelten.
  const legacyStamp = "2026-01-01T00:00:00.000Z";
  const expenses = await tx.table("expenses").toArray() as Expense[];
  await tx.table("expenses").bulkPut(expenses.map(expense => ({
    ...expense,
    uid: expense.uid ?? `L|${expense.date}|${expense.amount}|${expense.description}`,
    updatedAt: expense.updatedAt ?? legacyStamp,
  })));
  const budgets = await tx.table("categoryBudgets").toArray() as CategoryBudget[];
  await tx.table("categoryBudgets").bulkPut(budgets.map(item => ({ ...item, updatedAt: item.updatedAt ?? legacyStamp })));
});

export function newUid(): string {
  return crypto.randomUUID();
}

/** Speichert Buchungen und setzt ID sowie Zeitstempel. */
export async function addExpenses(items: Omit<Expense, "id" | "uid" | "updatedAt">[]): Promise<void> {
  const now = new Date().toISOString();
  await db.expenses.bulkAdd(items.map(item => ({ ...item, uid: newUid(), updatedAt: now })) as never);
}

/** Ändert eine Buchung und merkt sich den Zeitpunkt der Änderung. */
export async function updateExpense(id: number, patch: Partial<Expense>): Promise<void> {
  await db.expenses.update(id, { ...patch, updatedAt: new Date().toISOString() });
}

/** Löscht Buchungen und merkt sich die Löschung für den Abgleich. */
export async function deleteExpenses(ids: number[]): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", db.expenses, db.tombstones, async () => {
    const rows = await db.expenses.bulkGet(ids);
    const tombs = rows.filter((row): row is Expense => !!row).map(row => ({ uid: row.uid, deletedAt: now }));
    await db.tombstones.bulkPut(tombs);
    await db.expenses.bulkDelete(ids);
  });
}

export const DEFAULT_CATEGORIES: Category[] = [
  { name: "Supermarkt", keywords: ["supermarkt", "lebensmittel", "einkauf", "einkaufen", "spar", "interspar", "billa", "hofer", "adeg", "markt", "cola", "brot", "wasser", "getränk", "snack", "obst", "gemüse"], icon: "🛒" },
  { name: "Restaurant & Essen", keywords: ["restaurant", "fast food", "lieferung", "lieferdienst", "bäcker", "bäckerei", "kaffee", "café", "jause", "mittagessen", "essen gehen"], icon: "🍽️" },
  { name: "Shopping & Freizeit", keywords: ["shopping", "amazon", "kleidung", "klamotten", "drogerie", "apotheke", "arzt", "medikament", "gesundheit", "friseur", "kosmetik", "nagelstudio", "massage", "kino", "konzert", "freizeit", "hobby", "sport", "miete", "strom", "gas", "internet", "wohnen", "bahn", "bus", "taxi", "parken", "ticket"], icon: "🛍️" },
  { name: "Lotto", keywords: ["lotto", "spielschein", "win2day", "annahmestelle", "toto"], icon: "🎟️" },
  { name: "Tanken", keywords: ["tanken", "tankstelle", "sprit", "benzin", "diesel", "fuel", "omv", "shell", "bp"], icon: "⛽" },
];

export function orderCategories(categories: Category[]): Category[] {
  const rank = new Map(DEFAULT_CATEGORIES.map((category, index) => [category.name, index]));
  return [...categories].sort((a, b) => (rank.get(a.name) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.name) ?? Number.MAX_SAFE_INTEGER));
}

export const DEFAULT_CATEGORY_BUDGETS: Record<string, number> = {
  "Supermarkt": 1150,
  "Restaurant & Essen": 175,
  "Tanken": 200,
  "Lotto": 50,
  "Shopping & Freizeit": 450,
};
export const WEEKLY_BUDGET_GUIDES: Record<string, number> = {
  "Supermarkt": 265,
  "Restaurant & Essen": 40,
  "Tanken": 46,
  "Shopping & Freizeit": 104,
};

export const DAILY_BUDGET_TOTAL = Object.values(DEFAULT_CATEGORY_BUDGETS).reduce((sum, value) => sum + value, 0);

function migrateCategory(oldCategory: string, description: string, oldKeywords: string[] = []): string {
  if (DEFAULT_CATEGORIES.some(category => category.name === oldCategory)) return oldCategory;
  const text = description.toLocaleLowerCase("de-AT");
  if (/lotto|spielschein|win2day|annahmestelle|toto/.test(text)) return "Lotto";
  if (/tanken|tankstelle|sprit|benzin|diesel|\bomv\b|\bshell\b|\bbp\b/.test(text) && !/trafik/.test(text)) return "Tanken";
  if (/restaurant|fast food|liefer|bäcker|bäckerei|kaffee|café|jause|mittagessen|essen gehen/.test(text)) return "Restaurant & Essen";
  if (/lebensmittel|supermarkt|einkauf|einkaufen|\bspar\b|interspar|billa|hofer|adeg|markt|cola|brot|wasser|getränk|snack|obst|gemüse/.test(text)) return "Supermarkt";
  const legacy = oldCategory.toLocaleLowerCase("de-AT");
  if (/lebensmittel|supermarkt/.test(legacy)) return "Supermarkt";
  if (/café|restaurant/.test(legacy)) return "Restaurant & Essen";
  if (/transport/.test(legacy) && (!description || /tanken|tankstelle|sprit|benzin|diesel|omv|shell|bp/i.test(description))) return "Tanken";
  if (oldKeywords.some(keyword => /lotto|spielschein|win2day/.test(keyword))) return "Lotto";
  return "Shopping & Freizeit";
}

export async function ensureDefaultCategories() {
  await db.transaction("rw", db.categories, db.expenses, db.categoryBudgets, async () => {
    const existing = await db.categories.toArray();
    const categoryByName = new Map(existing.map(category => [category.name, category]));
    const expenses = await db.expenses.toArray();
    await db.expenses.bulkPut(expenses.map(expense => {
      const category = migrateCategory(expense.category, expense.description, categoryByName.get(expense.category)?.keywords ?? []);
      return category === expense.category ? expense : { ...expense, category };
    }));

    const oldBudgets = await db.categoryBudgets.toArray();
    const stampByKey = new Map(oldBudgets.map(item => [`${item.month}\u0000${item.category}`, item.updatedAt]));
    const now = new Date().toISOString();
    const grouped = new Map<string, CategoryBudget>();
    for (const item of oldBudgets) {
      const category = migrateCategory(item.category, "", categoryByName.get(item.category)?.keywords ?? []);
      const key = `${item.month}\u0000${category}`;
      const prior = grouped.get(key);
      grouped.set(key, { month: item.month, category, limit: (prior?.limit ?? 0) + item.limit, updatedAt: prior?.updatedAt ?? item.updatedAt ?? now });
    }
    const months = new Set([currentMonth(), ...expenses.map(item => item.date.slice(0, 7)), ...oldBudgets.map(item => item.month)]);
    for (const month of months) for (const [category, limit] of Object.entries(DEFAULT_CATEGORY_BUDGETS)) {
      const key = `${month}\u0000${category}`;
      if (!grouped.has(key)) grouped.set(key, { month, category, limit, updatedAt: stampByKey.get(key) ?? now });
    }
    await db.categoryBudgets.clear();
    await db.categoryBudgets.bulkAdd([...grouped.values()]);
    await db.categories.clear();
    await db.categories.bulkPut(DEFAULT_CATEGORIES);
  });
}

export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
