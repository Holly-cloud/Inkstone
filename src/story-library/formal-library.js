const sameRow = (a, b) => a && b && ['group', 'name', 'label', 'description', 'from', 'to'].every(key => (a[key] ?? '') === (b[key] ?? ''))
  && ['anchor', 'voice', 'arc'].every(key => (a.character?.[key] ?? '') === (b.character?.[key] ?? ''));

// Published world is a snapshot; only live rows that differ from it are author input.
export function libraryEdits(book) {
  const base = book.production.plan?.world;
  const changed = key => {
    const rows = new Map((base?.[key] ?? []).map(row => [row.id, row]));
    return (book[key] ?? []).filter(row => !sameRow(row, rows.get(row.id)));
  };
  const entries = changed('entries'), relations = changed('relations');
  return entries.length || relations.length ? { entries, relations } : undefined;
}

export function withLibraryEdits(world, edits) {
  if (!edits) return world;
  const merge = key => [...new Map([...(world?.[key] ?? []), ...edits[key]].map(row => [row.id, row])).values()];
  return { ...world, entries: merge('entries'), relations: merge('relations') };
}

export function writingLibrary(book, scrub) {
  const edits = libraryEdits(book);
  const entries = edits ? edits.entries : (book.entries ?? []);
  const relations = edits ? edits.relations : (book.relations ?? []);
  if (!entries.length && !relations.length) return undefined;
  const names = new Map(book.entries.map(row => [row.id, scrub(row.name)]));
  return {
    entries: entries.map(({ id, group, name, label, description, character }) => ({ id, group, name: scrub(name), label: scrub(label ?? ''),
      description: scrub(description ?? '').slice(0, 600), ...(character && { character: Object.fromEntries(Object.entries(character).map(([key, value]) => [key, scrub(value)])) }) })),
    relations: relations.map(({ id, from, to, label, description }) => ({ id, from: names.get(from), to: names.get(to), label: scrub(label), description: scrub(description ?? '').slice(0, 600) })),
  };
}
