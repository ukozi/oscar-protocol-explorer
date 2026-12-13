export interface Table {
  // The headings above the table, from the top level down.
  headings: string[];
  rows: string[][];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

const clean = (parts: string[]) => decode(parts.join('')).replace(/\s+/g, ' ').trim();

function strip(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '');
}

// The text of a page without tags.
export function textOf(html: string): string {
  return clean([strip(html).replace(/<[^>]*>/g, ' ')]);
}

// The text of each heading of a page, in page order.
export function headingsOf(html: string): string[] {
  return [...strip(html).matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)].map((m) => textOf(m[2]));
}

// Every table of a page with its cell texts. A nested table is a table of its own.
export function readTables(html: string): Table[] {
  const src = strip(html);
  const tables: Table[] = [];
  const open: { table: Table; row: string[] | null; cell: string[] | null }[] = [];
  const chain: string[] = [];
  let heading: { level: number; text: string[] } | null = null;
  let editLinks = 0;

  const endCell = (t: (typeof open)[number]) => {
    if (t.cell && t.row) t.row.push(clean(t.cell));
    t.cell = null;
  };
  const text = (s: string) => {
    if (editLinks) return;
    if (heading) heading.text.push(s);
    else open[open.length - 1]?.cell?.push(s);
  };

  let at = 0;
  for (const m of src.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g)) {
    text(src.slice(at, m.index));
    at = m.index + m[0].length;
    const close = m[1] === '/';
    const name = m[2].toLowerCase();
    const top = open[open.length - 1];

    // Skip the edit links of headings.
    if (name === 'span' && (editLinks || /mw-editsection(?!-)/.test(m[3]))) {
      editLinks += close ? -1 : 1;
      continue;
    }
    if (/^h[1-6]$/.test(name)) {
      const level = Number(name[1]);
      if (!close) heading = { level, text: [] };
      else if (heading) {
        chain.length = heading.level;
        chain[heading.level - 1] = clean(heading.text);
        heading = null;
      }
    } else if (name === 'table') {
      if (!close) {
        const table = { headings: chain.filter(Boolean), rows: [] };
        tables.push(table);
        open.push({ table, row: null, cell: null });
      } else if (top) {
        endCell(top);
        open.pop();
      }
    } else if (name === 'tr' && top) {
      endCell(top);
      top.row = null;
      if (!close) top.table.rows.push((top.row = []));
    } else if ((name === 'td' || name === 'th') && top) {
      endCell(top);
      if (!close) {
        if (!top.row) top.table.rows.push((top.row = []));
        top.cell = [];
      }
    } else if (['br', 'p', 'div', 'li'].includes(name)) {
      text(' ');
    }
  }
  return tables;
}
