/** INV-01 method constants: caps and the activity window. Business numbers live in tenant rows, never here. */

/** Source rows read from one file (the reader keeps this many; more is refused). */
export const MAX_SOURCE_ROWS = 200_000;
/** Members one dimension may hold after aggregation. */
export const MAX_MEMBERS = 5_000;
/** The message of a file over the member cap. */
export const OVER_CAP_MESSAGE = 'Aggregate the file first (5,000 rows max after grouping).';
/** A user with no activity in this many days before the file date counts as inactive (usage files). */
export const INACTIVE_DAYS = 90;
/** Rejected rows listed in a preview. */
export const REJECTED_LISTED = 20;
/** Circuits kept per site. */
export const MAX_CIRCUITS = 10;
/** A header-to-field match by prefix needs the synonym to be at least this long. */
export const MIN_PREFIX = 4;
/** A file looks like a kind when this share of its required fields are matched. */
export const DETECT_MIN_SCORE = 0.6;
