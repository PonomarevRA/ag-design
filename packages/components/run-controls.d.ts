interface LocalControl {
  readonly element: HTMLElement;
  dispose(): void;
}
interface LocalOptions {
  document?: Document;
}
interface Labels {
  [key: string]: string;
}

export interface Step {
  id: string;
  label: string;
}
export type StepOrigin = "previous" | "next" | "selection" | "playback";
export interface StepPlayerOptions extends LocalOptions {
  steps?: readonly Step[];
  selectedId?: string;
  intervalMs?: number;
  allowPlayback?: boolean;
  labels?: Partial<{
    label: string;
    previous: string;
    next: string;
    play: string;
    pause: string;
    pick: string;
    empty: string;
    position: (index: number, total: number) => string;
  }>;
  onSelect?: (id: string, origin: StepOrigin) => void;
}
export function createStepPlayer(options?: StepPlayerOptions): LocalControl & {
  readonly selectedId: string | null;
  setSteps(steps: readonly Step[], selectedId?: string): void;
  select(id: string): boolean;
  pause(): void;
};

export type EventPayload =
  | { state: "missing" | "redacted" }
  | { state: "available" | "truncated"; text: string };
export interface RunEvent<Source = unknown> extends Step {
  parentId?: string | null;
  status?: string;
  durationMs?: number | null;
  input?: EventPayload;
  output?: EventPayload;
  error?: string;
  source?: Source;
}
export interface RunSnapshot<Source = unknown> {
  events: readonly RunEvent<Source>[];
  partial?: boolean;
}
export function createEventInspector<Source = unknown>(
  options?: LocalOptions & {
    event?: RunEvent<Source> | null;
    labels?: Labels;
    onSource?: (source: Source, eventId: string) => void;
    onClose?: () => void;
  },
): LocalControl & {
  setEvent(event: RunEvent<Source> | null): void;
  focus(): void;
};

export type RunViewMode = "sequence" | "graph";
export function createRunView<Source = unknown>(
  options?: LocalOptions & {
    run?: RunSnapshot<Source>;
    selectedEventId?: string;
    labels?: Labels;
    stepLabels?: StepPlayerOptions["labels"];
    inspectorLabels?: Labels;
    allowPlayback?: boolean;
    onSelect?: (id: string, origin: StepOrigin | RunViewMode) => void;
    onSource?: (source: Source, eventId: string) => void;
  },
): LocalControl & {
  readonly selectedEventId: string | null;
  setRun(run: RunSnapshot<Source>): void;
  select(id: string): boolean;
  setView(mode: RunViewMode): void;
};

export interface ActivityDay {
  /** Civil date already bucketed in the supplied time zone. */
  date: string;
  count: number | null;
}
export function createActivityCalendar(
  options?: LocalOptions & {
    days?: readonly ActivityDay[];
    selectedDate?: string;
    timeZone?: string;
    locale?: string;
    labels?: Labels;
    onSelect?: (selection: ActivityDay & { timeZone: string }) => void;
  },
): LocalControl & {
  readonly selectedDate: string | null;
  setDays(days: readonly ActivityDay[], selectedDate?: string): void;
  select(date: string): boolean;
};

export interface SourceAnnotation {
  id: string;
  fromLine: number;
  toLine?: number;
  text: string;
}
export interface AnnotatedSource<Source = unknown> {
  code: string;
  annotations?: readonly SourceAnnotation[];
  sourceRef?: Source;
}
export function createAnnotatedCode<Source = unknown>(
  options?: LocalOptions &
    Partial<AnnotatedSource<Source>> & {
      language?: string;
      filename?: string;
      selectedId?: string;
      labels?: Partial<{
        label: string;
        notes: string;
        empty: string;
        source: string;
        lines: (from: number, to: number) => string;
      }>;
      onSelect?: (id: string) => void;
      onSource?: (location: {
        sourceRef?: Source;
        fromLine: number;
        toLine: number;
      }) => void;
    },
): LocalControl & {
  readonly selectedId: string | null;
  setDocument(document: AnnotatedSource<Source>): void;
  select(id: string): boolean;
  whenIdle(): Promise<void>;
};

export type TimePair = readonly [startMs: number, endMs: number];
export interface TimeRangeState {
  bounds: TimePair;
  value?: TimePair;
  position?: number | null;
}
export function createTimeRange(
  options: LocalOptions &
    TimeRangeState & {
      formatTime?: (milliseconds: number) => string;
      labels?: Labels;
      stepMs?: number;
      onChange?: (range: TimePair, origin: "input" | "keyboard") => void;
    },
): LocalControl & {
  readonly value: TimePair;
  update(state: Partial<TimeRangeState>): void;
};

export interface UsageAmount {
  value: number;
  unit: string;
}
export interface QuotaWindow {
  id: string;
  label: string;
  remaining?: UsageAmount | null;
  total?: UsageAmount | null;
  resetAt?: number;
}
export interface UsageQuotaData {
  measured?: UsageAmount | null;
  estimated?: UsageAmount | null;
  windows?: readonly QuotaWindow[];
  updatedAt?: number;
}
export function createUsageQuota(
  options?: LocalOptions & {
    data?: UsageQuotaData;
    labels?: Labels;
    formatTime?: (timestampMs: number) => string;
  },
): LocalControl & {
  update(data: UsageQuotaData): void;
};

export interface WorkflowGraph {
  nodes: readonly {
    id: string;
    kind: string;
    input?: { nodeId: string; field: string } | null;
  }[];
  edges: readonly {
    id: string;
    from: string;
    to: string;
    label?: string;
  }[];
}
export function createWorkflowEditor(
  options?: LocalOptions & {
    graph?: WorkflowGraph;
    blockTypes?: readonly {
      id: string;
      label: string;
      outputs?: readonly string[];
    }[];
    examples?: readonly Step[];
    labels?: Labels;
    onChange?: (graph: WorkflowGraph) => void;
    onTest?: (request: {
      graph: WorkflowGraph;
      exampleId: string;
      signal: AbortSignal;
    }) => RunSnapshot | Promise<RunSnapshot>;
  },
): LocalControl & {
  readonly graph: WorkflowGraph;
  select(id: string): boolean;
  setGraph(graph: WorkflowGraph): void;
  dispose(): void;
};
