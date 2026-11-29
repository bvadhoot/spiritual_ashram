/**
 * Serializes JSON-LD for `dangerouslySetInnerHTML` without allowing a
 * `</script>` sequence (or other HTML-significant characters) in admin-written
 * event titles and descriptions to break out of the script element.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
