export interface LinkedMapRecord {
  id: string;
  label: string;
}

export interface LinkedMapSnapshot<T extends LinkedMapRecord> {
  items: readonly T[];
  selectedId: string | null;
  selected: T | null;
}

export interface LinkedMapView<T extends LinkedMapRecord> {
  element: HTMLElement;
  update(snapshot: LinkedMapSnapshot<T>): void;
  dispose?(): void;
}

export function createLinkedMapWorkspace<T extends LinkedMapRecord>(options: {
  document?: Document;
  items?: readonly T[];
  selectedId?: string;
  labels?: Partial<Record<"list" | "map" | "details" | "empty", string>>;
  mountMap(context: {
    document: Document;
    signal: AbortSignal;
    select(id: string): boolean;
  }): LinkedMapView<T>;
  mountDetails(context: {
    document: Document;
    signal: AbortSignal;
  }): LinkedMapView<T>;
  onSelect?(selection: {
    id: string | null;
    origin: "list" | "map" | "api" | "data";
  }): void;
}): {
  element: HTMLDivElement;
  readonly selectedId: string | null;
  select(id: string): boolean;
  setItems(items: readonly T[]): void;
  dispose(): void;
};
