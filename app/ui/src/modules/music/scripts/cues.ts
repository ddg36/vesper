// Cue intervals are persisted and validated by the Rust music API.
export interface Cue {
  id: string;
  start: number;
  end: number;
  label?: string | null;
}

export type CueDraft = Omit<Cue, 'id'> & { id?: string };
