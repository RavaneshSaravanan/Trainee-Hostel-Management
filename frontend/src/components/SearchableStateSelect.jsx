import { useEffect, useMemo, useRef, useState } from 'react';
import { INDIAN_STATES, INDIAN_UNION_TERRITORIES, INDIAN_STATES_AND_UTS } from '../data/constants.js';

export function isValidIndianStateOrUt(value) {
  const clean = String(value || '').trim();
  if (!clean) return false;
  return INDIAN_STATES_AND_UTS.some((s) => s.toLowerCase() === clean.toLowerCase());
}

export function normalizeIndianStateOrUt(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  return INDIAN_STATES_AND_UTS.find((s) => s.toLowerCase() === clean.toLowerCase()) || clean;
}

/**
 * Searchable dropdown containing all 28 Indian States and 8 Union Territories.
 * Supports keyboard/mouse selection, real-time filtering, and legacy stored values.
 */
export default function SearchableStateSelect({
  value = '',
  onChange,
  onBlur,
  name = 'state',
  className = 'input',
  required = false,
  allowLegacyValue = '',
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapRef = useRef(null);

  const normalizedValue = normalizeIndianStateOrUt(value);
  const displayValue = open ? search : (normalizedValue || value || '');

  useEffect(() => {
    const handleOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
        setSearch('');
        if (onBlur) onBlur();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [onBlur]);

  const { filteredStates, filteredUts } = useMemo(() => {
    const q = search.trim().toLowerCase();
    return {
      filteredStates: INDIAN_STATES.filter((s) => !q || s.toLowerCase().includes(q)),
      filteredUts: INDIAN_UNION_TERRITORIES.filter((ut) => !q || ut.toLowerCase().includes(q)),
    };
  }, [search]);

  const legacyUnmatched =
    allowLegacyValue &&
    String(allowLegacyValue).trim() &&
    !isValidIndianStateOrUt(allowLegacyValue)
      ? String(allowLegacyValue).trim()
      : '';

  const selectOption = (opt) => {
    if (onChange) onChange(opt);
    setSearch('');
    setOpen(false);
    if (onBlur) onBlur();
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <input
          type="text"
          name={name}
          className={className}
          value={displayValue}
          placeholder="Search Indian State or Union Territory…"
          autoComplete="off"
          required={required}
          aria-expanded={open}
          aria-autocomplete="list"
          style={{ paddingRight: value ? 58 : 30 }}
          onFocus={() => {
            setSearch('');
            setOpen(true);
          }}
          onChange={(e) => {
            setSearch(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              setSearch('');
            } else if (e.key === 'Enter' && open) {
              const firstMatch = filteredStates[0] || filteredUts[0];
              if (firstMatch) {
                e.preventDefault();
                selectOption(firstMatch);
              }
            }
          }}
        />
        {value && (
          <button
            type="button"
            title="Clear state selection"
            onMouseDown={(e) => {
              e.preventDefault();
              if (onChange) onChange('');
              setSearch('');
              setOpen(true);
            }}
            style={{
              position: 'absolute',
              right: 26,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--muted, #64748b)',
              fontSize: 15,
              lineHeight: 1,
              padding: '2px 4px',
            }}
          >
            ×
          </button>
        )}
        <button
          type="button"
          tabIndex={-1}
          aria-label="Toggle state options"
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((prev) => !prev);
            setSearch('');
          }}
          style={{
            position: 'absolute',
            right: 8,
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: 'var(--muted, #64748b)',
            fontSize: 11,
            padding: '2px 4px',
          }}
        >
          ▾
        </button>
      </div>

      {open && (
        <div
          role="listbox"
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            zIndex: 60,
            background: '#ffffff',
            border: '1px solid var(--border, #e2e8f0)',
            borderRadius: 8,
            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.12)',
            maxHeight: 240,
            overflowY: 'auto',
          }}
        >
          {legacyUnmatched && (!search.trim() || legacyUnmatched.toLowerCase().includes(search.trim().toLowerCase())) && (
            <>
              <div style={{ padding: '6px 10px', fontSize: 11, fontWeight: 700, color: '#64748b', background: '#f8fafc' }}>
                Existing Record Value
              </div>
              <button
                type="button"
                role="option"
                aria-selected={value === legacyUnmatched}
                onMouseDown={(e) => {
                  e.preventDefault();
                  selectOption(legacyUnmatched);
                }}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 12px',
                  border: 'none',
                  background: value === legacyUnmatched ? 'var(--purple-50, #f5f3ff)' : '#ffffff',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                {legacyUnmatched}
              </button>
            </>
          )}

          {filteredStates.length > 0 && (
            <>
              <div style={{ padding: '6px 10px', fontSize: 11, fontWeight: 700, color: '#4c1d95', background: '#f5f3ff', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                States ({filteredStates.length})
              </div>
              {filteredStates.map((st) => (
                <button
                  key={st}
                  type="button"
                  role="option"
                  aria-selected={normalizedValue === st}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectOption(st);
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 12px',
                    border: 'none',
                    background: normalizedValue === st ? 'var(--purple-100, #ede9fe)' : '#ffffff',
                    color: normalizedValue === st ? '#4c1d95' : '#0f172a',
                    fontWeight: normalizedValue === st ? 600 : 400,
                    cursor: 'pointer',
                    fontSize: 13,
                  }}
                >
                  {st}
                </button>
              ))}
            </>
          )}

          {filteredUts.length > 0 && (
            <>
              <div style={{ padding: '6px 10px', fontSize: 11, fontWeight: 700, color: '#4c1d95', background: '#f5f3ff', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                Union Territories ({filteredUts.length})
              </div>
              {filteredUts.map((ut) => (
                <button
                  key={ut}
                  type="button"
                  role="option"
                  aria-selected={normalizedValue === ut}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectOption(ut);
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 12px',
                    border: 'none',
                    background: normalizedValue === ut ? 'var(--purple-100, #ede9fe)' : '#ffffff',
                    color: normalizedValue === ut ? '#4c1d95' : '#0f172a',
                    fontWeight: normalizedValue === ut ? 600 : 400,
                    cursor: 'pointer',
                    fontSize: 13,
                  }}
                >
                  {ut}
                </button>
              ))}
            </>
          )}

          {filteredStates.length === 0 && filteredUts.length === 0 && !legacyUnmatched && (
            <div style={{ padding: '12px', fontSize: 13, color: '#64748b', textAlign: 'center' }}>
              No matching state or union territory found.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
