import React from "react";
import { cn } from "@/lib/utils";

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helper?: string;
  leftElement?: React.ReactNode;
  rightElement?: React.ReactNode;
  containerClassName?: string;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      error,
      helper,
      leftElement,
      rightElement,
      containerClassName,
      className,
      id,
      "aria-describedby": ariaDescribedByProp,
      ...props
    },
    ref,
  ) => {
    const generatedId = React.useId();
    const inputId = id || generatedId;
    const errorId = `${inputId}-error`;
    const helperId = `${inputId}-helper`;

    const hasError = Boolean(error);
    const describedBy =
      [
        ariaDescribedByProp,
        hasError ? errorId : helper ? helperId : undefined,
      ]
        .filter(Boolean)
        .join(" ") || undefined;

    return (
      <div className={cn("flex flex-col gap-1.5 w-full", containerClassName)}>
        {label && (
          <label
            htmlFor={inputId}
            className="text-sm font-medium text-gray-700 select-none"
          >
            {label}
            {props.required && (
              <span className="text-error-500 ml-1" aria-hidden="true">
                *
              </span>
            )}
          </label>
        )}

        <div className="relative flex items-center">
          {leftElement && (
            <div className="absolute left-3 flex items-center pointer-events-none text-gray-400">
              {leftElement}
            </div>
          )}

          <input
            ref={ref}
            id={inputId}
            aria-invalid={hasError || undefined}
            aria-describedby={describedBy}
            className={cn(
              "w-full h-10 bg-white text-sm text-gray-900",
              "border rounded-md px-3",
              "placeholder:text-gray-400",
              "transition-colors duration-150",
              "outline-none",
              hasError
                ? "border-error-500 focus:ring-2 focus:ring-error-500 focus:border-error-500"
                : "border-gray-300 focus:ring-2 focus:ring-brand-500 focus:ring-offset-0 focus:border-brand-500 hover:border-gray-400",
              "disabled:bg-gray-50 disabled:text-gray-400 disabled:cursor-not-allowed",
              leftElement && "pl-10",
              rightElement && "pr-10",
              className,
            )}
            {...props}
          />

          {rightElement && (
            <div className="absolute right-3 flex items-center text-gray-400">
              {rightElement}
            </div>
          )}
        </div>

        {hasError && (
          <p id={errorId} className="text-xs text-error-600" role="alert">
            {error}
          </p>
        )}

        {!hasError && helper && (
          <p id={helperId} className="text-xs text-gray-500">
            {helper}
          </p>
        )}
      </div>
    );
  },
);

Input.displayName = "Input";

export default Input;
