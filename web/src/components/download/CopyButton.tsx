import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState("");
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      attempt.current++;
      clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    const current = ++attempt.current;
    clearTimeout(timer.current);
    let result = "Copied";
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      result = "Select and copy the text";
    }
    if (current !== attempt.current) return;
    setStatus(result);
    timer.current = setTimeout(() => setStatus(""), 3500);
  }

  return (
    <button
      type="button"
      className="copy-action"
      onClick={() => void copy()}
      aria-label={label}
      title={label}
    >
      {status === "Copied" ? <Check size={14} /> : <Copy size={14} />}
      <span aria-live="polite">{status || "Copy"}</span>
    </button>
  );
}
