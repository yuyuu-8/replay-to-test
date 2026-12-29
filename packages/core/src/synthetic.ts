/** Made-up text with the same shape as the real one, which never left the tester's page. */
export function syntheticValue(shape: string): string {
  let digit = 0;
  return shape.replace(/9/g, () => String((++digit % 9) + 1));
}
