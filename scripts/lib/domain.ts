/**
 * Single source of truth for the synthetic factory: an optical transceiver assembly line.
 * Both the DB seed and the document generator import from here, so station names,
 * defect codes and models in the PDFs always match what the SQL tool can query.
 */

export type StationCode = 'ST1' | 'ST2' | 'ST3' | 'ST4' | 'ST5' | 'ST6';
export type Severity = 'minor' | 'major' | 'critical';
export type DefectCategory = 'optical' | 'mechanical' | 'electrical' | 'cosmetic';
export type Shift = 'A' | 'B' | 'C';

export interface Station {
  id: number;
  code: StationCode;
  name: string;
  process: string;
  /** Mean / std-dev of a normal-attempt cycle time, seconds. */
  cycleMeanS: number;
  cycleSdS: number;
  /** Baseline probability that attempt 1 does not pass. */
  baseFailRate: number;
}

export const STATIONS: readonly Station[] = [
  {
    id: 1,
    code: 'ST1',
    name: 'PCBA Inspection',
    process: 'Automated optical inspection (AOI) and visual check of the transceiver PCBA.',
    cycleMeanS: 95,
    cycleSdS: 15,
    baseFailRate: 0.02,
  },
  {
    id: 2,
    code: 'ST2',
    name: 'Laser Die Attach',
    process: 'Dispense conductive epoxy, place laser and photodiode dies, oven cure.',
    cycleMeanS: 240,
    cycleSdS: 30,
    baseFailRate: 0.03,
  },
  {
    id: 3,
    code: 'ST3',
    name: 'Fiber Alignment',
    process: 'Active alignment of fiber array to laser output, UV epoxy cure.',
    cycleMeanS: 420,
    cycleSdS: 60,
    baseFailRate: 0.05,
  },
  {
    id: 4,
    code: 'ST4',
    name: 'Optical Spec Test',
    process: 'Measure Tx power, extinction ratio, TDECQ and Rx sensitivity against model limits.',
    cycleMeanS: 300,
    cycleSdS: 25,
    baseFailRate: 0.035,
  },
  {
    id: 5,
    code: 'ST5',
    name: 'Burn-in',
    process: 'Powered burn-in at 85 °C case temperature with periodic power monitoring.',
    cycleMeanS: 4 * 3600,
    cycleSdS: 600,
    baseFailRate: 0.015,
  },
  {
    id: 6,
    code: 'ST6',
    name: 'Final QC & Pack',
    process: 'Cosmetic inspection, end-face check, label verification and packing.',
    cycleMeanS: 150,
    cycleSdS: 20,
    baseFailRate: 0.01,
  },
];

export interface DefectCode {
  code: string;
  description: string;
  category: DefectCategory;
  severity: Severity;
  station: StationCode;
}

/** Critical defects scrap the unit immediately (no rework), per SOP-GEN-002. */
export const DEFECT_CODES: readonly DefectCode[] = [
  {
    code: 'SOLDER_BRIDGE',
    description: 'Solder bridge between adjacent pads',
    category: 'electrical',
    severity: 'major',
    station: 'ST1',
  },
  {
    code: 'MISSING_COMPONENT',
    description: 'Passive or IC missing from PCBA',
    category: 'electrical',
    severity: 'major',
    station: 'ST1',
  },
  {
    code: 'PCB_SCRATCH',
    description: 'Scratch or solder-mask damage on PCB',
    category: 'cosmetic',
    severity: 'minor',
    station: 'ST1',
  },
  {
    code: 'VOID_DIE_ATTACH',
    description: 'Epoxy voiding under laser die above 10 % area',
    category: 'mechanical',
    severity: 'major',
    station: 'ST2',
  },
  {
    code: 'DIE_TILT',
    description: 'Die tilt above 1.0 degree after cure',
    category: 'mechanical',
    severity: 'major',
    station: 'ST2',
  },
  {
    code: 'EPOXY_BLEED',
    description: 'Epoxy bleed-out onto bond pads',
    category: 'mechanical',
    severity: 'minor',
    station: 'ST2',
  },
  {
    code: 'FIBER_MISALIGN',
    description: 'Fiber array alignment outside coupling window',
    category: 'optical',
    severity: 'major',
    station: 'ST3',
  },
  {
    code: 'LOW_COUPLING',
    description: 'Coupling efficiency below 70 % after cure shift',
    category: 'optical',
    severity: 'major',
    station: 'ST3',
  },
  {
    code: 'FIBER_DAMAGE',
    description: 'Cracked or chipped fiber / ferrule',
    category: 'optical',
    severity: 'critical',
    station: 'ST3',
  },
  {
    code: 'SPEC_FAIL',
    description: 'TDECQ or Rx sensitivity outside model limits',
    category: 'optical',
    severity: 'major',
    station: 'ST4',
  },
  {
    code: 'TX_POWER_LOW',
    description: 'Tx average power per lane below minimum',
    category: 'optical',
    severity: 'major',
    station: 'ST4',
  },
  {
    code: 'ER_LOW',
    description: 'Extinction ratio below minimum',
    category: 'optical',
    severity: 'major',
    station: 'ST4',
  },
  {
    code: 'BURNIN_DRIFT',
    description: 'Tx power drift above 0.5 dB during burn-in',
    category: 'optical',
    severity: 'major',
    station: 'ST5',
  },
  {
    code: 'LASER_DEGRADATION',
    description: 'Laser bias current rise above 10 % (wear-out)',
    category: 'electrical',
    severity: 'critical',
    station: 'ST5',
  },
  {
    code: 'LABEL_ERROR',
    description: 'Label serial or model does not match MES record',
    category: 'cosmetic',
    severity: 'minor',
    station: 'ST6',
  },
  {
    code: 'HOUSING_SCRATCH',
    description: 'Visible scratch or dent on module housing',
    category: 'cosmetic',
    severity: 'minor',
    station: 'ST6',
  },
  {
    code: 'CONNECTOR_CONTAM',
    description: 'Contamination on optical connector end-face',
    category: 'optical',
    severity: 'minor',
    station: 'ST6',
  },
];

export interface ProductModel {
  id: number;
  code: string;
  name: string;
  family: string;
  /** Relative production mix weight. */
  mix: number;
}

export const PRODUCT_MODELS: readonly ProductModel[] = [
  { id: 1, code: 'TRX-100G-SR4', name: '100G QSFP28 SR4 850 nm', family: '100G', mix: 8 },
  { id: 2, code: 'TRX-100G-LR4', name: '100G QSFP28 LR4 10 km', family: '100G', mix: 10 },
  { id: 3, code: 'TRX-100G-CWDM4', name: '100G QSFP28 CWDM4 2 km', family: '100G', mix: 9 },
  { id: 4, code: 'TRX-200G-FR4', name: '200G QSFP56 FR4 2 km', family: '200G', mix: 5 },
  { id: 5, code: 'TRX-400G-DR4', name: '400G QSFP-DD DR4 500 m', family: '400G', mix: 14 },
  { id: 6, code: 'TRX-400G-FR4', name: '400G QSFP-DD FR4 2 km', family: '400G', mix: 12 },
  { id: 7, code: 'TRX-400G-LR4', name: '400G QSFP-DD LR4 10 km', family: '400G', mix: 6 },
  { id: 8, code: 'TRX-800G-DR8', name: '800G OSFP DR8 500 m', family: '800G', mix: 11 },
  { id: 9, code: 'TRX-800G-2FR4', name: '800G OSFP 2xFR4 2 km', family: '800G', mix: 7 },
  {
    id: 10,
    code: 'AOC-100G-QSFP',
    name: '100G QSFP28 active optical cable',
    family: 'AOC',
    mix: 4,
  },
];

export interface Operator {
  id: number;
  badge: string;
  fullName: string;
  shift: Shift;
  station: StationCode;
  /** ISO date the operator started; undefined = before the data window. */
  hiredOn?: string;
}

const FIRST = [
  'Ava',
  'Ben',
  'Chen',
  'Dara',
  'Eli',
  'Farah',
  'Gus',
  'Hana',
  'Ivan',
  'Jun',
  'Kofi',
  'Lena',
  'Mateo',
  'Nia',
  'Omar',
  'Priya',
  'Quinn',
  'Rosa',
  'Sven',
];
const LAST = [
  'Okafor',
  'Lindqvist',
  'Tanaka',
  'Moreau',
  'Haddad',
  'Novak',
  'Reyes',
  'Kowalski',
  'Mensah',
  'Ibarra',
  'Sato',
  'Petrov',
  'Aziz',
  'Brandt',
  'Costa',
  'Dubois',
  'Engel',
  'Fischer',
  'Garcia',
];
const SHIFTS: readonly Shift[] = ['A', 'B', 'C'];

/** One primary operator per station per shift (badge OP-<shift#><station#>01) + one new hire. */
export function buildOperators(newHireStartIso: string): Operator[] {
  const ops: Operator[] = [];
  let id = 1;
  SHIFTS.forEach((shift, si) => {
    STATIONS.forEach((st) => {
      ops.push({
        id,
        badge: `OP-${si + 1}${st.id}01`,
        fullName: `${FIRST[(id - 1) % FIRST.length]} ${LAST[(id * 7) % LAST.length]}`,
        shift,
        station: st.code,
      });
      id += 1;
    });
  });
  // Deliberate pattern: a new hire on ST3, shift B, with a higher rework rate.
  ops.push({
    id,
    badge: 'OP-2307',
    fullName: 'Sven Garcia',
    shift: 'B',
    station: 'ST3',
    hiredOn: newHireStartIso,
  });
  return ops;
}

/** Shift A 06–14, B 14–22, C 22–06 (UTC, for simplicity). */
export function shiftForHour(hourUtc: number): Shift {
  if (hourUtc >= 6 && hourUtc < 14) return 'A';
  if (hourUtc >= 14 && hourUtc < 22) return 'B';
  return 'C';
}

export const TRAY_COUNT = 40;
export const TRAY_CAPACITY = 20;
/** Attempt limit per station before scrap (SOP-GEN-002 §4). */
export const MAX_ATTEMPTS = 3;

export function stationByCode(code: StationCode): Station {
  const s = STATIONS.find((x) => x.code === code);
  if (!s) throw new Error(`unknown station ${code}`);
  return s;
}

export function defectsForStation(code: StationCode): DefectCode[] {
  return DEFECT_CODES.filter((d) => d.station === code);
}
