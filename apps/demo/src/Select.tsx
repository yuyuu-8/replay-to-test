import { useState } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  label: string;
  placeholder: string;
  value: string | null;
  options: readonly string[];
  onChange: (value: string) => void;
}

// Built the way component libraries do it: no native <select>, and the options are
// rendered at the end of <body>, far from the control in the DOM.
export function Select({ label, placeholder, value, options, onChange }: Props) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return (
    <>
      <div
        className="select"
        role="combobox"
        aria-label={label}
        aria-expanded={anchor !== null}
        tabIndex={0}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget.getBoundingClientRect())}
      >
        {value ?? <span className="muted">{placeholder}</span>}
      </div>
      {anchor &&
        createPortal(
          <div
            className="options"
            role="listbox"
            style={{ top: anchor.bottom + 4, left: anchor.left, minWidth: anchor.width }}
          >
            {options.map((option) => (
              <div
                key={option}
                role="option"
                aria-selected={option === value}
                // The list is gone before `click` fires, as in many component libraries.
                onMouseDown={(event) => {
                  event.preventDefault();
                  setAnchor(null);
                  onChange(option);
                }}
              >
                {option}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
