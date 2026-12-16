import { forwardRef, useState, type InputHTMLAttributes, type TextareaHTMLAttributes, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Eye, EyeOff } from 'lucide-react'
import SwapIcon from '@/components/SwapIcon'
import { cn } from '@/lib/utils'

interface FormFieldProps {
  label?: string
  error?: string
  helperText?: string
  children: ReactNode
  className?: string
  /** id of the control this label describes, so clicking the label focuses it. */
  htmlFor?: string
}

export function FormField({ label, error, helperText, children, className, htmlFor }: FormFieldProps) {
  return (
    <div className={className}>
      {label && <Label htmlFor={htmlFor} className="mb-1.5 block">{label}</Label>}
      {children}
      {error && <p id={htmlFor ? `${htmlFor}-error` : undefined} className="mt-1 animate-msg-in text-xs font-medium text-destructive dark:text-red-400">{error}</p>}
      {helperText && !error && <p className="mt-1 text-xs text-muted-foreground">{helperText}</p>}
    </div>
  )
}

interface FormInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  helperText?: string
}

export const FormInput = forwardRef<HTMLInputElement, FormInputProps>(
  ({ label, error, helperText, className, id, type, ...props }, ref) => {
    const { t } = useTranslation('common')
    const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined)
    const isPassword = type === 'password'
    const [showPassword, setShowPassword] = useState(false)
    return (
      <FormField label={label} error={error} helperText={helperText} htmlFor={inputId}>
        <div className="relative">
          <Input
            ref={ref}
            id={inputId}
            type={isPassword && showPassword ? 'text' : type}
            className={cn(isPassword && 'pr-10', error && 'border-destructive animate-field-shake', className)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error && inputId ? `${inputId}-error` : undefined}
            {...props}
          />
          {isPassword && (
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={showPassword ? t('hidePassword') : t('showPassword')}
            >
              <SwapIcon active={showPassword} off={<Eye size={18} />} on={<EyeOff size={18} />} />
            </button>
          )}
        </div>
      </FormField>
    )
  },
)
FormInput.displayName = 'FormInput'

interface FormTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  error?: string
  helperText?: string
}

export const FormTextarea = forwardRef<HTMLTextAreaElement, FormTextareaProps>(
  ({ label, error, helperText, className, id, ...props }, ref) => {
    const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined)
    return (
      <FormField label={label} error={error} helperText={helperText} htmlFor={inputId}>
        <Textarea
          ref={ref}
          id={inputId}
          className={cn('min-h-[44px]', error && 'border-destructive animate-field-shake', className)}
          {...props}
        />
      </FormField>
    )
  },
)
FormTextarea.displayName = 'FormTextarea'
