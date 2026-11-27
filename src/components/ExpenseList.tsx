import { useState } from "react";
import type { Expense, Category } from "../db/db";

interface ExpenseListProps {
  expenses: Expense[];
  categories: Category[];
  desktopTable?: boolean;
  onDelete: (id: number) => void;
  onUpdate: (id: number, patch: { amount: number; description: string; category: string }) => void;
}

const initialColors = ["#e5f5eb", "#e6eefb", "#faebe7", "#f2eafa", "#e4f3f2"];

export function ExpenseList({ expenses, categories, onDelete, onUpdate, desktopTable = false }: ExpenseListProps) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const iconFor = (name: string) => categories.find(category => category.name === name)?.icon ?? "📦";

  if (expenses.length === 0) return <div className="expense-list empty-list">Noch keine Buchungen in diesem Zeitraum.</div>;

  return <>
  <ul className={`expense-list${desktopTable ? " desktop-list" : ""}`}>
    {expenses.map(expense => {
      const colorIndex = Math.max(0, categories.findIndex(category => category.name === expense.category)) % initialColors.length;
      return editingId === expense.id ? <EditRow key={expense.id} expense={expense} categories={categories} onCancel={() => setEditingId(null)} onSave={patch => { onUpdate(expense.id, patch); setEditingId(null); }}/> :
        <li key={expense.id}>
          <button className="expense-edit" onClick={() => setEditingId(expense.id)} aria-label={`${expense.description} bearbeiten`}>
            <span className="expense-initial" style={{ background: initialColors[colorIndex] }}>{expense.description.trim().slice(0, 1) || iconFor(expense.category)}</span>
            <span className="expense-copy"><strong>{expense.description}</strong><small>{new Date(expense.date).toLocaleDateString("de-DE", { day: "2-digit", month: "short" })} · {iconFor(expense.category)} {expense.category}</small></span>
            <span className="expense-trailing"><strong>{new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(expense.amount)} €</strong><span className="expense-chevron" aria-hidden="true">›</span></span>
          </button>
          <button className="expense-delete" onClick={() => onDelete(expense.id)} aria-label="Ausgabe löschen">×</button>
        </li>;
    })}
  </ul>
  {desktopTable && <table className="expense-table"><thead><tr><th>Datum</th><th>Bezeichnung</th><th>Kategorie</th><th>Betrag</th><th>Aktionen</th></tr></thead><tbody>
    {expenses.map(expense => editingId === expense.id ?
      <EditRow key={expense.id} asTable expense={expense} categories={categories} onCancel={() => setEditingId(null)} onSave={patch => { onUpdate(expense.id, patch); setEditingId(null); }}/> :
      <tr key={expense.id}><td>{new Date(expense.date).toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" })}</td><td><button className="table-description" onClick={() => setEditingId(expense.id)}><span className="expense-initial" style={{ background: initialColors[Math.max(0, categories.findIndex(category => category.name === expense.category)) % initialColors.length] }}>{expense.description.trim().slice(0, 1) || iconFor(expense.category)}</span>{expense.description}</button></td><td>{iconFor(expense.category)} {expense.category}</td><td className="table-amount">{new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(expense.amount)} €</td><td><div className="table-actions"><button onClick={() => setEditingId(expense.id)} aria-label={`${expense.description} bearbeiten`}>Bearbeiten</button><button onClick={() => onDelete(expense.id)} aria-label="Ausgabe löschen">Löschen</button></div></td></tr>
    )}
  </tbody></table>}
  </>;
}

interface EditRowProps {
  expense: Expense;
  categories: Category[];
  onSave: (patch: { amount: number; description: string; category: string }) => void;
  onCancel: () => void;
  asTable?: boolean;
}

function EditRow({ expense, categories, onSave, onCancel, asTable = false }: EditRowProps) {
  const [amount, setAmount] = useState(expense.amount.toString());
  const [description, setDescription] = useState(expense.description);
  const [category, setCategory] = useState(expense.category);
  const parsedAmount = parseFloat(amount.replace(",", "."));
  const canSave = !Number.isNaN(parsedAmount) && parsedAmount > 0;

  const content = <><div className="edit-fields"><input aria-label="Betrag" type="number" inputMode="decimal" step="0.01" value={amount} onChange={event => setAmount(event.target.value)}/><input aria-label="Beschreibung" value={description} onChange={event => setDescription(event.target.value)}/><select aria-label="Kategorie" value={category} onChange={event => setCategory(event.target.value)}>{categories.map(item => <option key={item.name} value={item.name}>{item.icon} {item.name}</option>)}</select></div><div className="actions"><button className="secondary" onClick={onCancel}>Abbrechen</button><button className="primary" disabled={!canSave} onClick={() => onSave({ amount: parsedAmount, description, category })}>Speichern</button></div></>;
  return asTable ? <tr className="table-edit-row"><td colSpan={5}>{content}</td></tr> : <li className="expense-edit-row">{content}</li>;
}
