export const u16be = (value: number) => Uint8Array.of(value >>> 8, value & 255);

/** Canonical 16-bit id used in Marmot tags: `0x` and four lowercase digits. */
export const hexId = (id: number) => `0x${id.toString(16).padStart(4, "0")}`;
