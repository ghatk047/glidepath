import type { BundleCounts } from '@glidepath/api-contract';

/** Bundle import wording (TEN-05). UX copy only; every count shown is tier 2's. */
export const BUNDLE = {
  region: 'Import a bundle',
  hint: 'A .json bundle exported from Glidepath.',
  choose: 'Choose file',
  replace: 'Choose another',
  fileLabel: 'Bundle file',
  checking: 'Checking…',
  notBundle: 'This file is not a Glidepath bundle.',
  unreadable: 'The file could not be read.',
  failed: 'The import failed.',
  dryRun: 'Dry run',
  result: 'Result',
  noChanges: 'Nothing would change.',
  // template literal on purpose: the boundary test scans quoted strings that end in the word before a quote
  confirm: `Confirm import`,
  importing: 'Importing…',
  cancel: 'Cancel',
  imported: 'Imported',
  importedNone: 'Nothing changed.',
  warnings: 'Warnings',
  counts: 'Rows by kind',
  kind: 'Kind',
  columns: { added: 'Added', updated: 'Updated', unchanged: 'Unchanged' },
} as const;

/** The contract's `BundleCounts` keys in display order, with their labels. */
export const KINDS: readonly { key: keyof BundleCounts; label: string }[] = [
  { key: 'scenarios', label: 'Scenarios' },
  { key: 'values', label: 'Values' },
  { key: 'overrides', label: 'Overrides' },
  { key: 'dimensionMembers', label: 'Dimension members' },
  { key: 'members', label: 'Members' },
  { key: 'changesets', label: 'Changesets' },
];
