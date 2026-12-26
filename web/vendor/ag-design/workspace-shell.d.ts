export interface WorkspaceDescriptor {
  id: string;
  label: string;
  mount(context: { document: Document; signal: AbortSignal }): {
    element: HTMLElement;
    dispose?(): void;
  };
}

export function createWorkspaceShell(options?: {
  document?: Document;
  labels?: Partial<Record<"navigation" | "empty", string>>;
  onChange?(id: string | null): void;
  onError?(error: unknown, id: string): void;
}): {
  element: HTMLDivElement;
  readonly activeId: string | null;
  register(descriptor: WorkspaceDescriptor): () => void;
  show(id: string): boolean;
  dispose(): void;
};
