import sanitizeHtml from 'sanitize-html';

/**
 * Sanitizes BOQ rich-text HTML on server ingress.
 * Allows strictly `<b>`, `<strong>`, `<i>`, `<em>`, `<br>` only.
 */
export function sanitizeBoqHtml(raw: string): string {
  return sanitizeHtml(raw ?? '', {
    allowedTags: ['b', 'strong', 'i', 'em', 'br'],
    allowedAttributes: {},
    disallowedTagsMode: 'discard',
  }).trim();
}

/**
 * Strips all HTML tags for plain-text indexing and search.
 */
export function stripAllHtml(raw: string): string {
  return sanitizeHtml(raw ?? '', {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replace(/\s+/g, ' ')
    .trim();
}
