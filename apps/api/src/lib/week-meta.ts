export interface WeekMeta {
  displayCode: string;
  isNoQuota: boolean;
  cleanNote: string | null;
}

const WEEK_META_REGEX = /\s*\[WCODE:([^;\]]+);NO_QUOTA=([01])\]\s*/g;

export function parseWeekMeta(note: string | null | undefined, weekNumber: number): WeekMeta {
  if (!note) {
    return {
      displayCode: String(weekNumber),
      isNoQuota: false,
      cleanNote: null,
    };
  }
  const matchRe = new RegExp(WEEK_META_REGEX.source);
  const match = matchRe.exec(note);
  const clean = note.replace(WEEK_META_REGEX, ' ').replace(/\s+/g, ' ').trim();
  if (!match) {
    return {
      displayCode: String(weekNumber),
      isNoQuota: false,
      cleanNote: clean.length > 0 ? clean : null,
    };
  }
  return {
    displayCode: match[1].trim() || String(weekNumber),
    isNoQuota: match[2] === '1',
    cleanNote: clean.length > 0 ? clean : null,
  };
}

export function encodeWeekMeta(
  cleanNote: string | null | undefined,
  meta: { displayCode: string; isNoQuota: boolean },
): string {
  const cleaned = (cleanNote ?? '').replace(WEEK_META_REGEX, ' ').replace(/\s+/g, ' ').trim();
  const tag = `[WCODE:${meta.displayCode.trim()};NO_QUOTA=${meta.isNoQuota ? '1' : '0'}]`;
  return cleaned.length > 0 ? `${cleaned} ${tag}` : tag;
}

export function formatWeekDisplay(week: { weekNumber: number; note?: string | null }): string {
  return parseWeekMeta(week.note, week.weekNumber).displayCode;
}
