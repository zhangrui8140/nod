import type {
  OfficeDocuments,
  OfficeSpreadsheetSheetInput,
  ParsedOfficeDocument,
  ParsedOfficeSheet,
} from '../../ports/office.ts';

const maxSpreadsheetBytes = 10 * 1024 * 1024;
const maxColumns = 50;

function detectOfficeFormat(
  name: string,
  mimeType?: string,
): ParsedOfficeDocument['format'] | null {
  const lowerName = name.trim().toLowerCase();
  const lowerMime = (mimeType ?? '').trim().toLowerCase();
  if (
    /\.(xlsx|xls|ods)$/.test(lowerName) ||
    lowerMime.includes('spreadsheetml') ||
    lowerMime.includes('ms-excel') ||
    lowerMime.includes('opendocument.spreadsheet')
  ) {
    return 'xlsx';
  }
  if (
    /\.(csv|tsv)$/.test(lowerName) ||
    lowerMime.includes('text/csv') ||
    lowerMime.includes('tab-separated-values')
  ) {
    return 'csv';
  }
  if (/\.pdf$/.test(lowerName) || lowerMime === 'application/pdf') {
    return 'pdf';
  }
  if (/\.docx$/.test(lowerName) || lowerMime.includes('wordprocessingml.document')) {
    return 'docx';
  }
  return null;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replaceAll('\r', ' ').replaceAll('\n', ' ').trim();
}

function sanitizeSheetName(raw: string | undefined, index: number, used: Set<string>): string {
  const cleaned = (raw ?? '')
    .replace(/[:\\/?*[\]]/g, '_')
    .trim()
    .slice(0, 31);
  const base = cleaned || `Sheet${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tag = `_${suffix}`;
    candidate = `${base.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function formatSheetsAsText(
  sheets: ParsedOfficeSheet[],
  maxChars: number,
): {
  text: string;
  truncated: boolean;
} {
  const sections: string[] = [];
  let truncated = false;
  for (const sheet of sheets) {
    const lines: string[] = [`## Sheet: ${sheet.name} (${sheet.totalRows} rows)`];
    if (sheet.columns.length) {
      lines.push(sheet.columns.join('\t'));
    }
    for (const row of sheet.rows) {
      lines.push(row.join('\t'));
    }
    if (sheet.truncated) {
      truncated = true;
      lines.push(`... truncated at ${sheet.rows.length} rows`);
    }
    sections.push(lines.join('\n'));
  }
  const joined = sections.join('\n\n');
  if (joined.length > maxChars) {
    return { text: `${joined.slice(0, maxChars)}\n... truncated`, truncated: true };
  }
  return { text: joined, truncated };
}

function normalizeSheetInput(sheet: OfficeSpreadsheetSheetInput) {
  const rows: unknown[][] = [];
  if (sheet.columns?.length) {
    rows.push([...sheet.columns]);
  }
  for (const row of sheet.rows) {
    rows.push([...row]);
  }
  return rows;
}

export function createOfficeDocuments(): OfficeDocuments {
  return {
    isSupportedOfficeFile(name, mimeType) {
      return detectOfficeFormat(name, mimeType) !== null;
    },
    async parseDocument(input) {
      const format = detectOfficeFormat(input.name, input.mimeType);
      if (!format) {
        throw new Error(`Unsupported office document format for "${input.name}".`);
      }
      const maxRows = Math.max(1, Math.min(input.maxRows ?? 200, 1000));
      const maxPages = Math.max(1, Math.min(input.maxPages ?? 30, 100));
      const maxChars = Math.max(1000, Math.min(input.maxChars ?? 48_000, 120_000));

      if (format === 'xlsx' || format === 'csv') {
        const { read, utils } = await import('@e965/xlsx');
        const workbook =
          format === 'csv'
            ? read(new TextDecoder('utf-8', { ignoreBOM: true }).decode(input.bytes), {
                type: 'string',
              })
            : read(input.bytes, { type: 'array', cellDates: true });
        const availableNames = workbook.SheetNames;
        let selectedNames = availableNames;
        if (input.sheet?.trim()) {
          const wanted = input.sheet.trim().toLowerCase();
          selectedNames = availableNames.filter(
            (sheetName) => sheetName.trim().toLowerCase() === wanted,
          );
          if (!selectedNames.length) {
            throw new Error(
              `Sheet "${input.sheet}" was not found. Available sheets: ${availableNames.join(', ') || '(none)'}.`,
            );
          }
        }
        const sheets: ParsedOfficeSheet[] = [];
        for (const sheetName of selectedNames) {
          const ws = workbook.Sheets[sheetName];
          if (!ws) continue;
          const matrix = utils.sheet_to_json<unknown[]>(ws, {
            header: 1,
            raw: false,
            defval: '',
          });
          if (!matrix.length) {
            sheets.push({ name: sheetName, totalRows: 0, columns: [], rows: [] });
            continue;
          }
          const rawHeader = Array.isArray(matrix[0]) ? matrix[0] : [];
          const columns = rawHeader.slice(0, maxColumns).map(cellText);
          const dataRows = matrix.slice(1);
          const limitedRows = dataRows
            .slice(0, maxRows)
            .map((row) => (Array.isArray(row) ? row : []).slice(0, maxColumns).map(cellText));
          const sheetTruncated =
            dataRows.length > maxRows ||
            rawHeader.length > maxColumns ||
            dataRows.slice(0, maxRows).some((row) => Array.isArray(row) && row.length > maxColumns);
          sheets.push({
            name: sheetName,
            totalRows: dataRows.length,
            columns,
            rows: limitedRows,
            ...(sheetTruncated ? { truncated: true } : {}),
          });
        }
        const rendered = formatSheetsAsText(sheets, maxChars);
        return {
          format,
          text: rendered.text,
          sheets,
          ...(rendered.truncated ? { truncated: true } : {}),
        };
      }

      if (format === 'docx') {
        const mammoth = await import('mammoth');
        const result = await mammoth.extractRawText({ buffer: Buffer.from(input.bytes) });
        const raw = result.value.replace(/\n{3,}/g, '\n\n').trim();
        const truncated = raw.length > maxChars;
        return {
          format: 'docx',
          text: truncated ? `${raw.slice(0, maxChars)}\n... truncated` : raw,
          ...(truncated ? { truncated: true } : {}),
        };
      }

      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const loadingTask = getDocument({
        data: new Uint8Array(input.bytes),
        disableFontFace: true,
        verbosity: 0,
      });
      try {
        const doc = await loadingTask.promise;
        const pageCount = doc.numPages;
        const limitPages = Math.min(pageCount, maxPages);
        const parts: string[] = [];
        let length = 0;
        let truncated = pageCount > maxPages;
        for (let index = 1; index <= limitPages; index += 1) {
          const page = await doc.getPage(index);
          const content = await page.getTextContent();
          const pageText = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/[ \t]+/g, ' ')
            .trim();
          const block = `--- Page ${index} ---\n${pageText}`;
          if (length + block.length > maxChars) {
            const remaining = Math.max(0, maxChars - length);
            if (remaining > 0) parts.push(block.slice(0, remaining));
            truncated = true;
            break;
          }
          parts.push(block);
          length += block.length + 2;
        }
        return {
          format: 'pdf',
          pageCount,
          text: truncated ? `${parts.join('\n\n')}\n... truncated` : parts.join('\n\n'),
          ...(truncated ? { truncated: true } : {}),
        };
      } finally {
        await loadingTask.destroy().catch(() => {});
      }
    },
    async buildSpreadsheet(input) {
      if (!input.sheets.length || input.sheets.length > 20) {
        throw new Error('Provide between 1 and 20 sheets to generate a spreadsheet.');
      }
      const { utils, write } = await import('@e965/xlsx');
      const usedNames = new Set<string>();
      if (input.format === 'csv') {
        const ws = utils.aoa_to_sheet(normalizeSheetInput(input.sheets[0]!));
        const csv = utils.sheet_to_csv(ws);
        const bytes = new TextEncoder().encode(csv);
        if (bytes.byteLength > maxSpreadsheetBytes) {
          throw new Error('Generated CSV exceeds the 10 MB limit.');
        }
        return bytes;
      }
      const workbook = utils.book_new();
      for (let i = 0; i < input.sheets.length; i += 1) {
        const sheet = input.sheets[i]!;
        const ws = utils.aoa_to_sheet(normalizeSheetInput(sheet));
        const name = sanitizeSheetName(sheet.name, i, usedNames);
        utils.book_append_sheet(workbook, ws, name);
      }
      const bytes = new Uint8Array(write(workbook, { type: 'array', bookType: 'xlsx' }));
      if (bytes.byteLength > maxSpreadsheetBytes) {
        throw new Error('Generated spreadsheet exceeds the 10 MB limit.');
      }
      return bytes;
    },
  };
}
