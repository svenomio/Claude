import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, addExpenses, deleteExpenses, ensureDefaultCategories, orderCategories } from "./db/db";
import { useSpeechRecognition } from "./voice/useSpeechRecognition";
import { parseExpenses, type ParsedExpense } from "./voice/parser";

const SAVED_BANNER_MS = 5000;

/** Shared voice-capture-and-save logic used by both the full app and the quick-capture screen. */
export function useExpenseCapture() {
  const [lastSaved, setLastSaved] = useState<ParsedExpense[] | null>(null);
  const [draft, setDraft] = useState<ParsedExpense[] | null>(null);
  const [rawDraft, setRawDraft] = useState("");
  const [savedIds, setSavedIds] = useState<number[]>([]);
  const [saveError, setSaveError] = useState("");

  const {
    isSupported,
    isListening,
    transcript,
    interimTranscript,
    start,
    stop,
    reset,
    error,
    possiblyTruncated,
  } = useSpeechRecognition("de-DE");

  useEffect(() => {
    ensureDefaultCategories();
  }, []);

  const categories = useLiveQuery(async () => orderCategories(await db.categories.toArray()), []) ?? [];

  useEffect(() => {
    if (!lastSaved) return;
    const timer = setTimeout(() => setLastSaved(null), SAVED_BANNER_MS);
    return () => clearTimeout(timer);
  }, [lastSaved]);

  const saveExpenses = async (items: ParsedExpense[], rawTranscript?: string) => {
    const validItems = items.filter((item) => item.amount !== null && item.amount > 0);
    if (validItems.length === 0) throw new Error("Bitte mindestens einen Betrag eintragen.");
    const before = await db.expenses.orderBy("id").last();
    await addExpenses(validItems.map((item) => ({
      amount: item.amount as number,
      description: item.description,
      category: item.category,
      date: new Date().toISOString(),
      rawTranscript,
    })));
    const added = await db.expenses.where("id").above(before?.id ?? 0).primaryKeys();
    setSavedIds(added as number[]);
    setLastSaved(validItems);
  };

  useEffect(() => {
    if (!isListening && transcript && categories.length > 0) {
      const items = parseExpenses(transcript, categories);
      setDraft(items);
      setRawDraft(transcript);
      reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isListening, transcript, categories, reset]);

  const submitManualText = (text: string) => {
    if (!text.trim() || categories.length === 0) return;
    const items = parseExpenses(text.trim(), categories);
    setDraft(items);
    setRawDraft(text.trim());
  };

  const confirmDraft = async (items = draft) => {
    if (!items) return;
    setSaveError("");
    try {
      await saveExpenses(items, rawDraft);
      setDraft(null); setRawDraft("");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Speichern hat nicht geklappt.");
    }
  };

  const undoLastSave = async () => {
    if (savedIds.length) await deleteExpenses(savedIds);
    setSavedIds([]); setLastSaved(null);
  };

  return {
    isSupported,
    isListening,
    interimTranscript,
    error,
    possiblyTruncated,
    start,
    stop,
    lastSaved,
    categories,
    submitManualText,
    draft, setDraft, confirmDraft, undoLastSave, saveError,
  };
}
