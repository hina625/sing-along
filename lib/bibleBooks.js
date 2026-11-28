// Canonical Bible book names (66-book Protestant canon) plus common short
// forms, used to validate daily-verse references like "John 3:16".

const BOOKS = [
    ['Genesis', 'gen', 'gn'], ['Exodus', 'exod', 'exo', 'ex'], ['Leviticus', 'lev', 'lv'],
    ['Numbers', 'num', 'nm'], ['Deuteronomy', 'deut', 'deu', 'dt'], ['Joshua', 'josh', 'jos'],
    ['Judges', 'judg', 'jdg'], ['Ruth', 'rut'], ['1 Samuel', '1 sam', '1sa'], ['2 Samuel', '2 sam', '2sa'],
    ['1 Kings', '1 kgs', '1ki'], ['2 Kings', '2 kgs', '2ki'], ['1 Chronicles', '1 chron', '1 chr', '1ch'],
    ['2 Chronicles', '2 chron', '2 chr', '2ch'], ['Ezra', 'ezr'], ['Nehemiah', 'neh'], ['Esther', 'esth', 'est'],
    ['Job', 'jb'], ['Psalms', 'psalm', 'ps', 'psa', 'pss'], ['Proverbs', 'prov', 'pro', 'prv'],
    ['Ecclesiastes', 'eccl', 'ecc', 'qoh'], ['Song of Solomon', 'song of songs', 'song', 'sos', 'canticles'],
    ['Isaiah', 'isa'], ['Jeremiah', 'jer'], ['Lamentations', 'lam'], ['Ezekiel', 'ezek', 'eze'],
    ['Daniel', 'dan'], ['Hosea', 'hos'], ['Joel', 'jl'], ['Amos', 'am'], ['Obadiah', 'obad', 'oba'],
    ['Jonah', 'jon'], ['Micah', 'mic'], ['Nahum', 'nah'], ['Habakkuk', 'hab'], ['Zephaniah', 'zeph', 'zep'],
    ['Haggai', 'hag'], ['Zechariah', 'zech', 'zec'], ['Malachi', 'mal'],
    ['Matthew', 'matt', 'mat', 'mt'], ['Mark', 'mrk', 'mk'], ['Luke', 'luk', 'lk'], ['John', 'jhn', 'jn'],
    ['Acts', 'act'], ['Romans', 'rom'], ['1 Corinthians', '1 cor'], ['2 Corinthians', '2 cor'],
    ['Galatians', 'gal'], ['Ephesians', 'eph'], ['Philippians', 'phil', 'php'], ['Colossians', 'col'],
    ['1 Thessalonians', '1 thess', '1 th'], ['2 Thessalonians', '2 thess', '2 th'],
    ['1 Timothy', '1 tim'], ['2 Timothy', '2 tim'], ['Titus', 'tit'], ['Philemon', 'philem', 'phm'],
    ['Hebrews', 'heb'], ['James', 'jas', 'jm'], ['1 Peter', '1 pet', '1 pt'], ['2 Peter', '2 pet', '2 pt'],
    ['1 John', '1 jn', '1 jhn'], ['2 John', '2 jn', '2 jhn'], ['3 John', '3 jn', '3 jhn'],
    ['Jude', 'jud'], ['Revelation', 'rev', 'revelations', 'apocalypse'],
];

const norm = (s) => String(s || '').toLowerCase().replace(/\./g, '').replace(/\s+/g, '');

const LOOKUP = new Map();
for (const [canonical, ...aliases] of BOOKS) {
    for (const name of [canonical, ...aliases]) LOOKUP.set(norm(name), canonical);
    // Roman/ordinal prefixes: "I John", "First John".
    const m = canonical.match(/^([123]) (.+)$/);
    if (m) {
        const roman = { 1: 'i', 2: 'ii', 3: 'iii' }[m[1]];
        const word = { 1: 'first', 2: 'second', 3: 'third' }[m[1]];
        LOOKUP.set(norm(`${roman} ${m[2]}`), canonical);
        LOOKUP.set(norm(`${word} ${m[2]}`), canonical);
    }
}

/**
 * Parses "Book C", "Book C:V" or "Book C:V-W". Returns
 * { book, chapter, verse, endVerse, normalized } or null when the format or
 * book name is invalid.
 */
export function parseReference(ref) {
    if (typeof ref !== 'string') return null;
    const trimmed = ref.trim().replace(/\s+/g, ' ');
    if (trimmed.length < 3 || trimmed.length > 80) return null;
    const m = trimmed.match(/^(.+?)\s*(\d{1,3})(?::(\d{1,3})(?:\s*-\s*(\d{1,3}))?)?$/);
    if (!m) return null;
    const book = LOOKUP.get(norm(m[1]));
    if (!book) return null;
    const chapter = parseInt(m[2], 10);
    const verse = m[3] ? parseInt(m[3], 10) : null;
    const endVerse = m[4] ? parseInt(m[4], 10) : null;
    if (chapter < 1 || chapter > 150) return null;
    if (verse !== null && (verse < 1 || verse > 176)) return null;
    if (endVerse !== null && (endVerse < verse || endVerse > 176)) return null;
    let normalized = `${book} ${chapter}`;
    if (verse !== null) normalized += `:${verse}`;
    if (endVerse !== null && endVerse !== verse) normalized += `-${endVerse}`;
    return { book, chapter, verse, endVerse, normalized };
}

/**
 * Confirms the passage exists via bible-api.com (same upstream as
 * /api/v1/bible/verse). Returns true/false, or null if the upstream could not
 * be reached (callers should then fall back to the local parse result).
 */
export async function verifyReferenceExists(normalized, timeoutMs = 5000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(`https://bible-api.com/${encodeURIComponent(normalized)}?translation=kjv`, {
            headers: { Accept: 'application/json' },
            signal: ctrl.signal,
        });
        if (res.status === 404) return false;
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        return !!(data && Array.isArray(data.verses) && data.verses.length > 0);
    } catch {
        return null;
    } finally {
        clearTimeout(t);
    }
}
