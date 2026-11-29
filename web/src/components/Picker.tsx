import { tr } from "../i18n.ts"; /**
 * A combobox that never blocks you.
 *
 * The list is a suggestion, not a constraint: the first CV will always contain
 * a tool nobody thought to put in a dropdown, so typing something new and
 * pressing Enter has to work exactly like choosing an option. Everything is
 * multi-select because the whole point of a target list is that there are
 * several.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon } from '../ui.tsx';

type Option = string | {group: string;items: string[];};

export function Picker({
  value,
  onChange,
  options,
  placeholder = 'Type to search, or add your own',
  max = 12,
  allowCustom = true,
  id








}: {value: string[];onChange: (next: string[]) => void;options: Option[];placeholder?: string;max?: number;allowCustom?: boolean;id?: string;}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => normalise(options), [options]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const chosen = new Set(value.map((v) => v.toLowerCase()));
    return groups.
    map((g) => ({
      group: g.group,
      items: g.items.
      filter((item) => !chosen.has(item.toLowerCase())).
      filter((item) => q ? item.toLowerCase().includes(q) : true).
      slice(0, q ? 40 : 8)
    })).
    filter((g) => g.items.length);
  }, [groups, q, value]);

  const visible = filtered.flatMap((g) => g.items);
  const canCreate =
  allowCustom && query.trim().length > 1 && !flat.some((o) => o.toLowerCase() === q) && !value.some((v) => v.toLowerCase() === q);
  const popupOpen = open && (visible.length > 0 || canCreate);

  useEffect(() => setActive(0), [query]);

  // A native listener as well as React's: focus is the one event that must
  // never be missed, since it is how keyboard users reach this control.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onFocus = () => setOpen(true);
    el.addEventListener('focus', onFocus);
    return () => el.removeEventListener('focus', onFocus);
  }, []);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const add = (raw: string) => {
    const item = raw.trim();
    if (!item) return;
    if (value.some((v) => v.toLowerCase() === item.toLowerCase())) {
      setQuery('');
      return;
    }
    if (value.length >= max) return;
    onChange([...value, item]);
    setQuery('');
    setOpen(true);
  };

  const remove = (item: string) => onChange(value.filter((v) => v !== item));
  const atLimit = value.length >= max;

  return (
    <div className="picker" ref={box}>
      <div
        className={`picker-box ${open ? 'open' : ''}`}
        // Capture on the wrapper: tabbing in, clicking the chips row and
        // focusing the input all open the same list.
        onFocusCapture={() => setOpen(true)}
        onClick={() => {
          setOpen(true);
          input.current?.focus();
        }}>
        
        {value.map((item) =>
        <span className="picker-chip" key={item}>
            {item}
            <button type="button" aria-label={tr('Remove {item}', { item })} onClick={(e) => {e.stopPropagation();remove(item);}}>
              <Icon name="x" size={11} />
            </button>
          </span>
        )}
        <input
          id={id}
          ref={input}
          value={query}
          // A single-value picker that already has its value does not need to
          // announce a limit: the chip is the answer.
          placeholder={value.length ? max > 1 && atLimit ? tr('Limit {n} reached', { n: max }) : '' : placeholder}
          disabled={atLimit}
          role="combobox"
          aria-expanded={popupOpen}
          aria-controls={popupOpen ? listId : undefined}
          aria-activedescendant={popupOpen && visible[active] ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, visible.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (visible[active]) add(visible[active]);else
              if (canCreate) add(query);
            } else if (e.key === 'Backspace' && !query && value.length) {
              remove(value[value.length - 1]);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }} />
        
        {open &&
        <button
          type="button"
          className="picker-caret"
          aria-label={tr("Toggle suggestions")}
          onClick={(e) => {e.stopPropagation();setOpen(false);}}>
          
            <Icon name="chevron-up" size={13} />
          </button>
        }
      </div>

      {open && (visible.length > 0 || canCreate) &&
      <div className="picker-menu" id={listId} role="listbox" aria-label={tr("Suggestions")}>
          {filtered.map((group) =>
        <div key={group.group} className="picker-group">
              {group.group && <div className="picker-group-label">{tr(group.group)}</div>}
              {group.items.map((item) => {
            const index = visible.indexOf(item);
            return (
              <button
                type="button"
                key={item}
                id={`${listId}-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                className={`picker-option ${index === active ? 'active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => add(item)}>
                
                    {item}
                  </button>);

          })}
            </div>
        )}
          {canCreate &&
        <button type="button" className="picker-option create" onClick={() => add(query)}>
              <Icon name="plus" size={12} /> {tr("Add “")}{query.trim()}”
            </button>
        }
        </div>
      }
    </div>);

}

function normalise(options: Option[]): Array<{group: string;items: string[];}> {
  if (!options.length) return [];
  if (typeof options[0] === 'string') return [{ group: '', items: options as string[] }];
  return options as Array<{group: string;items: string[];}>;
}