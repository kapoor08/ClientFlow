"use client";

import { useEffect, useId, useRef } from "react";
import type { FieldErrors, FieldValues } from "react-hook-form";

function messages(value: unknown, path = ""): { path: string; message: string }[] {
  if (!value || typeof value !== "object") return [];
  if ("message" in value && typeof value.message === "string")
    return [{ path, message: value.message }];
  return Object.entries(value).flatMap(([key, child]) =>
    key === "ref" || key === "types" ? [] : messages(child, path ? `${path}.${key}` : key),
  );
}

export function FormErrorSummary<T extends FieldValues>({
  errors,
  submitCount,
  labels,
}: {
  errors: FieldErrors<T>;
  submitCount: number;
  labels: Record<string, string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const previousSubmit = useRef(0);
  const headingId = useId();
  const items = messages(errors);
  useEffect(() => {
    if (submitCount > previousSubmit.current && items.length > 0) ref.current?.focus();
    previousSubmit.current = submitCount;
  }, [submitCount, items.length]);
  if (!items.length) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      aria-labelledby={headingId}
      className="border-destructive text-destructive rounded-md border p-3 outline-offset-2"
    >
      <p id={headingId} className="font-medium">
        Please correct the following fields
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
        {items.map(({ path, message }) => (
          <li key={path}>
            <button
              type="button"
              className="text-left underline"
              onClick={() => {
                const form = ref.current?.closest("form");
                const candidates = Array.from(form?.querySelectorAll<HTMLElement>("[id]") ?? []);
                let targetPath = path;
                let target = candidates.find((element) => element.id === targetPath);
                while (!target && targetPath.includes(".")) {
                  targetPath = targetPath.slice(0, targetPath.lastIndexOf("."));
                  target = candidates.find((element) => element.id === targetPath);
                }
                target?.focus();
              }}
            >
              {labels[path] ?? labels[path.split(".")[0]] ?? "Form"}: {message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
