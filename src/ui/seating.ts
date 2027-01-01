import type { CSSProperties } from 'react';

/** 席からテーブルの真ん中へ向かう動きの幅（px）。チップや、降りた手札が飛ぶ向きに使う。degree = 一番下の席から時計回りの角度（度） */
export const toward = (degree: number): CSSProperties => {
  const a = ((90 + degree) * Math.PI) / 180;
  return { '--dx': `${Math.round(-110 * Math.cos(a))}px`, '--dy': `${Math.round(-80 * Math.sin(a))}px` } as CSSProperties;
};
/** 真ん中のポットから、勝った人の席へ向かう動きの幅（px） */
export const potTo = (degree: number): CSSProperties => {
  const a = ((90 + degree) * Math.PI) / 180;
  return { '--wx': `${Math.round(150 * Math.cos(a))}px`, '--wy': `${Math.round(130 * Math.sin(a))}px` } as CSSProperties;
};
