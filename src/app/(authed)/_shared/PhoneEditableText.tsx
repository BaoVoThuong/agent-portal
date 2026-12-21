"use client";

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

type InputType = "text" | "date" | "url";

/**
 * A text field on a phone: a read-only row, and a tap opens an editor with Save
 * and Cancel. On a computer the detail views save a field when it loses focus;
 * on a phone that meant a tap while scrolling put the cursor in a field, raised
 * the keyboard, and the next tap elsewhere saved whatever was typed. Here
 * nothing is saved until Save is pressed.
 *
 * The editor drops from the TOP of the screen: the keyboard covers the bottom
 * half, and iOS does not move fixed elements out of its way.
 */
export function PhoneEditableText({
  value,
  display,
  label,
  placeholder,
  multiline = false,
  inputType = "text",
  canEdit = true,
  required = false,
  invalid = false,
  onSave,
}: {
  value: string;
  /** What the row shows; defaults to the value itself. */
  display?: ReactNode;
  label: string;
  placeholder: string;
  multiline?: boolean;
  inputType?: InputType;
  canEdit?: boolean;
  required?: boolean;
  invalid?: boolean;
  onSave: (value: string | null) => Promise<boolean | void>;
}) {
  const [open, setOpen] = useState(false);
  const empty = value.trim() === "";
  return (
    <>
      <button
        type="button"
        disabled={!canEdit}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        className={`flex min-h-11 w-full min-w-0 items-center rounded-lg border-2 bg-white px-3 py-2 text-left text-[15px] font-semibold text-[#172b4d] transition active:bg-[#f4f5f7] disabled:cursor-not-allowed disabled:bg-[#f4f5f7] ${
          invalid ? "border-[#de350b]" : "border-[#dfe1e6]"
        }`}
      >
        <span
          className={`min-w-0 flex-1 break-words ${
            multiline ? "line-clamp-4 whitespace-pre-wrap font-medium" : "truncate"
          } ${empty ? "font-normal text-[#97a0af]" : ""}`}
        >
          {empty ? placeholder : display ?? value}
        </span>
      </button>
      {open
        ? createPortal(
            <PhoneTextEditor
              value={value}
              label={label}
              placeholder={placeholder}
              multiline={multiline}
              inputType={inputType}
              required={required}
              onClose={() => setOpen(false)}
              onSave={onSave}
            />,
            document.body,
          )
        : null}
    </>
  );
}

function PhoneTextEditor({
  value,
  label,
  placeholder,
  multiline,
  inputType,
  required,
  onClose,
  onSave,
}: {
  value: string;
  label: string;
  placeholder: string;
  multiline: boolean;
  inputType: InputType;
  required: boolean;
  onClose: () => void;
  onSave: (value: string | null) => Promise<boolean | void>;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    const next = draft.trim();
    if (required && !next) {
      setError(`${label} is required.`);
      return;
    }
    if (next === value.trim()) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // `false` = the save failed (the page's error banner is behind the
      // full-screen drawer on a phone): keep the draft and say so here.
      if ((await onSave(next || null)) === false) {
        setError("Could not save. Try again.");
        return;
      }
      onClose();
    } catch {
      setError("Could not save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const fieldClass =
    "w-full rounded-lg border-2 border-[#dfe1e6] bg-white px-3 text-base font-medium text-[#172b4d] outline-none focus:border-[#0c66e4]";

  return (
    <div
      className="fixed inset-0 z-[130] bg-[#091e42]/40"
      onClick={(event) => {
        event.stopPropagation();
        if (!saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        className="fixed inset-x-0 top-0 flex flex-col gap-3 rounded-b-2xl bg-white px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))] shadow-[0_8px_24px_rgba(9,30,66,0.24)]"
      >
        <span className="text-xs font-bold uppercase tracking-wide text-[#6b778c]">
          {label}
          {required ? <span className="ml-0.5 text-[#de350b]">*</span> : null}
        </span>
        {multiline ? (
          <textarea
            autoFocus
            value={draft}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            rows={6}
            className={`${fieldClass} max-h-[40dvh] py-2`}
          />
        ) : (
          <input
            autoFocus
            type={inputType}
            value={draft}
            placeholder={placeholder}
            inputMode={inputType === "url" ? "url" : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void save();
              }
            }}
            className={`${fieldClass} h-11`}
          />
        )}
        {error ? (
          <p role="alert" className="text-sm font-semibold text-[#bf2600]">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          {inputType === "date" && value && !required ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => setDraft("")}
              className="mr-auto h-11 rounded px-3 text-sm font-semibold text-[#44546f] active:bg-[#f4f5f7]"
            >
              Clear
            </button>
          ) : null}
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-11 rounded px-4 text-sm font-semibold text-[#44546f] active:bg-[#f4f5f7]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="h-11 rounded bg-[#0c66e4] px-5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
