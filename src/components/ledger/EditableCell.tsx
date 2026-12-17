'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Click-to-edit cell. Enter or blur saves, Esc cancels. `onSave` gets the raw
 * string; throw to show an error and stay in edit mode.
 */
export default function EditableCell({
  value,
  display,
  onSave,
  type = 'text',
  placeholder,
  className,
  inputClassName,
}: {
  value: string;
  display?: React.ReactNode;
  onSave: (next: string) => Promise<unknown>;
  type?: 'text' | 'number' | 'date';
  placeholder?: string;
  className?: string;
  inputClassName?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);

  async function commit() {
    if (saving) return;
    if (draft === value) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setEditing(true);
        }}
        className={cn('w-full text-left rounded px-1 -mx-1 hover:bg-slate-100 hover:ring-1 hover:ring-slate-300 cursor-text', className)}
        title="Click to edit"
      >
        {display ?? (value || <span className="text-slate-500">{placeholder ?? '—'}</span>)}
      </button>
    );
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <input
        ref={ref}
        type={type === 'number' ? 'text' : type}
        inputMode={type === 'number' ? 'decimal' : undefined}
        value={draft}
        disabled={saving}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setDraft(value);
            setError(null);
            setEditing(false);
          }
        }}
        className={cn(
          'w-full rounded border bg-white px-1.5 py-0.5 text-sm text-slate-900 focus:outline-none focus:ring-1',
          error ? 'border-red-500 focus:ring-red-500' : 'border-brand-500 focus:ring-brand-500',
          inputClassName
        )}
      />
      {error && <p className="mt-0.5 text-[11px] text-red-700">{error}</p>}
    </div>
  );
}
