import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export interface SuggestionOption {
  value: string;
  hint?: string;
  meta?: Record<string, string>;
}

interface SuggestionInputProps {
  value: string;
  onChange: (next: string) => void;
  suggestions: SuggestionOption[];
  onSelectSuggestion?: (option: SuggestionOption) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  sectionTitle?: string;
  inputClassName?: string;
}

export function SuggestionInput({
  value,
  onChange,
  suggestions,
  onSelectSuggestion,
  required = false,
  disabled = false,
  placeholder,
  sectionTitle = 'Saran dari data yang pernah diisi',
  inputClassName = 'w-full px-3 py-2 pr-8 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950',
}: SuggestionInputProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [typingFilter, setTypingFilter] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);

  const filtered = useMemo(() => {
    const q = typingFilter ? value.trim().toLowerCase() : '';
    if (!q) return suggestions;

    const startsWith: SuggestionOption[] = [];
    const contains: SuggestionOption[] = [];

    for (const item of suggestions) {
      const lower = item.value.toLowerCase();
      if (lower.startsWith(q)) {
        startsWith.push(item);
      } else if (lower.includes(q)) {
        contains.push(item);
      }
    }
    return [...startsWith, ...contains];
  }, [suggestions, typingFilter, value]);

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setTypingFilter(false);
        setHighlightIndex(-1);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  const selectOption = (item: SuggestionOption) => {
    onChange(item.value);
    onSelectSuggestion?.(item);
    setOpen(false);
    setTypingFilter(false);
    setHighlightIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && e.key === 'ArrowDown' && filtered.length > 0) {
      e.preventDefault();
      setOpen(true);
      setHighlightIndex(0);
      return;
    }

    if (!open || filtered.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((prev) => (prev <= 0 ? filtered.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && highlightIndex >= 0 && highlightIndex < filtered.length) {
      e.preventDefault();
      e.stopPropagation();
      selectOption(filtered[highlightIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setTypingFilter(false);
      setHighlightIndex(-1);
    }
  };

  const showDropdown = open && !disabled && filtered.length > 0;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <input
          type="text"
          required={required}
          disabled={disabled}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={() => {
            if (!disabled && suggestions.length > 0) {
              setTypingFilter(false);
              setOpen(true);
            }
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setTypingFilter(true);
            if (!disabled && suggestions.length > 0) {
              setOpen(true);
            }
            setHighlightIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          className={inputClassName}
        />
        {suggestions.length > 0 && !disabled && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Tampilkan daftar saran"
            onMouseDown={(e) => {
              e.preventDefault();
              setTypingFilter(false);
              setOpen((prev) => !prev);
              setHighlightIndex(-1);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${showDropdown ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {showDropdown && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 z-30 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden"
        >
          <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {sectionTitle}
          </div>
          <ul className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((item, idx) => {
              const isHighlighted = idx === highlightIndex;
              const isExactMatch =
                item.value.trim().toLowerCase() === value.trim().toLowerCase();
              return (
                <li key={item.value.toLowerCase()}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isExactMatch}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(item);
                    }}
                    className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors ${
                      isHighlighted
                        ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-100'
                        : isExactMatch
                        ? 'bg-slate-50 dark:bg-slate-800/70 font-medium text-slate-900 dark:text-slate-100'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span className="truncate font-medium">{item.value}</span>
                    {item.hint && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        {item.hint}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
