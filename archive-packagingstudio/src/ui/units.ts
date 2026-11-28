// Display units. The model is always millimetres; figures can be shown in inches.
import {prefs} from '../app/store';

export const unitName = () => prefs.value.units;
/** A length (mm) in the display unit, as text. */
export const len = (mm: number, places?: number) => {
  const inch = prefs.value.units === 'in';
  const v = inch ? mm / 25.4 : mm;
  return v.toFixed(places ?? (inch ? 2 : 1));
};
/** A volume (mm³) as litres, or cubic inches. */
export const vol = (mm3: number | null | undefined) => {
  if (mm3 === null || mm3 === undefined || !Number.isFinite(mm3)) return '…';
  return prefs.value.units === 'in' ? (mm3 / 16387.064).toFixed(1) + ' in³' : (mm3 / 1e6).toFixed(3) + ' L';
};
/** A short volume for tight spaces: litres, or millilitres under 0.1 L (a watch), or cubic inches. */
export const volShort = (mm3: number | null | undefined) => {
  if (mm3 === null || mm3 === undefined || !Number.isFinite(mm3)) return '';
  if (prefs.value.units === 'in') return (mm3 / 16387.064).toFixed(mm3 < 16387.064 ? 2 : 1) + ' in³';
  return mm3 < 1e5 ? (mm3 / 1000).toFixed(mm3 < 1e4 ? 1 : 0) + ' mL' : (mm3 / 1e6).toFixed(2) + ' L';
};
