"use client";

import { Eye, EyeOff } from "lucide-react";
import type * as React from "react";
import { useId, useState } from "react";
import {
  type Control,
  Controller,
  type FieldError,
  type FieldValues,
  type Path,
  useFormState,
  get,
} from "react-hook-form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface ControlledInputProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  labelAddon?: React.ReactNode;
  control: Control<T>;
  placeholder?: string;
  error?: FieldError;
  type?: React.HTMLInputTypeAttribute;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  disabled?: boolean;
  description?: string;
  className?: string;
  labelClassName?: string;
  showPasswordToggle?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  autoComplete?: string;
  /** Numeric forms receive numbers; string-based amount forms can retain raw text. */
  numericValueMode?: "number" | "string";
}

export const ControlledInput = <T extends FieldValues>({
  name,
  label,
  labelAddon,
  control,
  placeholder,
  error: suppliedError,
  type = "text",
  min,
  max,
  step,
  disabled = false,
  description,
  className,
  labelClassName,
  showPasswordToggle = false,
  inputMode,
  autoComplete,
  numericValueMode = "number",
}: ControlledInputProps<T>) => {
  const { errors } = useFormState({ control, name });
  const error: FieldError | undefined = suppliedError ?? get(errors, name);
  const messageId = useId();
  const describedBy =
    [description && `${messageId}-description`, error?.message && `${messageId}-error`]
      .filter(Boolean)
      .join(" ") || undefined;
  const [showPassword, setShowPassword] = useState(false);

  // Determine actual input type
  const isPasswordField = type === "password";
  const inputType = isPasswordField && showPassword ? "text" : type;

  // Apply padding for password toggle button and error styling
  const inputClassName = [
    showPasswordToggle && isPasswordField ? "pr-10" : "",
    error ? "border-destructive focus-visible:ring-destructive" : "",
    className || "",
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  return (
    <div className="grid gap-2">
      {label && (
        <div className={labelAddon ? "flex items-center justify-between" : undefined}>
          <Label htmlFor={name} className={error ? "text-destructive" : (labelClassName ?? "")}>
            {label}
          </Label>
          {labelAddon}
        </div>
      )}
      <div className="relative">
        <Controller
          name={name}
          control={control}
          render={({ field: { onChange, value, ...field } }) => (
            <Input
              id={name}
              {...field}
              value={typeof value === "number" && Number.isNaN(value) ? "" : (value ?? "")}
              onChange={(e) => {
                if (type === "number") {
                  // A genuinely empty field is different from zero. Invalid
                  // partial numbers must fail validation, not become an unset amount.
                  onChange(
                    e.target.validity.badInput
                      ? Number.NaN
                      : e.target.value === "" || numericValueMode === "string"
                        ? e.target.value
                        : e.target.valueAsNumber,
                  );
                } else {
                  onChange(e.target.value);
                }
              }}
              placeholder={placeholder}
              type={inputType}
              aria-invalid={Boolean(error)}
              aria-describedby={describedBy}
              min={min}
              max={max}
              step={step}
              disabled={disabled}
              inputMode={inputMode}
              autoComplete={autoComplete}
              className={inputClassName}
            />
          )}
        />
        {showPasswordToggle && isPasswordField && (
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            className="text-muted-foreground hover:text-foreground absolute top-1/2 right-3 -translate-y-1/2 cursor-pointer transition-colors"
            tabIndex={-1}
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {description && (
        <p id={`${messageId}-description`} className="text-muted-foreground text-sm">
          {description}
        </p>
      )}
      {error?.message && (
        <p id={`${messageId}-error`} className="text-destructive text-sm">
          {error.message}
        </p>
      )}
    </div>
  );
};
