"use client";
import { useId } from "react";

import {
  type Control,
  Controller,
  type FieldError,
  type FieldValues,
  type Path,
  useFormState,
  get,
} from "react-hook-form";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type ControlledSelectOption = {
  icon?: React.ReactNode;
  label: string;
  value: string;
};

export type ControlledSelectProps<T extends FieldValues> = {
  name: Path<T>;
  control: Control<T>;
  label?: string;
  placeholder?: string;
  options: ControlledSelectOption[];
  error?: FieldError;
  disabled?: boolean;
  onValueChange?: (value: string) => void;
  description?: string;
};

export function ControlledSelect<T extends FieldValues>({
  name,
  control,
  label,
  placeholder = "Select an option",
  options,
  error: suppliedError,
  disabled = false,
  onValueChange,
  description,
}: ControlledSelectProps<T>) {
  const { errors } = useFormState({ control, name });
  const error: FieldError | undefined = suppliedError ?? get(errors, name);
  const messageId = useId();
  const describedBy =
    [description && `${messageId}-description`, error?.message && `${messageId}-error`]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className="grid gap-2">
      {label && (
        <Label htmlFor={name} className={error ? "text-destructive" : ""}>
          {label}
        </Label>
      )}
      {description && (
        <p id={`${messageId}-description`} className="text-muted-foreground -mt-1 text-sm">
          {description}
        </p>
      )}
      <Controller
        name={name}
        control={control}
        render={({ field }) => {
          // Ensure value is a string and exists in options
          const currentValue = field.value ? String(field.value) : undefined;

          return (
            <Select
              key={currentValue || "empty"}
              onValueChange={(value) => {
                field.onChange(value);
                onValueChange?.(value);
              }}
              value={currentValue}
              defaultValue={currentValue}
              disabled={disabled}
            >
              <SelectTrigger
                id={name}
                className={`w-full cursor-pointer ${
                  error ? "border-destructive focus-visible:ring-destructive" : ""
                }`}
                aria-invalid={Boolean(error)}
                aria-describedby={describedBy}
                ref={field.ref}
                onBlur={field.onBlur}
              >
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
              <SelectContent position="popper" className="max-h-75 overflow-y-auto">
                {options.map((opt) => (
                  <SelectItem
                    key={opt.value}
                    value={opt.value}
                    className="aria-selected:bg-primary aria-selected:text-muted-foreground hover:text-foreground hover:bg-primary! cursor-pointer"
                  >
                    {opt.icon} {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        }}
      />
      {error?.message && (
        <p id={`${messageId}-error`} className="text-destructive text-sm">
          {error.message}
        </p>
      )}
    </div>
  );
}
