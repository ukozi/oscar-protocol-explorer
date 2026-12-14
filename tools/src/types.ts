export type SourceId = 'aol' | 'iserverd' | 'nina';
export type Direction = 'client' | 'server' | 'both';
export type PlaceKind = 'protocol' | 'foodgroup' | 'snac' | 'tlv' | 'type' | 'variant' | 'frame';
export type SnacState = 'handled' | 'sent' | 'defined';
export type ReviewMark = 'complete' | 'partial' | 'stub' | 'read' | 'passed through' | 'ignored' | 'not reviewed';

export interface SourceField { name: string; type: string; size?: number }
export interface SourceRecord {
  name?: string; direction?: Direction;
  service?: string; status?: string; version?: string;
  fields?: SourceField[]; tlvs?: string[]; uses?: string[];
  url: string; archiveUrl: string; retrieved: string;
}
export interface SourceFile { source: SourceId; places: Record<string, SourceRecord> }

export interface ImplField { name: string; type: string; tag?: string }
export interface Segment { offset: number; length: number; layer: number; label: string; value: string; place: string | null; means?: string }
export interface Example { title: string; note: string | null; builtFrom: string; bytes: string[]; segments: Segment[] }
export interface ImplRecord {
  state: SnacState | 'named';
  constant?: string; value?: string; struct?: string; handler?: string;
  fields?: ImplField[]; example?: Example; proof?: string;
}
export interface ImplFile { implementation: string; places: Record<string, ImplRecord> }
export type MergedImpl = Omit<ImplRecord, 'state'> & { state: SnacState | 'named' | 'absent'; review: { mark: ReviewMark; reason?: string } };

export interface NotePlace {
  kind?: 'type' | 'variant' | 'frame';
  name?: string; title?: string; summary?: string;
  reading?: { from: string; reason: string };
  uses?: string[]; selector?: { field: string; value: string };
  cites?: { source: SourceId; note: string }[];
  example?: { title: string; note?: string; struct?: string; values: unknown; means?: Record<string, string> };
  reviews?: Record<string, { mark: ReviewMark; reason?: string }>;
  order?: string[];
}
export interface ConstantMap { prefix: string; under: string[] }
export interface NotesFile { places: Record<string, NotePlace>; constants?: Record<string, ConstantMap[]>; removed?: { id: string; reason: string }[] }

export interface Manifest {
  sources: Record<SourceId, { title: string; author?: string; year: number; home: string; pages: Record<string, string> }>;
  implementations: Record<string, { name: string; url: string; version: string; generated: boolean }>;
}

export interface ReadingField { name: string; type: string; size: number | null }
export interface Difference {
  aspect: 'name' | 'direction' | 'field-count' | 'field-order' | 'field-size' | 'tlv-tags';
  values: Record<string, string>;
}
export interface Place {
  id: string; kind: PlaceKind; parent: string | null; children: string[];
  number: string | null; name: string; title: string | null; summary: string | null; direction: Direction | null;
  records: Partial<Record<SourceId, SourceRecord>>;
  implementations: Record<string, MergedImpl>;
  differences: Difference[];
  reading: { from: string; fields: ReadingField[] } | null;
  uses: string[]; selector: { field: string; value: string } | null; cites: { source: SourceId; note: string }[];
  example: Example | null; exampleOf: string | null;
  counts: { snacs: number; handled: number; sent: number; defined: number } | null;
}
export interface Catalog { version: 1; manifest: Manifest; places: Record<string, Place> }
