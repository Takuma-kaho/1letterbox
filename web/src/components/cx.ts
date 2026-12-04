// Small helper to join optional CSS Module class names safely under
// noUncheckedIndexedAccess without assertions.
export function cx(
  ...classes: readonly (string | false | null | undefined)[]
): string {
  return classes.filter((name): name is string => Boolean(name)).join(" ");
}
