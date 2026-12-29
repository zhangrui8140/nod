export type OfficeCellValue = string | number | boolean | null;

export interface OfficeSpreadsheetSheetInput {
  name?: string;
  columns?: string[];
  rows: OfficeCellValue[][];
}

export interface ParsedOfficeSheet {
  name: string;
  totalRows: number;
  columns: string[];
  rows: string[][];
  truncated?: boolean;
}

export interface ParsedOfficeDocument {
  format: 'xlsx' | 'csv' | 'pdf' | 'docx';
  text: string;
  sheets?: ParsedOfficeSheet[];
  pageCount?: number;
  truncated?: boolean;
}

export interface OfficeDocuments {
  isSupportedOfficeFile(name: string, mimeType?: string): boolean;
  parseDocument(input: {
    name: string;
    mimeType?: string;
    bytes: Uint8Array;
    sheet?: string;
    maxRows?: number;
    maxPages?: number;
    maxChars?: number;
  }): Promise<ParsedOfficeDocument>;
  buildSpreadsheet(input: {
    format: 'xlsx' | 'csv';
    sheets: OfficeSpreadsheetSheetInput[];
  }): Promise<Uint8Array>;
}
