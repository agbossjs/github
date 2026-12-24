/** The headers of a request: names in any case, a value or a list of them. */
export type Headers = Readonly<Record<string, string | readonly string[] | undefined>>;

/** The first value of the header `name` (given lowercase), whatever the case of the name it arrived under. */
export function headerOf(headers: Headers, name: string): string | undefined {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  const value = entry?.[1];
  return typeof value === "string" ? value : value?.[0];
}
