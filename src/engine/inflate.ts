const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$';
const VALUES = new Map([...ALPHABET].map((character, value) => [character, value]));

/**
 * Unpacks text written by lz-string's `compressToEncodedURIComponent`, and gives up once the
 * output passes `maxChars`. lz-string has no such limit, and a short hostile link can unpack
 * to gigabytes. Ported from `_decompress` in lz-string 1.5.
 * Returns null for input that is damaged, cut short or too large.
 */
export function inflateLink(input: string, maxChars: number): string | null {
  if (input === '') return null;
  const text = input.replace(/ /g, '+');
  let index = 1;
  let value = VALUES.get(text.charAt(0)) ?? 0;
  let position = 32;
  const read = (count: number): number => {
    let bits = 0;
    let power = 1;
    for (let i = 0; i < count; i++) {
      const bit = value & position;
      position >>= 1;
      if (position === 0) {
        position = 32;
        value = VALUES.get(text.charAt(index++)) ?? 0;
      }
      if (bit > 0) bits |= power;
      power <<= 1;
    }
    return bits;
  };

  // Codes 0 and 1 introduce a new 8-bit or 16-bit character and code 2 ends the stream, so the
  // first three dictionary slots are never looked up.
  const dictionary: string[] = ['', '', ''];
  let enlargeIn = 4;
  let numBits = 3;
  let first: string;
  switch (read(2)) {
    case 0:
      first = String.fromCharCode(read(8));
      break;
    case 1:
      first = String.fromCharCode(read(16));
      break;
    default:
      return '';
  }
  dictionary.push(first);
  let previous = first;
  const parts = [first];
  let size = first.length;

  for (;;) {
    if (index > text.length) return null;
    let code = read(numBits);
    if (code === 2) return parts.join('');
    if (code === 0 || code === 1) {
      dictionary.push(String.fromCharCode(read(code === 0 ? 8 : 16)));
      code = dictionary.length - 1;
      enlargeIn -= 1;
    }
    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits;
      numBits += 1;
    }

    let entry: string;
    if (code < dictionary.length && code > 2) entry = dictionary[code];
    else if (code === dictionary.length) entry = previous + previous.charAt(0);
    else return null;
    size += entry.length;
    if (size > maxChars) return null;
    parts.push(entry);

    dictionary.push(previous + entry.charAt(0));
    enlargeIn -= 1;
    previous = entry;
    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits;
      numBits += 1;
    }
  }
}
