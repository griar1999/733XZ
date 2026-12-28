// "Note to pilots": standing requirements, one per line.
export function noteLines(notes: string | undefined): string[] {
  return (notes ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

/** Short label for the Home chip: the admin's label, else a sensible default. */
export function noteTitle(title: string | undefined, notes: string | undefined): string {
  if (title && title.trim()) return title.trim();
  return /authori[sz]ed pilot/i.test(notes ?? '') ? 'Authorized Pilots Only' : 'Note to pilots';
}
