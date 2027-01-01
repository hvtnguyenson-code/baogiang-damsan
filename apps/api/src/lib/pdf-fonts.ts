import fs from 'fs';
import type PDFDocument from 'pdfkit';

export interface PdfFontSet {
  regular: string;
  bold: string;
  italic: string;
  boldItalic: string;
}

const FONT_CANDIDATES: PdfFontSet[] = [
  // 1. Windows / VPS Windows Server 2022: Times New Roman chuẩn đầy đủ dấu tiếng Việt
  {
    regular: 'C:\\Windows\\Fonts\\times.ttf',
    bold: 'C:\\Windows\\Fonts\\timesbd.ttf',
    italic: 'C:\\Windows\\Fonts\\timesi.ttf',
    boldItalic: 'C:\\Windows\\Fonts\\timesbi.ttf',
  },
  // 2. Linux (Debian/Ubuntu CI): Liberation Serif (metric tương thích Times New Roman, đủ dấu tiếng Việt)
  {
    regular: '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf',
    bold: '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf',
    italic: '/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf',
    boldItalic: '/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf',
  },
  // 3. Linux fallback: DejaVu Serif
  {
    regular: '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    bold: '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
    italic: '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf',
    boldItalic: '/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf',
  },
  // 4. Linux fallback: Noto Serif
  {
    regular: '/usr/share/fonts/truetype/noto/NotoSerif-Regular.ttf',
    bold: '/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf',
    italic: '/usr/share/fonts/truetype/noto/NotoSerif-Italic.ttf',
    boldItalic: '/usr/share/fonts/truetype/noto/NotoSerif-BoldItalic.ttf',
  },
];

function resolveFontSet(): PdfFontSet | null {
  for (const set of FONT_CANDIDATES) {
    if (fs.existsSync(set.regular) && fs.existsSync(set.bold)) {
      return {
        regular: set.regular,
        bold: set.bold,
        italic: fs.existsSync(set.italic) ? set.italic : set.regular,
        boldItalic: fs.existsSync(set.boldItalic) ? set.boldItalic : set.bold,
      };
    }
  }
  return null;
}

export const PDF_FONT_NAMES = {
  regular: 'VN-Regular',
  bold: 'VN-Bold',
  italic: 'VN-Italic',
  boldItalic: 'VN-BoldItalic',
} as const;

export function registerVietnameseFonts(doc: InstanceType<typeof PDFDocument>): typeof PDF_FONT_NAMES {
  const fontSet = resolveFontSet();
  if (fontSet) {
    doc.registerFont(PDF_FONT_NAMES.regular, fontSet.regular);
    doc.registerFont(PDF_FONT_NAMES.bold, fontSet.bold);
    doc.registerFont(PDF_FONT_NAMES.italic, fontSet.italic);
    doc.registerFont(PDF_FONT_NAMES.boldItalic, fontSet.boldItalic);
    return PDF_FONT_NAMES;
  }
  return {
    regular: 'Times-Roman' as typeof PDF_FONT_NAMES.regular,
    bold: 'Times-Bold' as typeof PDF_FONT_NAMES.bold,
    italic: 'Times-Italic' as typeof PDF_FONT_NAMES.italic,
    boldItalic: 'Times-BoldItalic' as typeof PDF_FONT_NAMES.boldItalic,
  };
}
