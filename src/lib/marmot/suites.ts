/** The two suites Marmot registers: required classical and post-quantum hybrid. */
export const CLASSICAL_SUITE = 0x0001;
export const POST_QUANTUM_SUITE = 0x0020;

export const isMarmotSuite = (id: number | undefined) =>
  id === CLASSICAL_SUITE || id === POST_QUANTUM_SUITE;

/** Hex length of a KeyPackageRef, or undefined when the suite is unknown here. */
export function referenceHexLength(id: number) {
  if (id === POST_QUANTUM_SUITE || id === 7) return 96;
  if (id >= 1 && id <= 3) return 64;
  if (id >= 4 && id <= 6) return 128;
  return undefined;
}
