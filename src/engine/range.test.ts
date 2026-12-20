import { describe, expect, it } from 'vitest';
import { HAND_CLASSES, classByLabel, classWeights, formatClassRange, parseRange, rangeCombos } from './range';

describe('ranges', () => {
  it('has 169 classes covering 1326 combos', () => {
    expect(HAND_CLASSES.length).toBe(169);
    expect(HAND_CLASSES.reduce((a, h) => a + h.combos, 0)).toBe(1326);
    expect(HAND_CLASSES[0].label).toBe('AA');
    expect(HAND_CLASSES[1].label).toBe('AKs');
    expect(HAND_CLASSES[13].label).toBe('AKo');
  });

  it('parses common notation', () => {
    expect(rangeCombos(parseRange('TT+'))).toBe(30);
    expect(rangeCombos(parseRange('AQs+'))).toBe(8);
    expect(rangeCombos(parseRange('A5s-A2s'))).toBe(16);
    expect(rangeCombos(parseRange('22-44'))).toBe(18);
    expect(rangeCombos(parseRange('AK'))).toBe(16);
    expect(rangeCombos(parseRange('AhKh'))).toBe(1);
    expect(rangeCombos(parseRange('QQ:0.5'))).toBe(3);
    expect(() => parseRange('AZs')).toThrow();
  });

  it('round-trips through the compact formatter', () => {
    const text = '77+, A9s+, KTs+, QJs, AJo+, KQo';
    const w = classWeights(parseRange(text));
    expect(formatClassRange(w)).toBe('AA-77, AKs-A9s, KQs-KTs, QJs, AKo-AJo, KQo'.replace('AA-77', '77+').replace('AKs-A9s', 'A9s+').replace('KQs-KTs', 'KTs+').replace('AKo-AJo', 'AJo+'));
    expect(classWeights(parseRange(formatClassRange(w)))).toEqual(w);
    expect(classByLabel('72o')).toBe(12 * 13 + 7);
  });
});
