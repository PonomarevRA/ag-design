/** A native, labelled language menu for a compact, non-draggable window toolbar. */
export declare function createHeaderLanguageSwitcher(options: {
  document?: Document;
  value: string;
  languages: readonly string[];
  label?: string;
  names?: Record<string, string>;
  onChange?: (locale: string) => void;
}): {
  element: HTMLSpanElement;
  select: HTMLSelectElement;
  readonly value: string;
  /** Reflect external state without notifying onChange or replacing the focused control. */
  setValue(locale: string, label?: string): void;
  dispose(): void;
};
